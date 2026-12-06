import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

export const FILE_DOMAIN_MAP: Record<string, string> = {
  "01-computer-systems": "计算机系统基础",
  "02-os-concepts": "操作系统",
  "03-database": "数据库技术",
  "04-networking": "计算机网络",
  "05-uml": "软件工程",
  "06-ip-and-standards": "软件工程",
  "07-software-engineering": "软件工程",
  "08-project-management": "项目管理",
  "09-software-metrics": "软件工程",
  "10-architecture-styles": "架构设计",
  "11-quality-attributes": "架构设计",
  "12-atam-evaluation": "架构设计",
  "13-design-patterns": "设计模式",
  "14-absd-views": "架构设计",
  "15-microservice-cloud-native": "架构设计",
  "16-middleware": "架构设计",
  "17-distributed-transactions": "架构设计",
  "18-cache": "架构设计",
  "19-big-data": "架构设计",
  "20-reliability": "架构设计",
  "21-security": "系统安全",
  "22-embedded": "计算机系统基础",
  "23-english-reading": "软件工程",
  "24-devops-serverless": "架构设计",
  "25-enterprise-integration": "架构设计",
  "26-soa-evolution": "架构设计"
};

export interface ParsedMarkdownQuestion {
  source: string;
  subject: string;
  stem: string;
  optionsJson: string;
  answer: string;
  analysis: string;
  sourceFile: string;
  imageUrl: string;
  domainName: string;
}

/**
 * Exact TypeScript port of scripts/parse_markdown_questions.py#parse_question_block.
 */
export function parseQuestionBlock(blockText: string, sourceFile: string, domainName = "架构设计"): ParsedMarkdownQuestion | null {
  const normalized = blockText.replace(/\r\n/g, "\n").trim();
  const lines = normalized.split("\n");
  if (lines.length < 3) {
    return null;
  }

  let stem = lines[0]!.replace(/^###\s*\d+\.\s*/, "").trim();
  const options: string[] = [];
  let answer = "";
  let analysis = "";
  let inAnalysis = false;

  for (const rawLine of lines.slice(1)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("**答案**")) {
      answer = line.replace(/\*\*答案\*\*[：:]\s*/, "").trim();
      inAnalysis = false;
    } else if (line.startsWith("**解析**")) {
      analysis = line.replace(/\*\*解析\*\*[：:]\s*/, "").trim();
      inAnalysis = true;
    } else if (inAnalysis) {
      analysis += line;
    } else if (/^(?:✅\s*)?(?:\*\*)?[A-D](?:\*\*)?\./.test(line)) {
      let opt = line.replace(/^(?:✅\s*)?(?:\*\*)?[A-D](?:\*\*)?\.\s*/, "");
      opt = opt.replace(/^\*\*(.+?)\*\*$/, "$1");
      opt = opt.replace(/\*\*$/, "");
      options.push(opt.trim());
    }
  }

  if (!answer || !stem) {
    return null;
  }

  let imageUrl = "";
  const mdImg = /!\[([^\]]*)\]\(([^)]+)\)/.exec(stem);
  if (mdImg && mdImg.index !== undefined) {
    imageUrl = (mdImg[2] ?? "").trim();
    stem = (stem.slice(0, mdImg.index) + stem.slice(mdImg.index + mdImg[0].length)).trim();
  }

  return {
    source: "GITHUB",
    subject: "综合知识",
    stem,
    optionsJson: `[${options.map((o) => JSON.stringify(o)).join(", ")}]`,
    answer,
    analysis,
    sourceFile,
    imageUrl,
    domainName
  };
}

export function parseMarkdownContent(content: string, filename = "custom.md"): ParsedMarkdownQuestion[] {
  const norm = content.replace(/\r\n/g, "\n");
  const stemName = path.parse(filename).name;
  const domainName = FILE_DOMAIN_MAP[stemName] ?? "架构设计";
  const blocks = norm.split("\n---\n");
  const questions: ParsedMarkdownQuestion[] = [];
  for (const block of blocks) {
    const stripped = block.trim();
    if (!stripped) continue;
    if (stripped.startsWith("#") && !stripped.startsWith("##")) {
      continue;
    }
    const q = parseQuestionBlock(block, path.basename(filename), domainName);
    if (q) {
      questions.push(q);
    }
  }
  return questions;
}

export function parseMarkdownFile(filepath: string): ParsedMarkdownQuestion[] {
  const content = fs.readFileSync(filepath, "utf8");
  return parseMarkdownContent(content, path.basename(filepath));
}

export function parseMarkdownPath(targetPath: string): ParsedMarkdownQuestion[] {
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    return parseMarkdownFile(targetPath);
  }
  const files = fs
    .readdirSync(targetPath)
    .filter((f) => f.endsWith(".md") && f !== "README.md")
    .sort();
  const all: ParsedMarkdownQuestion[] = [];
  for (const file of files) {
    all.push(...parseMarkdownFile(path.join(targetPath, file)));
  }
  return all;
}

export interface ImportResultDTO {
  totalParsed: number;
  imported: number;
  skippedDuplicates: number;
  errors: string[];
}

export function importMarkdownQuestionsToDb(
  db: DatabaseSync,
  questions: ParsedMarkdownQuestion[],
  dryRun = false
): ImportResultDTO {
  const domainRows = db.prepare("SELECT id, name FROM domains").all() as Array<{ id: number; name: string }>;
  const domainByName = new Map(domainRows.map((d) => [d.name, d.id]));
  let imported = 0;
  let skippedDuplicates = 0;
  const errors: string[] = [];

  if (!dryRun) {
    db.exec("BEGIN IMMEDIATE;");
  }
  try {
    const checkDup = db.prepare("SELECT 1 FROM questions WHERE stem = ? LIMIT 1");
    const insertDomain = db.prepare("INSERT INTO domains (name, pct, priority, state) VALUES (?, 0, '掌握', '待诊断')");
    const insertQ = db.prepare(
      `INSERT INTO questions
        (source, subject, question_type, domain_id, stem, options_json, answer, analysis, source_file, image_url)
       VALUES (?, ?, 'MCQ', ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const q of questions) {
      const exists = checkDup.get(q.stem);
      if (exists) {
        skippedDuplicates++;
        continue;
      }
      if (!dryRun) {
        let domainId = domainByName.get(q.domainName);
        if (domainId === undefined) {
          const r = insertDomain.run(q.domainName);
          domainId = Number(r.lastInsertRowid);
          domainByName.set(q.domainName, domainId);
        }
        insertQ.run(
          q.source,
          q.subject,
          domainId,
          q.stem,
          q.optionsJson,
          q.answer,
          q.analysis,
          q.sourceFile,
          q.imageUrl || null
        );
      }
      imported++;
    }
    if (!dryRun) {
      db.exec("COMMIT;");
    }
  } catch (err) {
    if (!dryRun) {
      try {
        db.exec("ROLLBACK;");
      } catch {
        // ignore
      }
    }
    errors.push(err instanceof Error ? err.message : String(err));
  }

  return {
    totalParsed: questions.length,
    imported,
    skippedDuplicates,
    errors
  };
}
