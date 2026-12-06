import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { HttpStatusError } from "./errors.js";
import type { FiveElementsService, GameDelta, GameService } from "./game.js";
import { importMarkdownQuestionsToDb, parseMarkdownPath, type ImportResultDTO } from "./importer.js";
import { addDays, daysBetween, formatLocalDate, formatLocalDateTime } from "./time.js";

export interface QuestionRow {
  id: number;
  source: string;
  subject: string;
  question_type: string | null;
  domain_id: number | null;
  domain_name?: string | null;
  kp_node_id: number | null;
  paper_id: number | null;
  exam_sort: number | null;
  stem: string;
  options_json: string | null;
  answer: string | null;
  analysis: string | null;
  exam_year: string | null;
  source_file: string | null;
  image_url: string | null;
  flag_type: string | null;
  flag_note: string | null;
  flagged_at: string | null;
}

export interface QuestionDTO {
  id: number;
  source: string;
  subject: string;
  type: string;
  domainId: number | null;
  domainName: string | null;
  stem: string;
  optionsJson: string | null;
  answer: string | null;
  analysis: string | null;
  examYear: string | null;
  sourceFile: string | null;
  imageUrl: string | null;
  answered: boolean | null;
  lastCorrect: boolean | null;
  flagType: string | null;
  flagNote: string | null;
}

/**
 * Type-isolated MCP question view: NEVER contains `answer` or `analysis`!
 */
export interface QuestionView {
  id: number;
  subject: string;
  type: string;
  domainId: number | null;
  domainName: string | null;
  stem: string;
  options: unknown;
  examYear: string | null;
  imageUrl: string | null;
}

export function toQuestionView(q: QuestionRow | QuestionDTO): QuestionView {
  const optionsJson = "optionsJson" in q ? q.optionsJson : q.options_json;
  let parsedOptions: unknown = null;
  if (optionsJson) {
    try {
      parsedOptions = JSON.parse(optionsJson);
    } catch {
      parsedOptions = optionsJson;
    }
  }
  return {
    id: q.id,
    subject: q.subject,
    type: ("type" in q ? q.type : q.question_type) ?? "MCQ",
    domainId: "domainId" in q ? q.domainId : q.domain_id,
    domainName: ("domainName" in q ? q.domainName : q.domain_name) ?? null,
    stem: q.stem,
    options: parsedOptions,
    examYear: "examYear" in q ? q.examYear : q.exam_year,
    imageUrl: "imageUrl" in q ? q.imageUrl : q.image_url
  };
}

function shuffleInPlace<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

const PLAN_START_DATE = "2026-07-28";
const EXAM_TARGET_DATE = "2026-10-24";
const QUIZ_INTERVALS = [1, 1, 3, 7, 14, 30] as const;

/**
 * 错因标准口径：前 4 类为选择题通用错因，后 5 类为案例演练专属错因（见 case-analyst 技能）。
 */
export const ERROR_TYPES = [
  "CONCEPT_MISS",
  "MISREAD",
  "MEMORY_CONFUSE",
  "CALC_ERROR",
  "TERM_MISS",
  "SCENARIO_DETACH",
  "TRADEOFF_INCOMPLETE",
  "DIAGRAM_MISREAD",
  "CONCEPT_CONFUSION"
] as const;
export type ErrorTypeCode = (typeof ERROR_TYPES)[number];

export const CASE_ERROR_TYPES = ERROR_TYPES.slice(4) as readonly ErrorTypeCode[];

export const ERROR_TYPE_LABELS: Record<ErrorTypeCode, string> = {
  CONCEPT_MISS: "概念不会",
  MISREAD: "审题失误",
  MEMORY_CONFUSE: "记忆混淆",
  CALC_ERROR: "计算错误",
  TERM_MISS: "缺标准术语",
  SCENARIO_DETACH: "未结合题干",
  TRADEOFF_INCOMPLETE: "权衡不完整",
  DIAGRAM_MISREAD: "读图偏差",
  CONCEPT_CONFUSION: "概念混淆"
};

export function normalizeErrorType(raw?: string | null): ErrorTypeCode {
  if (!raw) return "CONCEPT_MISS";
  const trimmed = raw.trim();
  const upper = trimmed.toUpperCase();
  if ((ERROR_TYPES as readonly string[]).includes(upper)) {
    return upper as ErrorTypeCode;
  }
  // 先判"概念混淆"（案例专属），再判泛化的"混淆/记忆"（选择题记忆混淆）
  if (trimmed.includes("概念混淆") || trimmed.includes("张冠李戴")) return "CONCEPT_CONFUSION";
  if (trimmed.includes("术语")) return "TERM_MISS";
  if (trimmed.includes("未结合") || trimmed.includes("脱节") || trimmed.includes("没结合")) return "SCENARIO_DETACH";
  if (trimmed.includes("权衡") || trimmed.includes("此消彼长")) return "TRADEOFF_INCOMPLETE";
  if (trimmed.includes("读图") || trimmed.includes("看图") || trimmed.includes("图理解")) return "DIAGRAM_MISREAD";
  if (trimmed.includes("审题")) return "MISREAD";
  if (trimmed.includes("记忆") || trimmed.includes("遗忘") || trimmed.includes("混淆")) return "MEMORY_CONFUSE";
  if (trimmed.includes("计算")) return "CALC_ERROR";
  return "CONCEPT_MISS";
}

