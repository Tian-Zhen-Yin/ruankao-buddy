import type { DatabaseSync } from "node:sqlite";
import { extractText } from "unpdf";
import type { LlmRegistryService } from "./ai.js";
import { importMarkdownQuestionsToDb, parseMarkdownContent, type ImportResultDTO, type ParsedMarkdownQuestion } from "./importer.js";

export interface PdfParsedQuestion {
  source: string;
  subject: string;
  domainName: string;
  domainId?: number;
  stem: string;
  options: string[];
  answer: string;
  analysis: string;
  sourceFile?: string;
  imageUrl?: string;
}

export interface PdfConvertResult {
  mode: "ai" | "rule";
  totalPages: number;
  extractedChars: number;
  questions: PdfParsedQuestion[];
  warnings: string[];
}

const KEYWORD_DOMAIN_MAP: Array<[RegExp, string]> = [
  [/cache|流水线|编码|浮点|校验|进制|补码|CPU|内存|总线|中断|DMA|存储|海明码|CRC/i, "计算机系统基础"],
  [/进程|线程|调度|死锁|分页|分段|虚拟内存|PV操作|信号量|文件系统|I\/O|SPOOL|前趋图/i, "操作系统"],
  [/数据库|SQL|范式|函数依赖|ER图|事务|锁|并发|ACID|关系代数|无损|BCNF|3NF|2NF|1NF|主键|外键|索引|Redis|NoSQL/i, "数据库技术"],
  [/OSI|TCP|IP|UDP|HTTP|DNS|ARP|路由|子网|端口|协议|网络层|传输层|VLAN|VPN|防火墙|SDN/i, "计算机网络"],
  [/软件工程|CMMI|生命周期|敏捷|Scrum|XP|RUP|瀑布|原型|螺旋|V模型|需求|测试|维护|耦合|内聚|McCabe|Halstead|UML|用例图|类图|时序图/i, "软件工程"],
  [/架构风格|管道|过滤器|分层|黑板|MVC|事件驱动|SOA|微服务|ABSD|ATAM|质量属性|视图|ADL|构件|连接件|战术|敏感点|权衡点|DDD|限界上下文|云原生/i, "架构设计"],
  [/设计模式|GoF|创建型|结构型|行为型|工厂|单例|观察者|策略模式|装饰|代理模式|适配器|桥接|组合模式|外观|享元|模板方法|命令模式|状态模式|迭代器|访问者|中介者|备忘录|职责链|原型模式|建造者/i, "设计模式"],
  [/安全|加密|解密|RSA|AES|DES|MD5|SHA|认证|授权|审计|数字签名|CA|PKI|STRIDE|等保|国密|CIA|机密性|完整性|可用性|攻击|入侵|漏洞|XSS|SQL注入|CSRF|DDoS/i, "系统安全"],
  [/项目|PERT|CPM|甘特|WBS|风险管理|挣值|EVM|SPI|CPI|进度|成本|质量管理|沟通|干系人|配置管理|变更控制|关键路径/i, "项目管理"]
];

export const VALID_DOMAIN_NAMES = [
  "计算机系统基础",
  "操作系统",
  "数据库技术",
  "计算机网络",
  "软件工程",
  "架构设计",
  "设计模式",
  "系统安全",
  "项目管理"
] as const;

export function classifyQuestionDomain(text: string): string {
  let bestDomain = "架构设计";
  let bestScore = 0;
  for (const [pattern, domain] of KEYWORD_DOMAIN_MAP) {
    const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
    const matches = text.match(new RegExp(pattern.source, flags));
    const score = matches ? matches.length : 0;
    if (score > bestScore) {
      bestScore = score;
      bestDomain = domain;
    }
  }
  return bestDomain;
}

