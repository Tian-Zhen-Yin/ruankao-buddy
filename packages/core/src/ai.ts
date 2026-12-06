import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { HttpStatusError, LlmUnavailableError } from "./errors.js";
import { ERROR_TYPE_LABELS, normalizeErrorType, type ErrorTypeCode } from "./quiz.js";
import { addDays, formatLocalDate, formatLocalDateTime, weeksBetween } from "./time.js";

export type ProviderType = "ARK" | "ZHIPU" | "DEEPSEEK" | "OPENAI_COMPAT" | "MOCK";
export type ApiFormatType = "CHAT_COMPLETIONS" | "ANTHROPIC_MESSAGES" | "RESPONSES";

export function normalizeApiFormat(val: string | null | undefined): ApiFormatType {
  if (val === "ANTHROPIC_MESSAGES" || val === "RESPONSES") return val;
  return "CHAT_COMPLETIONS";
}

export const PROVIDER_META: Array<{ value: ProviderType; label: string; openAiCompatible: boolean }> = [
  { value: "ARK", label: "火山引擎 Ark", openAiCompatible: true },
  { value: "ZHIPU", label: "智谱 GLM", openAiCompatible: true },
  { value: "DEEPSEEK", label: "DeepSeek", openAiCompatible: true },
  { value: "OPENAI_COMPAT", label: "OpenAI 兼容 / Ollama", openAiCompatible: true },
  { value: "MOCK", label: "Mock(不调用真实模型)", openAiCompatible: false }
];

export const MODEL_PRESETS: Record<ProviderType, string[]> = {
  ARK: ["doubao-seed-2-0-mini-260428", "doubao-pro-32k", "doubao-pro-4k", "doubao-lite-32k"],
  ZHIPU: ["glm-5.2", "glm-4-plus", "glm-4", "glm-4-flash", "glm-4-long"],
  DEEPSEEK: ["deepseek-chat", "deepseek-reasoner", "deepseek-coder"],
  OPENAI_COMPAT: ["qwen2.5:7b", "deepseek-r1:8b", "gpt-4o-mini", "Qwen/Qwen2.5-72B-Instruct"],
  MOCK: []
};

const DEFAULT_BASE_URLS: Record<ProviderType, string | null> = {
  ARK: "https://ark.cn-beijing.volces.com/api/v3",
  ZHIPU: "https://open.bigmodel.cn/api/paas/v4",
  DEEPSEEK: "https://api.deepseek.com/v1",
  OPENAI_COMPAT: "http://localhost:11434/v1",
  MOCK: null
};

const DEFAULT_MODELS: Record<ProviderType, string | null> = {
  ARK: "doubao-seed-2-0-mini-260428",
  ZHIPU: "glm-4-flash",
  DEEPSEEK: "deepseek-chat",
  OPENAI_COMPAT: "qwen2.5:7b",
  MOCK: null
};

export function maskApiKey(key: string | null | undefined): string | null {
  if (!key || !key.trim()) return null;
  const k = key.trim();
  if (k.length <= 8) return "••••" + k.slice(Math.max(0, k.length - 2));
  return "••••" + k.slice(k.length - 4);
}

export class PromptRegistry {
  private readonly templates = new Map<string, string>();

  constructor(promptsDir?: string) {
    const names = ["tutor-system", "tutor-explain", "diagnosis-report", "plan-generation", "material-generation"];
    for (const name of names) {
      let content = "";
      if (promptsDir) {
        const fp = path.join(promptsDir, `${name}.md`);
        if (fs.existsSync(fp)) {
          content = fs.readFileSync(fp, "utf8");
        }
      }
      this.templates.set(name, content);
    }
  }

  listTemplateNames(): string[] {
    return Array.from(this.templates.keys());
  }

  getRawTemplate(name: string): string | undefined {
    return this.templates.get(name);
  }

  render(name: string, vars: Record<string, string | number> = {}): string {
    const tpl = this.templates.get(name);
    if (tpl === undefined) {
      throw new Error(`Prompt template not found: ${name}`);
    }
    return tpl.replace(/\{\{(\w+)\}\}/g, (_, key: string) =>
      vars[key] !== undefined ? String(vars[key]) : ""
    );
  }
}

export interface LlmChatRequest {
  systemPrompt: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  bypassCache?: boolean;
}

export interface LlmChatResponse {
  content: string;
  tokensUsed: number;
  cached: boolean;
}

const CACHE_TTL_MS = 168 * 3600 * 1000; // 168h

export class SqliteLlmCache {
  constructor(private readonly db: DatabaseSync) {}

  makeKey(provider: string, model: string, req: LlmChatRequest): string {
    return crypto
      .createHash("sha256")
      .update(JSON.stringify({ provider, model, s: req.systemPrompt, u: req.userPrompt, j: Boolean(req.jsonMode) }))
      .digest("hex");
  }

  get(key: string, nowMs = Date.now()): { content: string; tokensUsed: number } | null {
    const row = this.db
      .prepare("SELECT content, tokens_used, expires_at FROM llm_cache WHERE cache_key = ?")
      .get(key) as { content: string; tokens_used: number; expires_at: number } | undefined;
    if (!row) return null;
    if (row.expires_at <= nowMs) {
      this.db.prepare("DELETE FROM llm_cache WHERE cache_key = ?").run(key);
      return null;
    }
    return { content: row.content, tokensUsed: row.tokens_used };
  }

  set(key: string, content: string, tokensUsed: number, nowMs = Date.now()): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO llm_cache (cache_key, content, tokens_used, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(key, content, tokensUsed, nowMs + CACHE_TTL_MS, formatLocalDateTime(new Date(nowMs)));
  }
}

interface LlmConfigRow {
  id: number;
  provider: ProviderType;
  display_name: string;
  api_key: string | null;
  base_url: string | null;
  api_format?: string | null;
  model: string | null;
  timeout_seconds: number;
  enabled: number;
  active: number;
  created_at: string;
  updated_at: string;
}

export class LlmRegistryService {
  readonly cache: SqliteLlmCache;