export class PriorityService {
  constructor(private readonly db: DatabaseSync) {}

  getDomainFrequency() {
    const rows = this.db
      .prepare(
        `SELECT q.id, q.domain_id, d.name AS domain_name, q.exam_year
         FROM questions q
         JOIN domains d ON q.domain_id = d.id
         WHERE q.source NOT IN ('OUTDATED', 'MOCK') AND q.flag_type IS NULL
         ORDER BY q.id ASC`
      )
      .all() as Array<{ id: number; domain_id: number; domain_name: string; exam_year: string | null }>;

    const total = rows.length;
    const byDomain = new Map<number, { name: string; count: number; yearly: Record<string, number> }>();
    for (const r of rows) {
      let bucket = byDomain.get(r.domain_id);
      if (!bucket) {
        bucket = { name: r.domain_name, count: 0, yearly: {} };
        byDomain.set(r.domain_id, bucket);
      }
      bucket.count += 1;
      if (r.exam_year && r.exam_year.length > 0) {
        bucket.yearly[r.exam_year] = (bucket.yearly[r.exam_year] ?? 0) + 1;
      }
    }

    const result = Array.from(byDomain.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([domainId, info]) => ({
        domainId,
        name: info.name,
        count: info.count,
        frequency: total > 0 ? info.count / total : 0,
        yearlyBreakdown: info.yearly
      }));

    result.sort((a, b) => b.frequency - a.frequency || a.domainId - b.domainId);
    return result;
  }

  /** 各知识域正确率（0–1）；无作答记录的域不在结果中。弹性计划按专题归属取用。 */
  getMasteryByDomain(): Map<number, number> {
    const rows = this.db
      .prepare(
        `SELECT q.domain_id AS domainId, COUNT(*) AS total,
                SUM(CASE WHEN ar.is_correct = 1 THEN 1 ELSE 0 END) AS correct
         FROM answer_records ar
         JOIN questions q ON ar.question_id = q.id
         WHERE q.domain_id IS NOT NULL
         GROUP BY q.domain_id`
      )
      .all() as Array<{ domainId: number; total: number; correct: number | null }>;
    const map = new Map<number, number>();
    for (const r of rows) {
      map.set(r.domainId, r.total > 0 ? (r.correct ?? 0) / r.total : 0.5);
    }
    return map;
  }

  calcUrgency(now: Date = new Date()): number {
    const totalDays = daysBetween(PLAN_START_DATE, EXAM_TARGET_DATE);
    const remainDays = daysBetween(formatLocalDate(now), EXAM_TARGET_DATE);
    if (remainDays <= 0) return 1.5;
    const progress = 1.0 - remainDays / totalDays;
    return 1.0 + progress * 0.5;
  }

  getPriorityList(now: Date = new Date()) {
    const freqList = this.getDomainFrequency();
    const masteryMap = this.getMasteryByDomain();
    const urgency = this.calcUrgency(now);

    const list = freqList.map((freq) => {
      const mastery = masteryMap.get(freq.domainId) ?? 0.5;
      const priority = freq.frequency * (1 - mastery) * urgency;
      return {
        domainId: freq.domainId,
        name: freq.name,
        frequency: Math.round(freq.frequency * 1000) / 10.0,
        mastery: Math.round(mastery * 1000) / 10.0,
        priority: Math.round(priority * 1000) / 1000.0,
        questionCount: freq.count,
        urgency: Math.round(urgency * 100) / 100.0,
        recommend: "LOW" as "HIGH" | "MEDIUM" | "LOW"
      };
    });

    list.sort((a, b) => b.priority - a.priority || a.domainId - b.domainId);
    list.forEach((item, idx) => {
      item.recommend = idx < 3 ? "HIGH" : idx < 6 ? "MEDIUM" : "LOW";
    });
    return list;
  }

  getRecommendedDomainId(now: Date = new Date()): number | null {
    const list = this.getPriorityList(now);
    return list.length > 0 ? list[0]!.domainId : null;
  }