export async function extractPdfText(buffer: Uint8Array | Buffer): Promise<{
  totalPages: number;
  pages: string[];
  fullText: string;
}> {
  const bytes = buffer instanceof Uint8Array ? new Uint8Array(buffer) : new Uint8Array(buffer);
  const result = await extractText(bytes, { mergePages: false });
  const pages = Array.isArray(result.text) ? result.text : [String(result.text ?? "")];
  const cleanedPages = pages.map((p) => cleanPageNoise(p));
  return {
    totalPages: result.totalPages ?? cleanedPages.length,
    pages: cleanedPages,
    fullText: cleanedPages.join("\n\n").trim()
  };
}

function cleanPageNoise(pageText: string): string {
  const lines = pageText.replace(/\r\n/g, "\n").split("\n");
  const kept: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      kept.push("");
      continue;
    }
    // Skip standalone page number markers like "- 3 -", "第 3 页", "3 / 12"
    if (/^[-—–\s]*\d+\s*[-—–\s]*$/.test(line)) continue;
    if (/^第\s*\d+\s*页(\s*共\s*\d+\s*页)?$/.test(line)) continue;
    if (/^\d+\s*\/\s*\d+$/.test(line)) continue;
    kept.push(line);
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function extractTrailingAnswerMap(text: string): { bodyText: string; answerMap: Map<string, string> } {
  const answerMap = new Map<string, string>();
  const marker = /(?:^|\n)(?:#+\s*)?(?:参考答案|标准答案|答案汇总|答案速查|【参考答案】)\s*[:：]?\s*\n([\s\S]+)$/;
  const match = marker.exec(text);
  if (!match || match.index === undefined) {
    return { bodyText: text, answerMap };
  }
  const tail = match[1] ?? "";
  // Support "1.A 2.B", "1、C", "(1) D", "1: A"
  const pairRegex = /(?:[（(]\s*(\d+)\s*[)）]|(\d+)\s*[.、:：)\]]?)\s*([A-D])\b/gi;
  let m: RegExpExecArray | null;
  while ((m = pairRegex.exec(tail)) !== null) {
    const num = m[1] || m[2];
    const ans = (m[3] || "").toUpperCase();
    if (num && ans) {
      answerMap.set(num, ans);
    }
  }
  // Support range format like "1-5 ABCDD" or "1~5: ABCDD"
  const rangeRegex = /(\d+)\s*[-~～]\s*(\d+)\s*[:：]?\s*([A-D]{2,10})/gi;
  while ((m = rangeRegex.exec(tail)) !== null) {
    const start = Number(m[1]);
    const letters = (m[3] || "").toUpperCase();
    for (let i = 0; i < letters.length; i++) {
      answerMap.set(String(start + i), letters[i]!);
    }
  }
  if (answerMap.size === 0) {
    return { bodyText: text, answerMap };
  }
  return {
    bodyText: text.slice(0, match.index).trim(),
    answerMap
  };
}

function extractOptionsFromBlock(textBeforeAnswer: string): { stem: string; options: string[] } {
  // Normalize inline options like "A. foo   B. bar" into newline-separated options
  const normalized = textBeforeAnswer.replace(
    /([^\n])\s+([A-D]\s*[.、)）])\s*/g,
    "$1\n$2 "
  );
  const optRegex = /(?:^|\n)\s*(?:[（(]?([A-D])[)）]?[.、)）]\s*|\*\*([A-D])\*\*\.?\s*)/g;
  const matches: Array<{ label: string; index: number; contentStart: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = optRegex.exec(normalized)) !== null) {
    const label = (m[1] || m[2] || "").toUpperCase();
    if (!label) continue;
    // Keep sequential A -> B -> C -> D to avoid false positives inside stem
    const expected = ["A", "B", "C", "D"][matches.length];
    if (label === expected) {
      matches.push({ label, index: m.index, contentStart: m.index + m[0].length });
    }
  }
  if (matches.length < 2) {
    return { stem: textBeforeAnswer.trim(), options: [] };
  }
  const stem = normalized.slice(0, matches[0]!.index).trim();
  const options: string[] = [];
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i]!.contentStart;
    const end = i + 1 < matches.length ? matches[i + 1]!.index : normalized.length;
    const optText = normalized.slice(start, end).replace(/\s*\n\s*/g, " ").trim();
    options.push(optText);
  }
  return { stem, options };
}