  constructor(
    private readonly db: DatabaseSync,
    private readonly fetchImpl: typeof fetch = globalThis.fetch
  ) {
    this.cache = new SqliteLlmCache(db);
  }

  private toDTO(row: LlmConfigRow) {
    const meta = PROVIDER_META.find((p) => p.value === row.provider);
    const hasKey = Boolean(row.api_key && row.api_key.trim().length > 0);
    const dto: Record<string, unknown> = {
      id: row.id,
      provider: row.provider,
      providerLabel: meta?.label ?? row.provider,
      displayName: row.display_name,
      apiKeyMasked: maskApiKey(row.api_key),
      hasApiKey: hasKey,
      baseUrl: row.base_url,
      model: row.model,
      timeoutSeconds: row.timeout_seconds,
      enabled: Boolean(row.enabled),
      active: Boolean(row.active),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
    if (row.api_format && row.api_format !== "CHAT_COMPLETIONS") {
      dto.apiFormat = row.api_format;
    }
    return dto;
  }

  listSettings() {
    const rows = this.db
      .prepare("SELECT * FROM llm_provider_configs ORDER BY active DESC, id ASC")
      .all() as unknown as LlmConfigRow[];
    const activeRow = rows.find((r) => Boolean(r.active));
    return {
      configs: rows.map((r) => this.toDTO(r)),
      activeId: activeRow ? activeRow.id : null,
      providers: PROVIDER_META,
      modelPresets: MODEL_PRESETS
    };
  }

  createConfig(input: {
    provider?: ProviderType;
    displayName?: string;
    apiKey?: string | null;
    baseUrl?: string | null;
    apiFormat?: ApiFormatType | string | null;
    model?: string | null;
    timeoutSeconds?: number | null;
    enabled?: boolean | null;
  }) {
    if (!input?.provider || !PROVIDER_META.some((p) => p.value === input.provider)) {
      throw new HttpStatusError(400, "provider 不能为空");
    }
    const p = input.provider;
    const meta = PROVIDER_META.find((m) => m.value === p)!;
    const displayName = input.displayName?.trim() || meta.label;
    const timeout = input.timeoutSeconds && input.timeoutSeconds > 0 ? input.timeoutSeconds : 30;
    const enabled = input.enabled === false ? 0 : 1;
    const baseUrl = meta.openAiCompatible ? input.baseUrl?.trim() || DEFAULT_BASE_URLS[p] : null;
    const apiFormat = meta.openAiCompatible ? normalizeApiFormat(input.apiFormat) : null;
    const model = meta.openAiCompatible ? input.model?.trim() || DEFAULT_MODELS[p] : null;
    const apiKey = meta.openAiCompatible ? input.apiKey?.trim() || null : null;
    const now = formatLocalDateTime();

    const res = this.db
      .prepare(
        `INSERT INTO llm_provider_configs
          (provider, display_name, api_key, base_url, api_format, model, timeout_seconds, enabled, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(p, displayName, apiKey, baseUrl, apiFormat, model, timeout, enabled, now, now);
    const saved = this.db
      .prepare("SELECT * FROM llm_provider_configs WHERE id = ?")
      .get(Number(res.lastInsertRowid)) as unknown as LlmConfigRow;
    return this.toDTO(saved);
  }

  updateConfig(
    id: number,
    input: {
      provider?: ProviderType;
      displayName?: string;
      apiKey?: string | null;
      baseUrl?: string | null;
      apiFormat?: ApiFormatType | string | null;
      model?: string | null;
      timeoutSeconds?: number | null;
      enabled?: boolean | null;
    }
  ) {
    const existing = this.db
      .prepare("SELECT * FROM llm_provider_configs WHERE id = ?")
      .get(id) as unknown as LlmConfigRow | undefined;
    if (!existing) throw new HttpStatusError(404, `配置不存在: id=${id}`);

    const p = input.provider ?? existing.provider;
    const meta = PROVIDER_META.find((m) => m.value === p);
    if (!meta) throw new HttpStatusError(400, "无效的 provider");

    const displayName = input.displayName?.trim() || existing.display_name || meta.label;
    const apiKey = meta.openAiCompatible
      ? input.apiKey && input.apiKey.trim() !== ""
        ? input.apiKey.trim()
        : existing.api_key
      : null;
    const baseUrl = meta.openAiCompatible
      ? (input.baseUrl !== undefined ? input.baseUrl?.trim() : existing.base_url) || DEFAULT_BASE_URLS[p]
      : null;
    const apiFormat = meta.openAiCompatible
      ? normalizeApiFormat(input.apiFormat !== undefined ? input.apiFormat : existing.api_format)
      : null;
    const model = meta.openAiCompatible
      ? (input.model !== undefined ? input.model?.trim() : existing.model) || DEFAULT_MODELS[p]
      : null;
    const timeout =
      input.timeoutSeconds && input.timeoutSeconds > 0 ? input.timeoutSeconds : existing.timeout_seconds || 30;
    const enabled = input.enabled !== undefined && input.enabled !== null ? (input.enabled ? 1 : 0) : existing.enabled;
    const now = formatLocalDateTime();

    this.db
      .prepare(
        `UPDATE llm_provider_configs
         SET provider = ?, display_name = ?, api_key = ?, base_url = ?, api_format = ?, model = ?, timeout_seconds = ?, enabled = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(p, displayName, apiKey, baseUrl, apiFormat, model, timeout, enabled, now, id);
    const saved = this.db.prepare("SELECT * FROM llm_provider_configs WHERE id = ?").get(id) as unknown as LlmConfigRow;
    return this.toDTO(saved);
  }

  deleteConfig(id: number): void {
    const cfg = this.db.prepare("SELECT * FROM llm_provider_configs WHERE id = ?").get(id) as unknown as
      | LlmConfigRow
      | undefined;
    if (!cfg) throw new HttpStatusError(404, `配置不存在: id=${id}`);
    if (cfg.active) {
      throw new HttpStatusError(400, "不能删除当前生效的提供方,请先切换到其它配置");
    }
    this.db.prepare("DELETE FROM llm_provider_configs WHERE id = ?").run(id);
  }

  setActive(id: number) {
    const cfg = this.db.prepare("SELECT * FROM llm_provider_configs WHERE id = ?").get(id) as unknown as
      | LlmConfigRow
      | undefined;
    if (!cfg) throw new HttpStatusError(404, `配置不存在: id=${id}`);
    if (!cfg.enabled) {
      throw new HttpStatusError(400, "该配置已禁用,无法切换为生效");
    }
    if (cfg.provider !== "MOCK" && cfg.provider !== "OPENAI_COMPAT" && (!cfg.api_key || !cfg.api_key.trim())) {
      throw new HttpStatusError(400, "请先填写 API Key 后再设为生效");
    }
    const now = formatLocalDateTime();
    this.db.prepare("UPDATE llm_provider_configs SET active = 0").run();
    this.db.prepare("UPDATE llm_provider_configs SET active = 1, updated_at = ? WHERE id = ?").run(now, id);
    const saved = this.db.prepare("SELECT * FROM llm_provider_configs WHERE id = ?").get(id) as unknown as LlmConfigRow;
    return this.toDTO(saved);
  }

  async testConnection(id: number, modelOverride?: string) {
    const cfg = this.db.prepare("SELECT * FROM llm_provider_configs WHERE id = ?").get(id) as unknown as
      | LlmConfigRow
      | undefined;
    if (!cfg) throw new HttpStatusError(404, `配置不存在: id=${id}`);
    if (cfg.provider === "MOCK") {
      return { success: true, message: "Mock 模式,无需连通真实 API" };
    }
    if (!cfg.enabled) {
      throw new HttpStatusError(400, "该配置已禁用,请先启用再测试");
    }
    const effectiveCfg: LlmConfigRow =
      modelOverride && modelOverride.trim() ? { ...cfg, model: modelOverride.trim() } : cfg;
    try {
      const resp = await this.chatWithConfig(effectiveCfg, {
        systemPrompt: "你是一个连通性测试助手,只回复简短内容。",
        userPrompt: "请回复:pong",
        temperature: 0,
        maxTokens: 64,
        bypassCache: true
      });
      return {
        success: true,
        message: "连通成功",
        model: effectiveCfg.model,
        content: resp.content,
        tokens: resp.tokensUsed
      };
    } catch (err) {
      const reason = err instanceof LlmUnavailableError ? err.reasonCode : "ERROR";
      const msg = err instanceof Error ? err.message : String(err);
      return {
        success: false,
        model: effectiveCfg.model,
        message: `连通失败 [${reason}]: ${msg}`
      };
    }
  }

  async fetchRemoteModels(input: {
    id?: number;
    provider?: ProviderType;
    baseUrl?: string;
    apiKey?: string;
    apiFormat?: string;
  }) {
    let saved: LlmConfigRow | undefined;
    if (input.id != null) {
      saved = this.db.prepare("SELECT * FROM llm_provider_configs WHERE id = ?").get(input.id) as unknown as
        | LlmConfigRow
        | undefined;
    }

    const provider = input.provider ?? saved?.provider ?? "OPENAI_COMPAT";
    if (provider === "MOCK") {
      return { success: true, models: [], count: 0, message: "Mock 模式无需拉取远端模型" };
    }

    const rawBase = (input.baseUrl?.trim() || saved?.base_url?.trim() || DEFAULT_BASE_URLS[provider] || "").trim();
    if (!rawBase) {
      throw new HttpStatusError(400, "请先填写 Base URL 再拉取模型列表");
    }
    const baseUrl = rawBase
      .replace(/\/+$/, "")
      .replace(/\/(chat\/completions|v1\/messages|messages|responses|models)$/i, "");
    const apiKey = (input.apiKey?.trim() || saved?.api_key?.trim() || "").trim();
    const apiFormat = normalizeApiFormat(input.apiFormat ?? saved?.api_format);

    const headers: Record<string, string> = { Accept: "application/json" };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
      if (apiFormat === "ANTHROPIC_MESSAGES") {
        headers["x-api-key"] = apiKey;
        headers["anthropic-version"] = "2023-06-01";
      }
    }

    const inferModelMeta = (id: string, ctxLen?: number) => {
      const lower = id.toLowerCase();
      const tags: string[] = [];
      if (/reasoner|r1\b|qwq|thinking|\bo1\b|\bo3\b|\bo4\b/.test(lower)) tags.push("推理");
      if (/vision|\bvl\b|4v|4o|4\.1|claude-|k3|kimi-for-coding/.test(lower)) tags.push("视觉");
      if (/flash|turbo|mini|haiku|highspeed|lite/.test(lower)) tags.push("高速");
      let ctx = "";
      if (typeof ctxLen === "number" && ctxLen > 0) {
        if (ctxLen >= 1000000) ctx = `${Math.round(ctxLen / 100000) / 10}M`.replace(/\.0M$/, "M");
        else if (ctxLen >= 1000) ctx = `${Math.round(ctxLen / 100) / 10}K`.replace(/\.0K$/, "K");
      }
      return { id, ctx, tags, source: "remote" as const };
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const modelsUrl = `${baseUrl}/models`;
      let resp = await this.fetchImpl(modelsUrl, { method: "GET", headers, signal: controller.signal });

      // Fallback for local Ollama (/api/tags) if /v1/models fails
      if (!resp.ok && /11434|ollama/i.test(baseUrl)) {
        const ollamaOrigin = baseUrl.replace(/\/v1$/i, "");
        resp = await this.fetchImpl(`${ollamaOrigin}/api/tags`, {
          method: "GET",
          headers: { Accept: "application/json" },
          signal: controller.signal
        });
      }

      if (!resp.ok) {
        const errText = await resp.text().catch(() => "");
        return {
          success: false,
          models: [],
          count: 0,
          message: `拉取失败 [HTTP ${resp.status}]: ${errText.slice(0, 160) || resp.statusText}`
        };
      }

      const payload = (await resp.json()) as {
        data?: Array<{ id?: string; context_length?: number; max_context_length?: number }>;
        models?: Array<{ id?: string; name?: string; context_length?: number }>;
      };

      const seen = new Set<string>();
      const out: Array<{ id: string; ctx: string; tags: string[]; source: "remote" }> = [];
      const list = Array.isArray(payload.data)
        ? payload.data
        : Array.isArray(payload.models)
          ? payload.models
          : [];

      for (const item of list) {
        const mid = String(item.id || (item as { name?: string }).name || "").trim();
        if (!mid || seen.has(mid)) continue;
        seen.add(mid);
        const ctxLen = item.context_length ?? (item as { max_context_length?: number }).max_context_length;
        out.push(inferModelMeta(mid, ctxLen));
      }

      out.sort((a, b) => a.id.localeCompare(b.id));
      return {
        success: true,
        models: out,
        count: out.length,
        message: out.length > 0 ? `成功拉取 ${out.length} 个可用模型` : "接口连通，但未返回模型列表"
      };
    } catch (err) {
      return {
        success: false,
        models: [],
        count: 0,
        message: `拉取失败: ${err instanceof Error ? err.message : String(err)}`
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async chat(req: LlmChatRequest): Promise<LlmChatResponse> {
    const active = this.db
      .prepare("SELECT * FROM llm_provider_configs WHERE active = 1 AND enabled = 1 LIMIT 1")
      .get() as unknown as LlmConfigRow | undefined;
    if (!active || active.provider === "MOCK") {
      return this.mockChat(req);
    }
    return this.chatWithConfig(active, req);
  }

  private mockChat(req: LlmChatRequest): LlmChatResponse {
    const u = req.userPrompt;
    let content: string;
    if (u.includes("学生选择的答案") || u.includes("errorType")) {
      content = JSON.stringify({
        explanation:
          "错因分析：当前处于本地 Mock 演示模式，先为你拆解本题失分原因——你选择的选项与题干关键约束条件存在偏差，建议重新核对题干中的限定词。\n\n核心知识点：请结合下方标准参考解析梳理核心定义、适用边界与易混对比。\n\n避免再犯：做题时先圈出题干关键词，排除明显违背定义的干扰项；如需个性化深度辅导，可在「AI 模型」页配置 DeepSeek / 智谱 / Ollama 后点击「重新生成」。",
        errorType: "CONCEPT_MISS",
        confidence: 0.85
      });
    } else if (u.includes("错因分布") || u.includes("诊断报告") || u.includes("学习者画像")) {
      content = JSON.stringify({
        learnerProfile: {
          summary: "当前处于基础夯实阶段，建议重点攻克高频架构与缓存专题。",
          strengths: ["基础概念掌握较稳"],
          weaknesses: ["高并发与分布式一致性需要加强"]
        },
        weakDomains: [],
        errorDistribution: { CONCEPT_MISS: 0.5, MEMORY_CONFUSE: 0.5 },
        weeklyAdvice: "本周建议每天安排 45 分钟专项刷题 + 15 分钟记忆熔炉复习。"
      });
    } else if (u.includes("计划") || u.includes("weekly")) {
      content = JSON.stringify([
        {
          domainId: 6,
          domainName: "架构设计",
          focus: "质量属性与 ATAM 评估",
          estimatedMinutes: 120,
          tasks: ["精读 ATAM 敏感点与权衡点笔记", "完成 10 道架构评估专项练习"]
        }
      ]);
    } else {
      content = "# 专项复习讲义（Mock）\n\n- 核心定义与判别准则\n- 常见易混对比\n\n```mermaid\nflowchart LR\n  A[需求场景] --> B[质量属性]\n  B --> C[架构权衡]\n```";
    }
    return {
      content,
      tokensUsed: Math.ceil(content.length / 3),
      cached: false
    };
  }

  private async chatWithConfig(cfg: LlmConfigRow, req: LlmChatRequest): Promise<LlmChatResponse> {
    const apiFormat = normalizeApiFormat(cfg.api_format);
    const baseUrl = (cfg.base_url ?? "")
      .trim()
      .replace(/\/+$/, "")
      .replace(/\/(chat\/completions|v1\/messages|messages|responses)$/i, "");
    const model = (cfg.model ?? "").trim();
    if (!baseUrl || !model) {
      throw new LlmUnavailableError("CONFIG_INCOMPLETE", "未配置 Base URL 或模型名称");
    }

    const cacheKey = this.cache.makeKey(`${cfg.provider}:${apiFormat}`, model, req);
    if (!req.bypassCache) {
      const hit = this.cache.get(cacheKey);
      if (hit) {
        return { content: hit.content, tokensUsed: hit.tokensUsed, cached: true };
      }
    }

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const trimmedKey = (cfg.api_key ?? "").trim();
    if (trimmedKey) {
      headers.Authorization = `Bearer ${trimmedKey}`;
      if (apiFormat === "ANTHROPIC_MESSAGES") {
        headers["x-api-key"] = trimmedKey;
      }
    } else if (cfg.provider !== "OPENAI_COMPAT") {
      throw new LlmUnavailableError("MISSING_API_KEY", `${cfg.provider} 未配置 API Key`);
    }

    let endpoint: string;
    let body: Record<string, unknown>;
    if (apiFormat === "ANTHROPIC_MESSAGES") {
      headers["anthropic-version"] = "2023-06-01";
      endpoint = /\/v1$/i.test(baseUrl) ? `${baseUrl}/messages` : `${baseUrl}/v1/messages`;
      body = {
        model,
        max_tokens: req.maxTokens ?? 4096,
        temperature: req.temperature ?? 0.4,
        system: req.systemPrompt,
        messages: [{ role: "user", content: req.userPrompt }]
      };
    } else if (apiFormat === "RESPONSES") {
      endpoint = `${baseUrl}/responses`;
      body = {
        model,
        instructions: req.systemPrompt,
        input: req.userPrompt,
        temperature: req.temperature ?? 0.4,
        max_output_tokens: req.maxTokens ?? 4096
      };
    } else {
      endpoint = `${baseUrl}/chat/completions`;
      body = {
        model,
        messages: [
          { role: "system", content: req.systemPrompt },
          { role: "user", content: req.userPrompt }
        ],
        temperature: req.temperature ?? 0.4,
        max_tokens: req.maxTokens ?? 4096
      };
      if (req.jsonMode) {
        body.response_format = { type: "json_object" };
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), (cfg.timeout_seconds || 30) * 1000);
    try {
      const resp = await this.fetchImpl(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: controller.signal
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => "");
        throw new LlmUnavailableError(`HTTP_${resp.status}`, errText.slice(0, 200) || `HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as Record<string, unknown>;
      let content = "";
      let tokensUsed = 0;

      if (apiFormat === "ANTHROPIC_MESSAGES") {
        const blocks = Array.isArray(data.content) ? (data.content as Array<{ type?: string; text?: string }>) : [];
        content = blocks
          .filter((b) => b.type === "text" && typeof b.text === "string")
          .map((b) => b.text!)
          .join("");
        const usage = data.usage as { input_tokens?: number; output_tokens?: number } | undefined;
        tokensUsed = (usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0);
      } else if (apiFormat === "RESPONSES") {
        if (typeof data.output_text === "string") {
          content = data.output_text;
        } else if (Array.isArray(data.output)) {
          const parts: string[] = [];
          for (const item of data.output as Array<{ content?: Array<{ type?: string; text?: string }> }>) {
            if (Array.isArray(item.content)) {
              for (const b of item.content) {
                if ((b.type === "output_text" || b.type === "text") && typeof b.text === "string") {
                  parts.push(b.text);
                }
              }
            }
          }
          content = parts.join("");
        }
        const usage = data.usage as { total_tokens?: number; input_tokens?: number; output_tokens?: number } | undefined;
        tokensUsed = usage?.total_tokens ?? (usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0);
      } else {
        const choices = data.choices as Array<{ message?: { content?: string } }> | undefined;
        content = choices?.[0]?.message?.content ?? "";
        const usage = data.usage as { total_tokens?: number } | undefined;
        tokensUsed = usage?.total_tokens ?? 0;
      }

      if (!content) {
        throw new LlmUnavailableError("EMPTY_RESPONSE", "大模型返回内容为空");
      }
      if (!tokensUsed) {
        tokensUsed = Math.ceil(content.length / 3);
      }
      if (!req.bypassCache) {
        this.cache.set(cacheKey, content, tokensUsed);
      }
      return { content, tokensUsed, cached: false };
    } catch (err) {
      if (err instanceof LlmUnavailableError) throw err;
      throw new LlmUnavailableError("NETWORK_ERROR", err instanceof Error ? err.message : String(err));
    } finally {
      clearTimeout(timer);
    }
  }
}

export class TutorService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly llm: LlmRegistryService,
    private readonly prompts: PromptRegistry
  ) {}

  private isCorruptExplanation(text: string | null | undefined): boolean {
    const trimmed = (text ?? "").trim();
    if (!trimmed) return true;
    if (trimmed.includes("learnerProfile")) return true;
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          return true;
        }
      } catch {
        // not JSON object
      }
    }
    return false;
  }

  async explain(answerRecordId: number, options: { force?: boolean } = {}) {
    const force = Boolean(options.force);
    const rec = this.db
      .prepare(
        `SELECT ar.id, ar.question_id, ar.user_answer, ar.is_correct,
                q.domain_id, q.stem, q.answer, q.analysis
         FROM answer_records ar
         JOIN questions q ON ar.question_id = q.id
         WHERE ar.id = ?`
      )
      .get(answerRecordId) as
      | {
          id: number;
          question_id: number;
          user_answer: string;
          is_correct: number;
          domain_id: number | null;
          stem: string;
          answer: string | null;
          analysis: string | null;
        }
      | undefined;

    if (!rec) throw new HttpStatusError(404, `作答记录不存在: ${answerRecordId}`);
    if (rec.is_correct) throw new HttpStatusError(400, "该题已答对，无需辅导");

    const existing = this.db
      .prepare("SELECT id, error_type, confidence, ai_explanation FROM error_tags WHERE answer_record_id = ? LIMIT 1")
      .get(answerRecordId) as
      | { id: number; error_type: ErrorTypeCode; confidence: number | null; ai_explanation: string | null }
      | undefined;
    if (existing && !force && !this.isCorruptExplanation(existing.ai_explanation)) {
      const code = normalizeErrorType(existing.error_type);
      return {
        explanation: existing.ai_explanation ?? "",
        errorType: code,
        errorTypeLabel: ERROR_TYPE_LABELS[code],
        confidence: existing.confidence ?? 0,
        cached: true,
        degraded: false,
        tokensUsed: 0
      };
    }

    try {
      const recentTags = this.db
        .prepare(
          `SELECT error_type FROM error_tags
           WHERE domain_id = ? AND COALESCE(confidence, 1.0) >= 0.6
           ORDER BY created_at DESC LIMIT 10`
        )
        .all(rec.domain_id) as Array<{ error_type: ErrorTypeCode }>;
      const historyTags =
        recentTags.length === 0
          ? "暂无历史错因数据"
          : recentTags.map((t) => ERROR_TYPE_LABELS[normalizeErrorType(t.error_type)]).join("、");

      const systemPrompt =
        this.prompts.render("tutor-system") ||
        "你是软考系统架构设计师辅导导师。请返回 JSON: {\"explanation\":\"...\",\"errorType\":\"CONCEPT_MISS|MISREAD|MEMORY_CONFUSE|CALC_ERROR\",\"confidence\":0.8}";
      const userPrompt =
        this.prompts.render("tutor-explain", {
          question: rec.stem.slice(0, 2000),
          userAnswer: rec.user_answer,
          correctAnswer: rec.answer ?? "",
          analysis: rec.analysis ?? "无参考解析",
          historyTags
        }) ||
        `题目：${rec.stem}\n学生选择的答案：${rec.user_answer}\n正确答案：${rec.answer}\n参考解析：${rec.analysis}`;

      const resp = await this.llm.chat({
        systemPrompt,
        userPrompt,
        temperature: 0.7,
        maxTokens: 4000,
        jsonMode: true,
        bypassCache: force
      });
      const raw = resp.content.trim();
      const s = raw.indexOf("{");
      const e = raw.lastIndexOf("}");
      const parsed = JSON.parse(s >= 0 && e > s ? raw.slice(s, e + 1) : raw) as {
        explanation?: string;
        errorType?: string;
        confidence?: number;
      };
      if (typeof parsed.explanation !== "string" || this.isCorruptExplanation(parsed.explanation)) {
        throw new Error("AI 辅导返回缺少有效 explanation 字段");
      }
      const code = normalizeErrorType(parsed.errorType);
      const confidence = typeof parsed.confidence === "number" ? parsed.confidence : 0.8;
      const explanation = parsed.explanation.trim();

      if (existing) {
        this.db
          .prepare(
            `UPDATE error_tags
             SET error_type = ?, confidence = ?, ai_explanation = ?, created_at = ?
             WHERE id = ?`
          )
          .run(code, confidence, explanation, formatLocalDateTime(), existing.id);
      } else {
        this.db
          .prepare(
            `INSERT INTO error_tags (answer_record_id, question_id, domain_id, error_type, confidence, ai_explanation, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(rec.id, rec.question_id, rec.domain_id, code, confidence, explanation, formatLocalDateTime());
      }

      return {
        explanation,
        errorType: code,
        errorTypeLabel: ERROR_TYPE_LABELS[code],
        confidence,
        cached: resp.cached,
        degraded: false,
        tokensUsed: resp.tokensUsed
      };
    } catch {
      const fallback = rec.analysis
        ? `AI 辅导暂时不可用，以下为标准解析：\n\n${rec.analysis}`
        : `AI 辅导暂时不可用，正确答案为：${rec.answer ?? ""}`;
      return {
        explanation: fallback,
        errorType: "CONCEPT_MISS",
        errorTypeLabel: ERROR_TYPE_LABELS.CONCEPT_MISS,
        confidence: 0,
        cached: false,
        degraded: true,
        tokensUsed: 0
      };
    }
  }
}

export class DiagnosisService {
  private readonly minRecords: number;

  constructor(
    private readonly db: DatabaseSync,
    private readonly llm: LlmRegistryService,
    private readonly prompts: PromptRegistry,
    minRecords = 20
  ) {
    this.minRecords = minRecords;
  }

  hasEnoughData(): boolean {
    const total = (this.db.prepare("SELECT COUNT(*) AS c FROM answer_records").get() as { c: number }).c;
    return total >= this.minRecords;
  }

  getLearningStats(days = 30, now: Date = new Date()) {
    const sinceIso = `${formatLocalDate(addDays(now, -days))}T00:00:00`;
    const domainAgg = this.db
      .prepare(
        `SELECT q.domain_id AS domainId, d.name AS domainName,
                COUNT(*) AS total,
                SUM(CASE WHEN ar.is_correct = 1 THEN 1 ELSE 0 END) AS correct
         FROM answer_records ar
         JOIN questions q ON ar.question_id = q.id
         LEFT JOIN domains d ON q.domain_id = d.id
         WHERE q.domain_id IS NOT NULL
         GROUP BY q.domain_id`
      )
      .all() as Array<{ domainId: number; domainName: string | null; total: number; correct: number | null }>;

    const weakDomains = domainAgg
      .map((r) => {
        const correct = r.correct ?? 0;
        const accuracy = r.total > 0 ? correct / r.total : 0;
        return {
          domainId: r.domainId,
          domainName: r.domainName ?? "未知",
          accuracy,
          errorCount: r.total - correct
        };
      })
      .filter((d) => d.accuracy < 0.7)
      .sort((a, b) => a.accuracy - b.accuracy);

    const totalAnswered = domainAgg.reduce((s, r) => s + r.total, 0);
    const totalCorrect = domainAgg.reduce((s, r) => s + (r.correct ?? 0), 0);
    const overallAccuracy = totalAnswered > 0 ? totalCorrect / totalAnswered : 0;

    const gs = this.db.prepare("SELECT level, title, login_streak FROM game_states ORDER BY id ASC LIMIT 1").get() as
      | { level: number; title: string; login_streak: number }
      | undefined;
    const level = gs?.level ?? 1;
    const title = gs?.title ?? "学徒";
    const loginStreak = gs?.login_streak ?? 0;

    const tagRows = this.db
      .prepare(
        `SELECT error_type, COUNT(*) AS cnt FROM error_tags WHERE created_at >= ? GROUP BY error_type`
      )
      .all(sinceIso) as Array<{ error_type: string; cnt: number }>;
    const tagTotal = tagRows.reduce((s, r) => s + r.cnt, 0);
    const errorDistribution: Record<string, number> = {};
    for (const r of tagRows) {
      errorDistribution[r.error_type] = tagTotal > 0 ? r.cnt / tagTotal : 0;
    }

    return {
      learnerProfile: {
        level,
        title,
        totalAnswered,
        overallAccuracy,
        loginStreak,
        summary: `${title},累计${totalAnswered}题,正确率${Math.round(overallAccuracy * 100)}%,连续学习${loginStreak}天`,
        strengths: [] as string[],
        weaknesses: [] as string[]
      },
      weakDomains,
      errorDistribution
    };
  }

  saveDiagnosisReport(report: Record<string, unknown>, triggerType = "manual", now: Date = new Date()) {
    const diagDate = typeof report.diagDate === "string" ? report.diagDate : formatLocalDate(now);
    const weakRanking = Array.isArray(report.weakDomainRanking) ? report.weakDomainRanking : [];
    const errDist = report.errorDistribution ?? {};
    const tokensUsed = typeof report.tokensUsed === "number" ? report.tokensUsed : 0;

    const res = this.db
      .prepare(
        `INSERT INTO diagnoses
          (diag_date, subject, score, total, trigger_type, report_json, weak_domain_ranking, error_distribution, llm_tokens_used, created_at)
         VALUES (?, '综合知识', 0, 0, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        diagDate,
        triggerType,
        JSON.stringify(report),
        JSON.stringify(weakRanking),
        JSON.stringify(errDist),
        tokensUsed,
        formatLocalDateTime(now)
      );
    return { id: Number(res.lastInsertRowid), diagDate, triggerType, ...report };
  }

  async generate(now: Date = new Date()) {
    const total = (this.db.prepare("SELECT COUNT(*) AS c FROM answer_records").get() as { c: number }).c;
    if (total < this.minRecords) {
      return {
        degraded: true,
        message: `作答记录不足 ${this.minRecords} 条（当前 ${total} 条），请先多做几道题再生成诊断`
      };
    }

    const stats = this.getLearningStats(30, now);
    const systemPrompt = "你是软考系统架构设计师考试的学习诊断专家。请严格以 JSON 格式返回诊断报告。";
    const userPrompt =
      this.prompts.render("diagnosis-report", {
        learnerProfile: JSON.stringify(stats.learnerProfile),
        domainStats: JSON.stringify(stats.weakDomains),
        errorDistribution: JSON.stringify(stats.errorDistribution),
        memoryStats: "",
        gameState: ""
      }) || `学习者画像: ${JSON.stringify(stats.learnerProfile)}\n薄弱域: ${JSON.stringify(stats.weakDomains)}`;

    let reportObj: Record<string, unknown>;
    try {
      const resp = await this.llm.chat({ systemPrompt, userPrompt, temperature: 0.3, maxTokens: 4000, jsonMode: true });
      const raw = resp.content.trim();
      const s = raw.indexOf("{");
      const e = raw.lastIndexOf("}");
      const parsed = JSON.parse(s >= 0 && e > s ? raw.slice(s, e + 1) : raw) as Record<string, unknown>;
      const weakDomains =
        Array.isArray(parsed.weakDomains) && parsed.weakDomains.length > 0 ? parsed.weakDomains : stats.weakDomains;
      reportObj = {
        diagDate: formatLocalDate(now),
        triggerType: "manual",
        learnerProfile: {
          ...stats.learnerProfile,
          ...((parsed.learnerProfile as Record<string, unknown>) ?? {})
        },
        weakDomains,
        errorDistribution: (parsed.errorDistribution as Record<string, number>) ?? stats.errorDistribution,
        weeklyAdvice: typeof parsed.weeklyAdvice === "string" ? parsed.weeklyAdvice : "暂无建议",
        weakDomainRanking: (weakDomains as Array<{ domainId: number }>).map((d) => d.domainId),
        tokensUsed: resp.tokensUsed
      };
    } catch {
      reportObj = {
        diagDate: formatLocalDate(now),
        triggerType: "manual",
        learnerProfile: stats.learnerProfile,
        weakDomains: stats.weakDomains,
        errorDistribution: stats.errorDistribution,
        weeklyAdvice: "AI 诊断生成异常，以下为基于作答数据的统计结果。",
        weakDomainRanking: stats.weakDomains.map((d) => d.domainId),
        tokensUsed: 0
      };
    }

    return this.saveDiagnosisReport(reportObj, "manual", now);
  }

  getLatest() {
    const row = this.db
      .prepare("SELECT * FROM diagnoses WHERE trigger_type IS NOT NULL ORDER BY diag_date DESC, id DESC LIMIT 1")
      .get() as { id: number; diag_date: string; trigger_type: string; report_json: string | null } | undefined;
    if (!row || !row.report_json) {
      return { degraded: true, message: "尚未生成过诊断报告" };
    }
    const parsed = JSON.parse(row.report_json) as Record<string, unknown>;
    return {
      ...parsed,
      id: row.id,
      diagDate: row.diag_date,
      triggerType: row.trigger_type
    };
  }

  getHistory() {
    const rows = this.db
      .prepare("SELECT * FROM diagnoses WHERE trigger_type IS NOT NULL ORDER BY diag_date DESC, id DESC")
      .all() as Array<{ id: number; diag_date: string; trigger_type: string; report_json: string | null }>;
    return rows
      .filter((r) => Boolean(r.report_json))
      .map((r) => ({
        ...(JSON.parse(r.report_json!) as Record<string, unknown>),
        id: r.id,
        diagDate: r.diag_date,
        triggerType: r.trigger_type
      }));
  }
}

const PLAN_WEEK_START = "2026-07-28";

export class PlanService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly diagnosisService: DiagnosisService,
    private readonly llm: LlmRegistryService,
    private readonly prompts: PromptRegistry
  ) {}

  currentWeekNum(now: Date = new Date()): number {
    return weeksBetween(PLAN_WEEK_START, formatLocalDate(now)) + 1;
  }

  private toTaskView(row: {
    id: number;
    text: string;
    done: number;
    day: string | null;
    domain_id: number | null;
    focus: string | null;
    estimated_minutes: number | null;
    source: string;
  }) {
    return {
      id: row.id,
      text: row.text,
      done: Boolean(row.done),
      day: row.day,
      domainId: row.domain_id,
      focus: row.focus,
      estimatedMinutes: row.estimated_minutes,
      source: row.source
    };
  }

  getCurrentPlan(now: Date = new Date()) {
    const weekNum = this.currentWeekNum(now);
    const rows = this.db
      .prepare("SELECT * FROM weekly_tasks WHERE week_num = ? ORDER BY id ASC")
      .all(weekNum) as Array<{
      id: number;
      text: string;
      done: number;
      day: string | null;
      domain_id: number | null;
      focus: string | null;
      estimated_minutes: number | null;
      source: string;
    }>;

    if (rows.length === 0) {
      return {
        weekNum,
        planItems: null,
        tasks: null,
        totalEstimatedMinutes: 0,
        tokensUsed: 0,
        degraded: true,
        message: "本周暂无学习计划，点击上方按钮生成"
      };
    }

    const totalEstimatedMinutes = rows.reduce((s, r) => s + (r.estimated_minutes ?? 0), 0);
    return {
      weekNum,
      planItems: null,
      tasks: rows.map((r) => this.toTaskView(r)),
      totalEstimatedMinutes,
      tokensUsed: 0,
      degraded: false,
      message: null
    };
  }

  async generate(now: Date = new Date()) {
    const weekNum = this.currentWeekNum(now);
    const latest = this.diagnosisService.getLatest() as Record<string, unknown>;
    if (latest.degraded) {
      return {
        weekNum: 0,
        planItems: null,
        tasks: null,
        totalEstimatedMinutes: 0,
        tokensUsed: 0,
        degraded: true,
        message: "尚未生成诊断报告，请先在数据页生成深度诊断"
      };
    }

    try {
      const systemPrompt = "你是软考系统架构设计师考试的学习规划专家。请严格以 JSON 数组格式返回周学习计划。";
      const userPrompt =
        this.prompts.render("plan-generation", { diagnosisReport: JSON.stringify(latest) }) ||
        `诊断报告: ${JSON.stringify(latest)}`;
      const resp = await this.llm.chat({ systemPrompt, userPrompt, temperature: 0.4, maxTokens: 4000, jsonMode: false });
      const raw = resp.content.trim();
      const s = raw.indexOf("[");
      const e = raw.lastIndexOf("]");
      const planItems = JSON.parse(s >= 0 && e > s ? raw.slice(s, e + 1) : raw) as Array<{
        domainId?: number;
        domainName?: string;
        focus?: string;
        estimatedMinutes?: number;
        tasks?: string[];
      }>;

      this.db.prepare("DELETE FROM weekly_tasks WHERE week_num = ? AND source = 'AI'").run(weekNum);
      const ins = this.db.prepare(
        `INSERT INTO weekly_tasks (week_num, text, done, day, domain_id, focus, source, estimated_minutes)
         VALUES (?, ?, 0, NULL, ?, ?, 'AI', ?)`
      );
      for (const item of planItems) {
        const subTasks = Array.isArray(item.tasks) ? item.tasks : [];
        const perTask =
          subTasks.length > 0 ? Math.trunc((item.estimatedMinutes ?? 60) / subTasks.length) : (item.estimatedMinutes ?? 60);
        for (const text of subTasks) {
          ins.run(weekNum, text, item.domainId ?? null, item.focus ?? null, perTask);
        }
      }

      const savedRows = this.db
        .prepare("SELECT * FROM weekly_tasks WHERE week_num = ? ORDER BY id ASC")
        .all(weekNum) as Array<{
        id: number;
        text: string;
        done: number;
        day: string | null;
        domain_id: number | null;
        focus: string | null;
        estimated_minutes: number | null;
        source: string;
      }>;

      return {
        weekNum,
        planItems,
        tasks: savedRows.map((r) => this.toTaskView(r)),
        totalEstimatedMinutes: planItems.reduce((acc, it) => acc + (it.estimatedMinutes ?? 0), 0),
        tokensUsed: resp.tokensUsed,
        degraded: false,
        message: null
      };
    } catch (err) {
      return {
        weekNum,
        planItems: null,
        tasks: null,
        totalEstimatedMinutes: 0,
        tokensUsed: 0,
        degraded: true,
        message: `AI 规划暂不可用: ${err instanceof Error ? err.message : String(err)}`
      };
    }
  }

  toggleTask(taskId: number) {
    const row = this.db.prepare("SELECT * FROM weekly_tasks WHERE id = ?").get(taskId) as
      | {
          id: number;
          text: string;
          done: number;
          day: string | null;
          domain_id: number | null;
          focus: string | null;
          estimated_minutes: number | null;
          source: string;
        }
      | undefined;
    if (!row) throw new HttpStatusError(404, `任务不存在: ${taskId}`);
    const nextDone = row.done ? 0 : 1;
    this.db.prepare("UPDATE weekly_tasks SET done = ? WHERE id = ?").run(nextDone, taskId);
    return this.toTaskView({ ...row, done: nextDone });
  }
}

export class StudyMaterialService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly llm: LlmRegistryService,
    private readonly prompts: PromptRegistry
  ) {}

  getMaterial(taskId: number) {
    const row = this.db.prepare("SELECT * FROM study_materials WHERE weekly_task_id = ?").get(taskId) as
      | {
          id: number;
          weekly_task_id: number;
          focus: string | null;
          domain_name: string | null;
          content: string | null;
          tokens_used: number | null;
          created_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      weeklyTaskId: row.weekly_task_id,
      focus: row.focus,
      domainName: row.domain_name,
      content: row.content,
      tokensUsed: row.tokens_used,
      createdAt: row.created_at
    };
  }

  async generateMaterial(taskId: number) {
    const task = this.db
      .prepare("SELECT id, text, focus, domain_id FROM weekly_tasks WHERE id = ?")
      .get(taskId) as { id: number; text: string; focus: string | null; domain_id: number | null } | undefined;
    if (!task) throw new HttpStatusError(404, `任务不存在: ${taskId}`);

    const focus = task.focus && task.focus.trim() ? task.focus : task.text;
    let domainName = "未知领域";
    if (task.domain_id !== null) {
      const d = this.db.prepare("SELECT name FROM domains WHERE id = ?").get(task.domain_id) as
        | { name: string }
        | undefined;
      domainName = d ? d.name : `知识域#${task.domain_id}`;
    }

    const systemPrompt = "你是软考系统架构设计师考试的教学专家。请生成结构化的 Markdown 学习资料，包含 Mermaid 图表。";
    const userPrompt =
      this.prompts.render("material-generation", { focus, domainName }) || `领域: ${domainName}\n专题: ${focus}`;
    const resp = await this.llm.chat({ systemPrompt, userPrompt, temperature: 0.5, maxTokens: 4000 });
    const cleaned = resp.content
      .replace(/^```(?:markdown|md)?\s*\n/, "")
      .replace(/\n```\s*$/, "")
      .trim();

    const nowTs = formatLocalDateTime();
    this.db.prepare("DELETE FROM study_materials WHERE weekly_task_id = ?").run(taskId);
    const res = this.db
      .prepare(
        `INSERT INTO study_materials (weekly_task_id, focus, domain_name, content, tokens_used, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(taskId, focus, domainName, cleaned, resp.tokensUsed, nowTs);

    return {
      id: Number(res.lastInsertRowid),
      weeklyTaskId: taskId,
      focus,
      domainName,
      content: cleaned,
      tokensUsed: resp.tokensUsed,
      createdAt: nowTs
    };
  }
}