  getKpMastery() {
    const countRows = this.db
      .prepare(
        `SELECT qq.domain_id AS domainId, qq.knowledge_point AS kp, d.name AS domainName, COUNT(*) AS count
         FROM question_quality qq
         JOIN domains d ON qq.domain_id = d.id
         GROUP BY qq.domain_id, qq.knowledge_point, d.name`
      )
      .all() as Array<{ domainId: number; kp: string; domainName: string; count: number }>;

    if (countRows.length === 0) return [];

    const aggRows = this.db
      .prepare(
        `SELECT qq.domain_id AS domainId, qq.knowledge_point AS kp,
                COUNT(ar.id) AS answered,
                SUM(CASE WHEN ar.is_correct = 1 THEN 1 ELSE 0 END) AS correct
         FROM question_quality qq
         JOIN answer_records ar ON ar.question_id = qq.question_id
         GROUP BY qq.domain_id, qq.knowledge_point`
      )
      .all() as Array<{ domainId: number; kp: string; answered: number; correct: number | null }>;

    const aggMap = new Map(aggRows.map((r) => [`${r.domainId}|${r.kp}`, r]));
    const result = countRows.map((meta) => {
      const agg = aggMap.get(`${meta.domainId}|${meta.kp}`);
      const answered = agg?.answered ?? 0;
      const correct = agg?.correct ?? 0;
      const correctRate = answered > 0 ? correct / answered : -1;
      const mastery = answered === 0 ? 0 : correctRate;
      const weakness = (1 - mastery) * Math.min(1, (answered + 1) / 5.0);
      return {
        domainId: meta.domainId,
        domainName: meta.domainName,
        kp: meta.kp,
        questionCount: meta.count,
        answered,
        correctRate: correctRate < 0 ? null : Math.round(correctRate * 1000) / 10.0,
        mastery: Math.round(mastery * 1000) / 10.0,
        weakness: Math.round(weakness * 1000) / 1000.0
      };
    });

    result.sort((a, b) => b.weakness - a.weakness);
    return result;
  }

  getWeakKpKeys(limit = 8): string[] {
    const mastery = this.getKpMastery();
    const weak: string[] = [];
    const untried: string[] = [];
    for (const m of mastery) {
      const key = `${m.domainId}|${m.kp}`;
      if (m.answered >= 2 && m.mastery < 70) {
        weak.push(key);
      } else if (m.answered === 0) {
        untried.push(key);
      }
      if (weak.length >= limit) break;
    }
    if (weak.length < limit) {
      weak.push(...untried.slice(0, limit - weak.length));
    }
    return weak;
  }
}

export class QuestionService {
  constructor(private readonly db: DatabaseSync) {}

  toDTOPublic(q: QuestionRow): QuestionDTO {
    return {
      id: q.id,
      source: q.source,
      subject: q.subject,
      type: q.question_type ?? "MCQ",
      domainId: q.domain_id,
      domainName: q.domain_name ?? null,
      stem: q.stem,
      optionsJson: q.options_json,
      answer: q.answer,
      analysis: q.analysis,
      examYear: q.exam_year,
      sourceFile: q.source_file,
      imageUrl: q.image_url,
      answered: false,
      lastCorrect: null,
      flagType: q.flag_type,
      flagNote: q.flag_note
    };
  }

  annotateAnsweredStatus(dtos: QuestionDTO[]): void {
    if (dtos.length === 0) return;
    const records = this.db
      .prepare("SELECT question_id, is_correct, created_at FROM answer_records ORDER BY created_at ASC, id ASC")
      .all() as Array<{ question_id: number; is_correct: number; created_at: string }>;
    const latest = new Map<number, boolean>();
    for (const r of records) {
      latest.set(r.question_id, Boolean(r.is_correct));
    }
    for (const dto of dtos) {
      if (latest.has(dto.id)) {
        dto.answered = true;
        dto.lastCorrect = latest.get(dto.id)!;
      } else {
        dto.answered = false;
        dto.lastCorrect = null;
      }
    }
  }

  getQuestions(domainId?: number | null, count?: number | null, source?: string | null): QuestionDTO[] {
    let rows: QuestionRow[];
    const baseSelect = `SELECT q.*, d.name AS domain_name FROM questions q LEFT JOIN domains d ON q.domain_id = d.id`;
    if (domainId != null && count != null) {
      rows = this.db
        .prepare(
          `${baseSelect} WHERE q.domain_id = ? AND q.source NOT IN ('OUTDATED', 'MOCK', 'ARCH_EXCL') AND q.flag_type IS NULL ORDER BY RANDOM() LIMIT ?`
        )
        .all(domainId, count) as unknown as QuestionRow[];
    } else if (domainId != null) {
      rows = this.db
        .prepare(
          `${baseSelect} WHERE q.domain_id = ? AND q.source NOT IN ('OUTDATED', 'MOCK') AND q.flag_type IS NULL ORDER BY q.id ASC`
        )
        .all(domainId) as unknown as QuestionRow[];
    } else if (source != null && source !== "") {
      rows = this.db
        .prepare(`${baseSelect} WHERE q.source = ? ORDER BY q.id ASC`)
        .all(source) as unknown as QuestionRow[];
    } else {
      rows = this.db
        .prepare(`${baseSelect} WHERE q.source NOT IN ('OUTDATED', 'MOCK') AND q.flag_type IS NULL ORDER BY q.id ASC`)
        .all() as unknown as QuestionRow[];
    }
    const dtos = rows.map((r) => this.toDTOPublic(r));
    this.annotateAnsweredStatus(dtos);
    return dtos;
  }