/**
 * Pure deterministic rule-based parser for MCQ text extracted from PDFs.
 */
export function parseQuestionsFromText(
  rawText: string,
  sourceFile = "upload.pdf"
): { questions: PdfParsedQuestion[]; warnings: string[] } {
  const warnings: string[] = [];
  const norm = rawText.replace(/\r\n/g, "\n").trim();
  if (!norm) {
    return { questions: [], warnings: ["未提取到有效文本内容"] };
  }

  const { bodyText, answerMap } = extractTrailingAnswerMap(norm);

  // Split by question numbers at start of line: "1.", "1、", "(1)", "（1）", "第1题"
  const chunks = bodyText.split(/\n(?=\s*(?:第\s*\d+\s*题|[（(]\s*\d+\s*[)）]|\d+\s*[.、]))/);
  const questions: PdfParsedQuestion[] = [];
  let missingAnswerCount = 0;

  for (const rawChunk of chunks) {
    const chunk = rawChunk.trim();
    if (chunk.length < 10) continue;

    const numMatch = /^(?:第\s*(\d+)\s*题\s*[.、:：]?|[（(]\s*(\d+)\s*[)）]\s*[.、]?|(\d+)\s*[.、])\s*/.exec(chunk);
    if (!numMatch) continue;
    const qNum = numMatch[1] || numMatch[2] || numMatch[3] || "";
    const withoutNum = chunk.slice(numMatch[0].length).trim();

    // Extract inline answer and analysis if present
    let answer = "";
    let analysis = "";
    let beforeAnswer = withoutNum;

    const ansMatch = /(?:^|\n)\s*(?:【?(?:参考|标准|正确)?答案】?|\*\*答案\*\*)\s*[:：]?\s*([A-D])/i.exec(withoutNum);
    if (ansMatch && ansMatch.index !== undefined) {
      answer = (ansMatch[1] || "").toUpperCase();
      beforeAnswer = withoutNum.slice(0, ansMatch.index).trim();
      const afterAns = withoutNum.slice(ansMatch.index + ansMatch[0].length).trim();
      const anaMatch = /(?:【?(?:答案|试题|参考)?解析】?|\*\*解析\*\*)\s*[:：]?\s*([\s\S]+)/i.exec(afterAns);
      if (anaMatch) {
        analysis = (anaMatch[1] || "").replace(/\s*\n\s*/g, " ").trim();
      }
    } else {
      // Also handle inline "( B )" or "（B）" right at the end of stem or trailing answer map
      const anaOnly = /(?:^|\n)\s*(?:【?(?:答案|试题|参考)?解析】?|\*\*解析\*\*)\s*[:：]?\s*([\s\S]+)/i.exec(withoutNum);
      if (anaOnly && anaOnly.index !== undefined) {
        beforeAnswer = withoutNum.slice(0, anaOnly.index).trim();
        analysis = (anaOnly[1] || "").replace(/\s*\n\s*/g, " ").trim();
      }
      if (qNum && answerMap.has(qNum)) {
        answer = answerMap.get(qNum)!;
      }
    }

    const { stem, options } = extractOptionsFromBlock(beforeAnswer);
    if (!stem || options.length < 2) {
      continue;
    }

    if (!answer) {
      missingAnswerCount++;
    }

    const cleanStem = stem.replace(/\s*\n\s*/g, " ").trim();
    const domainName = classifyQuestionDomain(`${cleanStem} ${options.join(" ")} ${analysis}`);

    questions.push({
      source: "PDF",
      subject: "综合知识",
      domainName,
      stem: cleanStem,
      options,
      answer: answer || "",
      analysis,
      sourceFile
    });
  }

  if (questions.length === 0) {
    warnings.push("规则引擎未能识别出标准选择题结构（题号 + A/B/C/D 选项），建议开启「AI 辅助清洗」或检查 PDF 是否为扫描图片。");
  } else if (missingAnswerCount > 0) {
    warnings.push(`有 ${missingAnswerCount} 道题未检测到答案（answer 为空），请在下方 JSON 中补全后再导入，或开启「AI 辅助清洗」。`);
  }

  return { questions, warnings };
}

