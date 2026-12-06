import crypto from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  HttpStatusError,
  RUANKAO_BUDDY_SERVER_VERSION,
  RUANKAO_BUDDY_TOOLS_SCHEMA_VERSION,
  type RuankaoBuddyCore
} from "@ruankao-buddy/core";
import { withBusyRetry } from "@ruankao-buddy/db";
import { z } from "zod";
import { getOrCreateMcpToken, verifyMcpHttpRequest, type SecurityCheckResult } from "./security.js";

export { getOrCreateMcpToken, verifyMcpHttpRequest, type SecurityCheckResult };

export const MCP_LITE_TOOL_NAMES = [
  "ruankao_buddy_create_quiz",
  "ruankao_buddy_submit_answer",
  "ruankao_buddy_search_knowledge",
  "ruankao_buddy_check_char_limit"
] as const;

export const MCP_TOOL_NAMES = MCP_LITE_TOOL_NAMES;

export function getMcpManifestInfo() {
  return {
    name: "ruankao-buddy",
    edition: "community" as const,
    serverVersion: RUANKAO_BUDDY_SERVER_VERSION,
    toolsSchemaVersion: RUANKAO_BUDDY_TOOLS_SCHEMA_VERSION,
    toolCount: MCP_LITE_TOOL_NAMES.length,
    tools: [...MCP_LITE_TOOL_NAMES]
  };
}

const MAX_TEXT_BYTES = 7800;

function capText(text: string): string {
  if (Buffer.byteLength(text, "utf8") <= MAX_TEXT_BYTES) return text;
  let sliced = text.slice(0, 2600);
  while (Buffer.byteLength(sliced, "utf8") > MAX_TEXT_BYTES - 120) {
    sliced = sliced.slice(0, sliced.length - 200);
  }
  return `${sliced}\n...(内容已截断，完整内容请打开对应视图或按分页查询)`;
}

function okResult(summaryText: string, structured: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: capText(summaryText) }],
    structuredContent: structured
  };
}

function errResult(err: unknown) {
  const msg =
    err instanceof HttpStatusError
      ? err.message
      : err instanceof Error
        ? err.message
        : String(err);
  return {
    isError: true,
    content: [{ type: "text" as const, text: `操作未成功：${msg}` }]
  };
}

export interface CreateMcpServerOptions {
  getHttpBaseUrl?: () => string;
  viewsDir?: string;
}