  countByDomain(domainId: number): number {
    const r = this.db
      .prepare(
        `SELECT COUNT(*) AS c FROM questions
         WHERE domain_id = ? AND source NOT IN ('OUTDATED', 'MOCK', 'ARCH_EXCL') AND flag_type IS NULL`
      )
      .get(domainId) as { c: number };
    return r.c;
  }

  getModuleStats(): Array<{ id: number; name: string; count: number }> {
    const rows = this.db
      .prepare(
        `SELECT q.domain_id, d.name AS domain_name
         FROM questions q
         LEFT JOIN domains d ON q.domain_id = d.id
         WHERE q.source NOT IN ('OUTDATED', 'MOCK') AND q.flag_type IS NULL
         ORDER BY q.id ASC`
      )
      .all() as Array<{ domain_id: number | null; domain_name: string | null }>;

    const groups = new Map<string, { id: number; name: string; count: number }>();
    for (const r of rows) {
      const name = r.domain_name ?? "other";
      const id = r.domain_id ?? 0;
      const g = groups.get(name);
      if (!g) {
        groups.set(name, { id, name, count: 1 });
      } else {
        g.count += 1;
      }
    }
    return Array.from(groups.values());
  }

  importMarkdown(dirPath: string, dryRun = false): ImportResultDTO {
    const parsed = parseMarkdownPath(dirPath);
    return importMarkdownQuestionsToDb(this.db, parsed, dryRun);
  }
}

export interface QuizSetRequest {
  mode?: string;
  count?: number;
  domainId?: number | null;
  source?: string | null;
  examYear?: string | null;
  keyword?: string | null;
  questionType?: string | null;
  caseTopic?: string | null;
}

export interface AnswerResponse {
  correct: boolean;
  answer: string | null;
  analysis: string | null;
  answerRecordId: number;
  memory: {
    streak: number;
    state: string;
    nextReviewAt: string | null;
  };
  game: GameDelta;
  meta: {
    knowledgePoint: string;
    variantCount: number;
  } | null;
}