function splitTextForAi(text: string, maxChars = 5500): string[] {
  if (text.length <= maxChars) return [text];
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    let end = Math.min(cursor + maxChars, text.length);
    if (end < text.length) {
      // Try to split cleanly before a question number
      const slice = text.slice(cursor, end);
      const lastQ = slice.search(/\n\s*(?:\d+[.、]|[（(]\d+[)）])[^\n]*$/);
      if (lastQ > maxChars * 0.5) {
        end = cursor + lastQ;
      } else {
        const lastNl = slice.lastIndexOf("\n");
        if (lastNl > maxChars * 0.5) {
          end = cursor + lastNl;
        }
      }
    }
    chunks.push(text.slice(cursor, end).trim());
    cursor = end;
  }
  return chunks.filter(Boolean);
}

function extractJsonArrayFromLlm(content: string): unknown[] | null {
  const trimmed = content.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? (fenced[1] ?? "").trim() : trimmed;
  const start = candidate.indexOf("[");
  const end = candidate.lastIndexOf("]");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeAiQuestion(raw: unknown, sourceFile: string): PdfParsedQuestion | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const stem = String(obj.stem ?? "").trim();
  const rawOptions = Array.isArray(obj.options) ? obj.options : [];
  const options = rawOptions
    .map((o) => String(o ?? "").replace(/^[A-D][.、)）]\s*/i, "").trim())
    .filter(Boolean);
  if (!stem || options.length < 2) return null;
  const answer = String(obj.answer ?? "").trim().toUpperCase().replace(/[^A-D]/g, "").slice(0, 1);
  const analysis = String(obj.analysis ?? "").trim();
  const rawDomain = String(obj.domainName ?? obj.domain ?? "").trim();
  const domainName = (VALID_DOMAIN_NAMES as readonly string[]).includes(rawDomain)
    ? rawDomain
    : classifyQuestionDomain(`${stem} ${options.join(" ")} ${analysis}`);
  return {
    source: "PDF",
    subject: String(obj.subject ?? "综合知识").trim() || "综合知识",
    domainName,
    stem,
    options,
    answer,
    analysis,
    sourceFile
  };
}