export function createRuankaoBuddyMcpServer(core: RuankaoBuddyCore, _options: CreateMcpServerOptions = {}): McpServer {
  const server = new McpServer({
    name: "ruankao-buddy",
    version: RUANKAO_BUDDY_SERVER_VERSION
  });

  // 1. 抽题
  server.registerTool(
    "ruankao_buddy_create_quiz",
    {
      title: "创建软考练习题组",
      description: "按模式（smart / domain / wrong / random）抽取软考综合知识练习题组（不提前返回答案）",
      inputSchema: {
        domain: z.string().optional(),
        mode: z.enum(["due", "wrong", "weak", "random"]).optional(),
        count: z.number().int().min(1).max(20).optional(),
        questionType: z.enum(["MCQ", "CASE", "ESSAY"]).optional()
      }
    },
    async (args) => {
      try {
        const res = withBusyRetry(() =>
          core.quiz.createMcpQuiz({
            domain: args.domain || null,
            count: args.count ?? 5,
            mode: args.mode ?? "weak",
            questionType: args.questionType
          })
        );
        const hudLine = core.formatRpgHudLine();
        const preview = res.questions
          .map((q, idx) => `${idx + 1}. [Q${q.id}·${q.domainName ?? q.subject}] ${q.stem}`)
          .join("\n\n");
        return okResult(
          `${hudLine}\n已抽取 ${res.count} 道练习题（sessionId: ${res.sessionId}）：\n\n${preview}`,
          { ...res, hudLine } as unknown as Record<string, unknown>
        );
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 2. 提交判题
  server.registerTool(
    "ruankao_buddy_submit_answer",
    {
      title: "提交答题并判分",
      description: "提交单题作答结果，返回正误判定、解析与最新 RPG 状态条",
      inputSchema: {
        questionId: z.number().int().positive(),
        answer: z.string().min(1).max(20),
        sessionId: z.string().min(1)
      }
    },
    async (args) => {
      try {
        const res = withBusyRetry(() =>
          core.quiz.submitMcpAnswer({
            questionId: args.questionId,
            answer: args.answer,
            sessionId: args.sessionId
          })
        );
        const hudLine = core.formatRpgHudLine();
        const verdict = res.correct ? "✅ 回答正确" : `❌ 回答有误（正确答案：${res.answer}）`;
        const text = [hudLine, verdict, res.analysis ? `解析：${res.analysis}` : ""].filter(Boolean).join("\n");
        return okResult(text, { ...res, hudLine } as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 3. 考点查询
  server.registerTool(
    "ruankao_buddy_search_knowledge",
    {
      title: "检索软考考点与知识库",
      description: "按关键词检索软考系统架构设计师 17 核考点与内置知识卡片",
      inputSchema: {
        query: z.string().min(1).max(100),
        limit: z.number().int().min(1).max(15).optional()
      }
    },
    async (args) => {
      try {
        const hits = core.kp.searchKnowledge(args.query, args.limit ?? 8);
        if (hits.length === 0) {
          return okResult(`未找到与「${args.query}」匹配的考点或知识片段。`, { query: args.query, count: 0, hits: [] });
        }
        const lines = hits.map((h, i) => `${i + 1}. [${h.type}:${h.id}] ${h.title}\n   ${h.snippet}`);
        return okResult(`检索「${args.query}」共命中 ${hits.length} 条：\n${lines.join("\n")}`, {
          query: args.query,
          count: hits.length,
          hits
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  // 4. 机考论文字符数硬限检测（纯函数）
  server.registerTool(
    "ruankao_buddy_check_char_limit",
    {
      title: "机考论文字符数硬限检测",
      description: "确定性统计论文摘要（≤300 字）与正文（≤2500 字）机考字符数硬限与段落数量",
      inputSchema: {
        abstractText: z.string(),
        bodyText: z.string()
      }
    },
    async (args) => {
      try {
        const res = core.checkEssayCharLimits({
          abstractText: args.abstractText,
          bodyText: args.bodyText
        });
        const status = res.abstractOk && res.bodyOk ? "✅ 字符数满足机考硬限" : "⚠️ 超出机考字符数硬限";
        const warnText = res.warnings.length ? `\n提示：\n- ${res.warnings.join("\n- ")}` : "";
        const summary = `${status}\n- 摘要：${res.abstractChars}/${res.abstractLimit} 字\n- 正文：${res.bodyChars}/${res.bodyLimit} 字（${res.paragraphCount} 段）${warnText}`;
        return okResult(summary, res as unknown as Record<string, unknown>);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  return server;
}

export interface CreateMcpHttpHandlerOptions {
  expectedToken: string;
  getHttpBaseUrl?: () => string;
  viewsDir?: string;
}

export function createMcpHttpFetchHandler(core: RuankaoBuddyCore, options: CreateMcpHttpHandlerOptions) {
  const sessions = new Map<
    string,
    { server: McpServer; transport: WebStandardStreamableHTTPServerTransport }
  >();

  return async (req: Request): Promise<Response> => {
    const sec = verifyMcpHttpRequest(req, options.expectedToken);
    if (!sec.ok) {
      return new Response(JSON.stringify({ error: sec.error }), {
        status: sec.status ?? 403,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    const sessionId = req.headers.get("mcp-session-id");
    if (sessionId && sessions.has(sessionId)) {
      return sessions.get(sessionId)!.transport.handleRequest(req);
    }

    const mcpServer = createRuankaoBuddyMcpServer(core, {
      getHttpBaseUrl: options.getHttpBaseUrl,
      viewsDir: options.viewsDir
    });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (sid) => {
        sessions.set(sid, { server: mcpServer, transport });
      },
      onsessionclosed: (sid) => {
        sessions.delete(sid);
      }
    });
    await mcpServer.connect(transport);
    return transport.handleRequest(req);
  };
}

export function redirectConsoleToStderr(): void {
  const writeStderr = (...args: unknown[]) => {
    const formatted = args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ");
    process.stderr.write(formatted + "\n");
  };
  console.log = writeStderr;
  console.info = writeStderr;
  console.warn = writeStderr;
  console.debug = writeStderr;
}

export async function startMcpStdioServer(core: RuankaoBuddyCore, options: CreateMcpServerOptions = {}) {
  redirectConsoleToStderr();
  const mcpServer = createRuankaoBuddyMcpServer(core, options);
  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
  return { mcpServer, transport };
}