export class QuizService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly questionService: QuestionService,
    private readonly priorityService: PriorityService,
    private readonly gameService: GameService,
    private readonly fiveElementsService: FiveElementsService
  ) {}

  private fetchPool(req: QuizSetRequest): QuestionRow[] {
    const baseSelect = `SELECT q.*, d.name AS domain_name FROM questions q LEFT JOIN domains d ON q.domain_id = d.id`;
    let rows: QuestionRow[];
    if (req.source) {
      rows = this.db.prepare(`${baseSelect} WHERE q.source = ? ORDER BY q.id ASC`).all(req.source) as unknown as QuestionRow[];
    } else if (req.domainId != null) {
      rows = this.db
        .prepare(`${baseSelect} WHERE q.domain_id = ? ORDER BY q.id ASC`)
        .all(req.domainId) as unknown as QuestionRow[];
    } else if (req.examYear) {
      rows = this.db
        .prepare(`${baseSelect} WHERE q.exam_year = ? ORDER BY q.id ASC`)
        .all(req.examYear) as unknown as QuestionRow[];
    } else if (req.keyword) {
      const kw = `%${req.keyword.toLowerCase()}%`;
      rows = this.db
        .prepare(`${baseSelect} WHERE LOWER(q.stem) LIKE ? ORDER BY q.id ASC`)
        .all(kw) as unknown as QuestionRow[];
    } else {
      rows = this.db.prepare(`${baseSelect} ORDER BY q.id ASC`).all() as unknown as QuestionRow[];
    }

    return rows.filter((q) => {
      if (q.source === "OUTDATED" || q.source === "MOCK" || q.source === "ARCH_EXCL") return false;
      if (q.flag_type !== null) return false;
      if (req.questionType && req.questionType !== (q.question_type ?? "MCQ")) return false;
      if (req.caseTopic) {
        const prefix = `【案例题型·${req.caseTopic}】`;
        if (!q.stem.startsWith(prefix)) return false;
      }
      return true;
    });
  }

  private latestAttemptsMap(): Map<number, { is_correct: number; created_at: string; question_id: number }> {
    const rows = this.db
      .prepare("SELECT question_id, is_correct, created_at FROM answer_records ORDER BY created_at ASC, id ASC")
      .all() as Array<{ question_id: number; is_correct: number; created_at: string }>;
    const map = new Map<number, { is_correct: number; created_at: string; question_id: number }>();
    for (const r of rows) {
      map.set(r.question_id, r);
    }
    return map;
  }

  private continueFromLatest(pool: QuestionRow[]): QuestionRow[] {
    if (pool.length === 0) return pool;
    const sorted = [...pool].sort((a, b) => {
      const ya = a.exam_year ?? "";
      const yb = b.exam_year ?? "";
      if (ya !== yb) return ya < yb ? -1 : 1;
      return a.id - b.id;
    });

    const last = this.db
      .prepare("SELECT question_id FROM answer_records ORDER BY created_at DESC, id DESC LIMIT 1")
      .get() as { question_id: number } | undefined;
    if (!last) return sorted;

    const idx = sorted.findIndex((q) => q.id === last.question_id);
    if (idx < 0) return sorted;
    const nextIdx = (idx + 1) % sorted.length;
    return [...sorted.slice(nextIdx), ...sorted.slice(0, nextIdx)];
  }

  private buildReviewSet(pool: QuestionRow[], count: number, now: Date = new Date()): QuestionRow[] {
    const nowStr = formatLocalDateTime(now);
    const dueRows = this.db
      .prepare("SELECT question_id FROM memory_cards WHERE next_review_at IS NULL OR next_review_at < ?")
      .all(nowStr) as Array<{ question_id: number | null }>;
    const dueIds = new Set(dueRows.map((r) => r.question_id).filter((id): id is number => id != null && id > 0));

    const due = pool.filter((q) => dueIds.has(q.id));
    if (due.length >= count) return due.slice(0, count);

    const latest = this.latestAttemptsMap();
    const unanswered = pool.filter((q) => !latest.has(q.id)).slice(0, count - due.length);
    return [...due, ...unanswered];
  }

  private buildSmartSet(
    req: QuizSetRequest,
    pool: QuestionRow[],
    latest: Map<number, { is_correct: number; created_at: string; question_id: number }>,
    count: number,
    now: Date
  ): QuestionRow[] {
    const allKps = this.priorityService.getKpMastery();
    const candidateKps = req.domainId != null ? allKps.filter((k) => k.domainId === req.domainId) : allKps;

    // 无考点标注数据时，回退到领域级推荐
    if (candidateKps.length === 0) {
      if (req.domainId == null) {
        const recDomain = this.priorityService.getRecommendedDomainId(now);
        if (recDomain !== null) {
          const domainPool = this.fetchPool({ ...req, domainId: recDomain });
          if (domainPool.length > 0) {
            return shuffleInPlace([...domainPool]).slice(0, count);
          }
        }
      }
      return shuffleInPlace([...pool]).slice(0, count);
    }

    // 按「薄弱度 × 考频（log2(questionCount + 1)）」加权排序
    const scored = candidateKps
      .map((k) => {
        const freqWeight = Math.log2(Math.max(1, k.questionCount) + 1);
        const isPriority = (k.answered >= 1 && k.mastery < 70) || k.answered === 0;
        const baseWeakness = k.weakness + (isPriority ? 0.15 : 0);
        return {
          key: `${k.domainId}|${k.kp}`,
          score: baseWeakness * freqWeight
        };
      })
      .sort((a, b) => b.score - a.score);

    const topKeySet = new Set(scored.slice(0, 12).map((s) => s.key));
    const qqRows = this.db
      .prepare("SELECT question_id, domain_id, knowledge_point FROM question_quality")
      .all() as Array<{ question_id: number; domain_id: number; knowledge_point: string }>;

    const targetQuestionIds = new Set<number>();
    for (const row of qqRows) {
      if (topKeySet.has(`${row.domain_id}|${row.knowledge_point}`)) {
        targetQuestionIds.add(row.question_id);
      }
    }

    const primaryWrong: QuestionRow[] = [];
    const primaryUnanswered: QuestionRow[] = [];
    const primaryCorrect: QuestionRow[] = [];
    const fallbackPool: QuestionRow[] = [];

    for (const q of pool) {
      if (targetQuestionIds.has(q.id)) {
        const att = latest.get(q.id);
        if (att && !att.is_correct) {
          primaryWrong.push(q);
        } else if (!att) {
          primaryUnanswered.push(q);
        } else {
          primaryCorrect.push(q);
        }
      } else {
        fallbackPool.push(q);
      }
    }

    const ordered = [
      ...shuffleInPlace(primaryWrong),
      ...shuffleInPlace(primaryUnanswered),
      ...shuffleInPlace(primaryCorrect)
    ];

    if (ordered.length >= count) {
      return ordered.slice(0, count);
    }

    // 优先考点题量不足时，用剩余池子补齐
    const remaining = count - ordered.length;
    if (req.domainId == null && fallbackPool.length > remaining) {
      const recDomain = this.priorityService.getRecommendedDomainId(now);
      if (recDomain !== null) {
        const recFallback = shuffleInPlace(fallbackPool.filter((q) => q.domain_id === recDomain));
        const otherFallback = shuffleInPlace(fallbackPool.filter((q) => q.domain_id !== recDomain));
        return [...ordered, ...recFallback, ...otherFallback].slice(0, count);
      }
    }

    return [...ordered, ...shuffleInPlace(fallbackPool)].slice(0, count);
  }

  buildPracticeSet(rawReq: QuizSetRequest, now: Date = new Date()): QuestionRow[] {
    const req: QuizSetRequest = { ...rawReq };
    const mode = req.mode ?? "quick";
    const count = req.count && req.count > 0 ? req.count : 10;

    const pool = this.fetchPool(req);
    const latest = this.latestAttemptsMap();

    switch (mode) {
      case "continue":
      case "sequence":
        return this.continueFromLatest(pool);
      case "review":
      case "daily":
      case "due":
        return this.buildReviewSet(pool, count, now);
      case "special":
      case "exam":
        return pool;
      case "case":
        return shuffleInPlace([...pool]).slice(0, count);
      case "wrong":
      case "intensive": {
        let wrong = pool.filter((q) => latest.has(q.id) && !latest.get(q.id)!.is_correct).slice(0, count);
        if (wrong.length < 5) {
          wrong = shuffleInPlace([...pool]).slice(0, count);
        }
        return wrong;
      }
      case "favorite":
      case "endless": {
        const bmRows = this.db.prepare("SELECT question_id FROM bookmarks").all() as Array<{ question_id: number }>;
        const bmIds = new Set(bmRows.map((b) => b.question_id));
        let fav = pool.filter((q) => bmIds.has(q.id)).slice(0, count);
        if (fav.length < 5) {
          fav = shuffleInPlace([...pool]).slice(0, count);
        }
        return fav;
      }
      case "smart":
      case "weak":
        return this.buildSmartSet(req, pool, latest, count, now);
      case "browse":
      case "practice":
      case "random":
      case "timed":
        return shuffleInPlace([...pool]).slice(0, count);
      default:
        return this.continueFromLatest(pool);
    }
  }

  caseSummary(): Array<{ topic: string | null; count: number }> {
    const rows = this.db
      .prepare(
        `SELECT stem FROM questions
         WHERE question_type = 'CASE' AND source NOT IN ('OUTDATED', 'MOCK', 'ARCH_EXCL') AND flag_type IS NULL`
      )
      .all() as Array<{ stem: string }>;

    const byTopic = new Map<string, number>();
    let untagged = 0;
    for (const r of rows) {
      const m = /^【案例题型·(.+?)】/.exec(r.stem ?? "");
      if (m && m[1]) {
        byTopic.set(m[1], (byTopic.get(m[1]) ?? 0) + 1);
      } else {
        untagged++;
      }
    }

    const sortedTopics = Array.from(byTopic.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([topic, count]) => ({ topic: topic as string | null, count }));

    return [{ topic: null, count: rows.length || untagged }, ...sortedTopics];
  }

  findVariants(questionId: number, count = 3): QuestionRow[] {
    const capped = Math.min(Math.max(count, 1), 10);
    const kpRow = this.db
      .prepare("SELECT knowledge_point FROM question_quality WHERE question_id = ? LIMIT 1")
      .get(questionId) as { knowledge_point: string } | undefined;
    if (!kpRow) return [];

    return this.db
      .prepare(
        `SELECT q.*, d.name AS domain_name
         FROM question_quality qq
         JOIN questions q ON qq.question_id = q.id
         LEFT JOIN domains d ON q.domain_id = d.id
         WHERE qq.knowledge_point = ? AND q.id != ? AND q.flag_type IS NULL
         LIMIT ?`
      )
      .all(kpRow.knowledge_point, questionId, capped) as unknown as QuestionRow[];
  }

  gradeAnswer(questionId: number, userAnswer: string, now: Date = new Date()): AnswerResponse {
    const question = this.db
      .prepare("SELECT q.*, d.name AS domain_name FROM questions q LEFT JOIN domains d ON q.domain_id = d.id WHERE q.id = ?")
      .get(questionId) as unknown as QuestionRow | undefined;
    if (!question) {
      throw new Error(`Question not found: ${questionId}`);
    }

    const normalized = (userAnswer ?? "").trim().toUpperCase();
    const correctAnswer = (question.answer ?? "").trim().toUpperCase();
    const qType = question.question_type ?? "MCQ";
    const correct =
      qType === "CASE" || qType === "ESSAY" ? normalized === "SELF_PASS" : normalized === correctAnswer;

    const nowTs = formatLocalDateTime(now);
    const recRes = this.db
      .prepare(
        "INSERT INTO answer_records (question_id, user_answer, is_correct, created_at) VALUES (?, ?, ?, ?)"
      )
      .run(questionId, normalized, correct ? 1 : 0, nowTs);
    const answerRecordId = Number(recRes.lastInsertRowid);

    let card = this.db
      .prepare("SELECT * FROM memory_cards WHERE question_id = ? LIMIT 1")
      .get(questionId) as
      | {
          id: number;
          correct_count: number;
          wrong_count: number;
          streak: number;
        }
      | undefined;

    let correctCount = card ? card.correct_count : 0;
    let wrongCount = card ? card.wrong_count : 0;
    let streak = card ? card.streak : 0;

    if (correct) {
      correctCount += 1;
      streak = Math.min(streak + 1, 5);
    } else {
      wrongCount += 1;
      streak = 0;
    }
    const cardState = streak >= 4 ? "mastered" : "learning";
    const nextReviewAt = formatLocalDateTime(addDays(now, QUIZ_INTERVALS[streak] ?? 1));

    if (!card) {
      this.db
        .prepare(
          `INSERT INTO memory_cards
            (question_id, question, answer, interval_days, ease_factor, streak, state, next_review_at, wrong_count, correct_count, last_answer_at, created_at, updated_at)
           VALUES (?, NULL, NULL, 1, 2.5, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(questionId, streak, cardState, nextReviewAt, wrongCount, correctCount, nowTs, nowTs, nowTs);
    } else {
      this.db
        .prepare(
          `UPDATE memory_cards
           SET streak = ?, state = ?, next_review_at = ?, wrong_count = ?, correct_count = ?, last_answer_at = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(streak, cardState, nextReviewAt, wrongCount, correctCount, nowTs, nowTs, card.id);
    }

    const gameDelta = this.gameService.onAnswer(correct, now);
    this.fiveElementsService.updateOnAnswer(correct, questionId, now);

    let meta: AnswerResponse["meta"] = null;
    if (!correct) {
      const qq = this.db
        .prepare("SELECT knowledge_point FROM question_quality WHERE question_id = ? LIMIT 1")
        .get(questionId) as { knowledge_point: string } | undefined;
      if (qq) {
        const variants = this.findVariants(questionId, 10);
        meta = {
          knowledgePoint: qq.knowledge_point,
          variantCount: variants.length
        };
      }
    }

    return {
      correct,
      answer: question.answer,
      analysis: question.analysis,
      answerRecordId,
      memory: {
        streak,
        state: cardState,
        nextReviewAt
      },
      game: gameDelta,
      meta
    };
  }

  /* ==================== MCP Facade Methods ==================== */

  createMcpQuiz(params: {
    domain?: string | number | null;
    count?: number;
    mode?: "random" | "weak" | "wrong" | "due";
    questionType?: "MCQ" | "CASE" | "ESSAY";
  }): { sessionId: string; count: number; questions: QuestionView[] } {
    let domainId: number | null = null;
    if (typeof params.domain === "number") {
      domainId = params.domain;
    } else if (typeof params.domain === "string" && params.domain.trim() !== "") {
      const trimmed = params.domain.trim();
      if (/^\d+$/.test(trimmed)) {
        domainId = Number(trimmed);
      } else {
        const d = this.db
          .prepare("SELECT id FROM domains WHERE name = ? OR name LIKE ? LIMIT 1")
          .get(trimmed, `%${trimmed}%`) as { id: number } | undefined;
        if (d) domainId = d.id;
      }
    }

    const count = Math.max(1, Math.min(20, params.count ?? 5));
    const rows = this.buildPracticeSet({
      mode: params.mode ?? "random",
      count,
      domainId,
      questionType: params.questionType ?? "MCQ"
    }).slice(0, count);

    const sessionId = `qs_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    this.db
      .prepare("INSERT INTO mcp_quiz_sessions (id, question_ids_json, created_at) VALUES (?, ?, ?)")
      .run(sessionId, JSON.stringify(rows.map((r) => r.id)), formatLocalDateTime());

    return {
      sessionId,
      count: rows.length,
      questions: rows.map((r) => toQuestionView(r))
    };
  }

  submitMcpAnswer(params: {
    questionId: number;
    answer: string;
    sessionId: string;
  }) {
    const idemKey = `${params.sessionId}:${params.questionId}`;
    const existing = this.db
      .prepare("SELECT response_json FROM mcp_idempotent_submissions WHERE idempotency_key = ?")
      .get(idemKey) as { response_json: string } | undefined;
    if (existing) {
      return { ...JSON.parse(existing.response_json), idempotentReplay: true };
    }

    const questionExists = this.db
      .prepare("SELECT id, kp_node_id, domain_id FROM questions WHERE id = ?")
      .get(params.questionId) as { id: number; kp_node_id: number | null; domain_id: number | null } | undefined;
    if (!questionExists) {
      throw new HttpStatusError(404, `题目 ${params.questionId} 不存在，请先调用 ruankao_buddy_create_quiz 获取有效题目`);
    }

    const graded = this.gradeAnswer(params.questionId, params.answer);
    const historyErrors = this.db
      .prepare(
        "SELECT error_type, COUNT(*) AS cnt FROM error_tags WHERE question_id = ? GROUP BY error_type ORDER BY cnt DESC"
      )
      .all(params.questionId) as Array<{ error_type: ErrorTypeCode; cnt: number }>;

    const payload = {
      ...graded,
      kpNodeId: questionExists.kp_node_id,
      historyErrorTags: historyErrors.map((h) => ({
        errorType: h.error_type,
        label: ERROR_TYPE_LABELS[h.error_type] ?? h.error_type,
        count: h.cnt
      })),
      idempotentReplay: false
    };

    this.db
      .prepare(
        "INSERT OR REPLACE INTO mcp_idempotent_submissions (idempotency_key, response_json, created_at) VALUES (?, ?, ?)"
      )
      .run(idemKey, JSON.stringify(payload), formatLocalDateTime());

    return payload;
  }

  recordMcpErrorTag(params: {
    questionId: number;
    errorType: string;
    note?: string;
    answerRecordId?: number;
  }) {
    const q = this.db
      .prepare("SELECT id, domain_id FROM questions WHERE id = ?")
      .get(params.questionId) as { id: number; domain_id: number | null } | undefined;
    if (!q) {
      throw new HttpStatusError(404, `题目 ${params.questionId} 不存在`);
    }

    const code = normalizeErrorType(params.errorType);
    const prevCount = (
      this.db
        .prepare("SELECT COUNT(*) AS c FROM error_tags WHERE question_id = ? AND error_type = ?")
        .get(params.questionId, code) as { c: number }
    ).c;

    // Idempotent per (answerRecordId) when provided
    if (params.answerRecordId != null) {
      const dup = this.db
        .prepare("SELECT id FROM error_tags WHERE answer_record_id = ? LIMIT 1")
        .get(params.answerRecordId) as { id: number } | undefined;
      if (dup) {
        return {
          tagId: dup.id,
          questionId: params.questionId,
          errorType: code,
          errorTypeLabel: ERROR_TYPE_LABELS[code],
          hitHistory: prevCount > 1,
          totalOccurrences: prevCount
        };
      }
    }

    const res = this.db
      .prepare(
        `INSERT INTO error_tags (answer_record_id, question_id, domain_id, error_type, confidence, ai_explanation, created_at)
         VALUES (?, ?, ?, ?, 1.0, ?, ?)`
      )
      .run(
        params.answerRecordId ?? null,
        params.questionId,
        q.domain_id,
        code,
        params.note ?? null,
        formatLocalDateTime()
      );

    const totalOccurrences = prevCount + 1;
    return {
      tagId: Number(res.lastInsertRowid),
      questionId: params.questionId,
      errorType: code,
      errorTypeLabel: ERROR_TYPE_LABELS[code],
      hitHistory: prevCount > 0,
      totalOccurrences
    };
  }

  getRecentWrongAnswers(limit = 5) {
    const capped = Math.max(1, Math.min(10, limit));
    const rows = this.db
      .prepare(
        `SELECT ar.id AS answer_record_id, ar.question_id, ar.user_answer, ar.is_correct, ar.created_at,
                q.stem, q.options_json, q.answer AS correct_answer, q.analysis, q.kp_node_id, q.subject,
                d.name AS domain_name
         FROM answer_records ar
         JOIN questions q ON ar.question_id = q.id
         LEFT JOIN domains d ON q.domain_id = d.id
         ORDER BY ar.created_at DESC, ar.id DESC`
      )
      .all() as Array<{
      answer_record_id: number;
      question_id: number;
      user_answer: string;
      is_correct: number;
      created_at: string;
      stem: string;
      options_json: string | null;
      correct_answer: string | null;
      analysis: string | null;
      kp_node_id: number | null;
      subject: string;
      domain_name: string | null;
    }>;

    const seenQuestion = new Set<number>();
    const recentWrongs: Array<Record<string, unknown>> = [];

    for (const r of rows) {
      if (seenQuestion.has(r.question_id)) continue;
      seenQuestion.add(r.question_id);
      if (r.is_correct) continue; // Latest attempt on this question was already corrected

      let options: unknown = null;
      if (r.options_json) {
        try {
          options = JSON.parse(r.options_json);
        } catch {
          options = r.options_json;
        }
      }

      const tags = this.db
        .prepare("SELECT error_type, ai_explanation FROM error_tags WHERE question_id = ? ORDER BY id DESC LIMIT 3")
        .all(r.question_id) as Array<{ error_type: ErrorTypeCode; ai_explanation: string | null }>;

      recentWrongs.push({
        answerRecordId: r.answer_record_id,
        questionId: r.question_id,
        subject: r.subject,
        domainName: r.domain_name,
        kpNodeId: r.kp_node_id,
        stem: r.stem,
        options,
        userAnswer: r.user_answer,
        correctAnswer: r.correct_answer,
        analysis: r.analysis,
        answeredAt: r.created_at,
        errorTags: tags.map((t) => ({
          errorType: t.error_type,
          label: ERROR_TYPE_LABELS[normalizeErrorType(t.error_type)],
          note: t.ai_explanation
        }))
      });

      if (recentWrongs.length >= capped) break;
    }

    return recentWrongs;
  }
}