export async function convertPdfBufferToQuestions(
  buffer: Uint8Array | Buffer,
  options: {
    filename?: string;
    useAi?: boolean;
    llm?: LlmRegistryService;
    db?: DatabaseSync;
  } = {}
): Promise<PdfConvertResult> {
  const filename = options.filename || "upload.pdf";
  const { totalPages, fullText } = await extractPdfText(buffer);

  if (fullText.replace(/\s+/g, "").length < 20) {
    return {
      mode: "rule",
      totalPages,
      extractedChars: fullText.length,
      questions: [],
      warnings: ["未从 PDF 中提取到足够的可选中文本，该文件可能是图片扫描版，请先使用 OCR 转为文字版 PDF 或 Markdown。"]
    };
  }

  // Check if AI cleaning is requested and a real (non-MOCK) provider is active
  if (options.useAi && options.llm) {
    let hasRealProvider = true;
    if (options.db) {
      const active = options.db
        .prepare("SELECT provider FROM llm_provider_configs WHERE active = 1 AND enabled = 1 LIMIT 1")
        .get() as { provider: string } | undefined;
      hasRealProvider = Boolean(active && active.provider !== "MOCK");
    }

    if (!hasRealProvider) {
      const ruleRes = parseQuestionsFromText(fullText, filename);
      return {
        mode: "rule",
        totalPages,
        extractedChars: fullText.length,
        questions: ruleRes.questions,
        warnings: [
          "当前未启用真实大模型（处于本地 Mock 模式），已自动回退为本地规则解析；如需 AI 辅助清洗，请先在「AI 模型配置」启用 DeepSeek / 智谱 / Ollama。",
          ...ruleRes.warnings
        ]
      };
    }

    const chunks = splitTextForAi(fullText, 5500);
    const aiQuestions: PdfParsedQuestion[] = [];
    const warnings: string[] = [];

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]!;
      try {
        const res = await options.llm.chat({
          systemPrompt:
            "你是软考系统架构设计师题库结构化助手。请将用户提供的 PDF 原始试题文本整理为严格合法的 JSON 数组，不要输出任何额外说明文字。",
          userPrompt:
            `请从以下第 ${i + 1}/${chunks.length} 段 PDF 试题文本中提取所有选择题，严格按此 JSON 数组格式返回：\n` +
            `[{"domainName":"架构设计","stem":"题干内容","options":["选项A内容","选项B内容","选项C内容","选项D内容"],"answer":"A","analysis":"解析内容"}]\n` +
            `要求：\n` +
            `1. options 数组中只放选项正文，去掉开头的 A./B./C./D. 标记；\n` +
            `2. domainName 必须从以下 9 个中选一个：${VALID_DOMAIN_NAMES.join("、")}；\n` +
            `3. 如果原文没有给出答案，answer 留空字符串 ""；如果没有解析，analysis 留空字符串 ""；\n` +
            `4. 只输出 JSON 数组，不要输出 Markdown 以外的解释。\n\n` +
            `原始文本：\n${chunk}`,
          temperature: 0.1,
          maxTokens: 4000
        });
        const arr = extractJsonArrayFromLlm(res.content);
        if (arr) {
          for (const item of arr) {
            const norm = normalizeAiQuestion(item, filename);
            if (norm) aiQuestions.push(norm);
          }
        } else {
          warnings.push(`第 ${i + 1} 段 AI 返回非标准 JSON，已用本地规则兜底该段。`);
          aiQuestions.push(...parseQuestionsFromText(chunk, filename).questions);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`第 ${i + 1} 段 AI 清洗失败（${msg}），已用本地规则兜底该段。`);
        aiQuestions.push(...parseQuestionsFromText(chunk, filename).questions);
      }
    }

    if (aiQuestions.length > 0) {
      return {
        mode: "ai",
        totalPages,
        extractedChars: fullText.length,
        questions: aiQuestions,
        warnings
      };
    }
    const fallback = parseQuestionsFromText(fullText, filename);
    return {
      mode: "rule",
      totalPages,
      extractedChars: fullText.length,
      questions: fallback.questions,
      warnings: ["AI 未提取出有效题目，已回退为本地规则解析。", ...warnings, ...fallback.warnings]
    };
  }

  const ruleRes = parseQuestionsFromText(fullText, filename);
  return {
    mode: "rule",
    totalPages,
    extractedChars: fullText.length,
    questions: ruleRes.questions,
    warnings: ruleRes.warnings
  };
}

/**
 * Parse flexible batch import text: JSON array, JSONL, or Markdown question format.
 */
export function parseBatchImportText(rawText: string, filename = "batch-import.txt"): PdfParsedQuestion[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  // 1. Try JSON array or single JSON object
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      return list
        .map((item) => normalizeBatchItem(item, filename))
        .filter((q): q is PdfParsedQuestion => q !== null);
    } catch {
      // Fall through to JSONL
    }
  }

  // 2. Try JSONL (one JSON object per line)
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length > 0 && lines[0]!.startsWith("{")) {
    const out: PdfParsedQuestion[] = [];
    for (const line of lines) {
      try {
        const q = normalizeBatchItem(JSON.parse(line), filename);
        if (q) out.push(q);
      } catch {
        // skip invalid line
      }
    }
    if (out.length > 0) return out;
  }

  // 3. Try Markdown question bank format
  const mdQuestions = parseMarkdownContent(trimmed, filename.endsWith(".md") ? filename : "custom.md");
  if (mdQuestions.length > 0) {
    return mdQuestions.map((q) => ({
      source: q.source,
      subject: q.subject,
      domainName: q.domainName,
      stem: q.stem,
      options: safeParseOptions(q.optionsJson),
      answer: q.answer,
      analysis: q.analysis,
      sourceFile: q.sourceFile,
      imageUrl: q.imageUrl
    }));
  }

  // 4. Last fallback: raw plain-text question rules
  return parseQuestionsFromText(trimmed, filename).questions;
}

function safeParseOptions(optionsJson: string): string[] {
  try {
    const arr = JSON.parse(optionsJson);
    return Array.isArray(arr) ? arr.map(String) : [];
  } catch {
    return [];
  }
}

function normalizeBatchItem(raw: unknown, sourceFile: string): PdfParsedQuestion | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const stem = String(obj.stem ?? "").trim();
  if (!stem) return null;
  const options = Array.isArray(obj.options)
    ? obj.options.map((o) => String(o ?? "").replace(/^[A-D][.、)）]\s*/i, "").trim()).filter(Boolean)
    : typeof obj.optionsJson === "string"
      ? safeParseOptions(obj.optionsJson)
      : [];
  const answer = String(obj.answer ?? "").trim().toUpperCase();
  const analysis = String(obj.analysis ?? "").trim();
  const domainId = typeof obj.domainId === "number" && Number.isFinite(obj.domainId) ? obj.domainId : undefined;
  const rawDomainName = String(obj.domainName ?? obj.domain ?? "").trim();
  const domainName = rawDomainName || classifyQuestionDomain(`${stem} ${options.join(" ")} ${analysis}`);
  return {
    source: String(obj.source ?? "MANUAL").trim() || "MANUAL",
    subject: String(obj.subject ?? "综合知识").trim() || "综合知识",
    domainName,
    domainId,
    stem,
    options: options.length > 0 ? options : ["A", "B", "C", "D"],
    answer,
    analysis,
    sourceFile: String(obj.sourceFile ?? sourceFile),
    imageUrl: String(obj.imageUrl ?? "")
  };
}

export function importStructuredQuestionsToDb(
  db: DatabaseSync,
  items: PdfParsedQuestion[],
  dryRun = false
): ImportResultDTO {
  const domainRows = db.prepare("SELECT id, name FROM domains").all() as Array<{ id: number; name: string }>;
  const nameById = new Map(domainRows.map((d) => [d.id, d.name]));

  const validItems: ParsedMarkdownQuestion[] = [];
  const errors: string[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (!item.stem || !item.answer) {
      errors.push(`第 ${i + 1} 题缺少题干或答案，已跳过`);
      continue;
    }
    const domainName =
      (item.domainId !== undefined ? nameById.get(item.domainId) : undefined) ??
      item.domainName ??
      classifyQuestionDomain(item.stem);
    validItems.push({
      source: item.source || "PDF",
      subject: item.subject || "综合知识",
      stem: item.stem,
      optionsJson: JSON.stringify(item.options),
      answer: item.answer,
      analysis: item.analysis || "",
      sourceFile: item.sourceFile || "batch-import",
      imageUrl: item.imageUrl || "",
      domainName
    });
  }

  const res = importMarkdownQuestionsToDb(db, validItems, dryRun);
  return {
    totalParsed: items.length,
    imported: res.imported,
    skippedDuplicates: res.skippedDuplicates,
    errors: [...errors, ...res.errors]
  };
}
