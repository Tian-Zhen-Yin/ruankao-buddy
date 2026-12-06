import type { DatabaseSync } from "node:sqlite";
import type { QuestionDTO, QuestionRow, QuestionService } from "./quiz.js";
import { formatLocalDate, formatLocalDateTime } from "./time.js";

const KNOWLEDGE_Q_COUNT = 75;
const KNOWLEDGE_PASS = 45;
const CASE_Q_COUNT = 5;
const CASE_PASS = 45;
const ESSAY_PASS = 45;

const KNOWLEDGE_QUOTA: Array<[string, number]> = [
  ["架构设计", 20],
  ["软件工程", 11],
  ["设计模式", 7],
  ["计算机系统基础", 6],
  ["数据库技术", 5],
  ["计算机网络", 5],
  ["系统安全", 5],
  ["操作系统", 4],
  ["项目管理", 3],
  ["应用数学", 3],
  ["未来信息综合技术", 3]
];

export class SimulationService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly questionService: QuestionService
  ) {}

  getAllSimulations() {
    const rows = this.db
      .prepare(
        `SELECT * FROM simulations
         WHERE knowledge_score IS NOT NULL AND case_score IS NOT NULL AND essay_score IS NOT NULL
         ORDER BY sim_date DESC, id DESC`
      )
      .all() as Array<{
      id: number;
      sim_date: string;
      knowledge_score: number;
      case_score: number;
      essay_score: number;
      convergence: number;
      insights: string | null;
    }>;
    return rows.map((s) => ({
      id: s.id,
      simDate: s.sim_date,
      knowledgeScore: s.knowledge_score,
      caseScore: s.case_score,
      essayScore: s.essay_score,
      convergence: Boolean(s.convergence),
      insights: s.insights
    }));
  }

  private sampleKnowledgeQuestions(total: number): QuestionRow[] {
    const picked: QuestionRow[] = [];
    const pickedIds = new Set<number>();
    const baseSelect = `SELECT q.*, d.name AS domain_name FROM questions q LEFT JOIN domains d ON q.domain_id = d.id`;

    for (const [domainName, quota] of KNOWLEDGE_QUOTA) {
      const d = this.db.prepare("SELECT id FROM domains WHERE name = ?").get(domainName) as { id: number } | undefined;
      if (!d) continue;
      const qs = this.db
        .prepare(
          `${baseSelect} WHERE q.domain_id = ? AND q.source NOT IN ('OUTDATED', 'MOCK', 'ARCH_EXCL')
           AND q.flag_type IS NULL AND (q.question_type = '' OR q.question_type = 'MCQ')
           ORDER BY RANDOM() LIMIT ?`
        )
        .all(d.id, quota) as unknown as QuestionRow[];
      for (const q of qs) {
        if (!pickedIds.has(q.id)) {
          pickedIds.add(q.id);
          picked.push(q);
        }
      }
    }

    const allMcq = this.db
      .prepare(
        `${baseSelect} WHERE q.source NOT IN ('OUTDATED', 'MOCK', 'ARCH_EXCL')
         AND q.flag_type IS NULL AND (q.question_type = '' OR q.question_type = 'MCQ')
         ORDER BY RANDOM()`
      )
      .all() as unknown as QuestionRow[];
    for (const q of allMcq) {
      if (picked.length >= total) break;
      if (!pickedIds.has(q.id)) {
        pickedIds.add(q.id);
        picked.push(q);
      }
    }
    return picked;
  }

  getBankReadiness() {
    const knowledgeCount = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS c FROM questions
           WHERE source NOT IN ('OUTDATED', 'MOCK', 'ARCH_EXCL')
             AND flag_type IS NULL AND (question_type = '' OR question_type = 'MCQ')`
        )
        .get() as { c: number }
    ).c;
    const caseCount = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS c FROM questions
           WHERE question_type = 'CASE' AND source NOT IN ('OUTDATED', 'MOCK', 'ARCH_EXCL') AND flag_type IS NULL`
        )
        .get() as { c: number }
    ).c;
    const essayCount = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS c FROM questions
           WHERE question_type = 'ESSAY' AND source NOT IN ('OUTDATED', 'MOCK', 'ARCH_EXCL') AND flag_type IS NULL`
        )
        .get() as { c: number }
    ).c;
    return {
      knowledgeCount,
      caseCount,
      essayCount,
      targetKnowledge: KNOWLEDGE_Q_COUNT,
      targetCase: CASE_Q_COUNT,
      targetEssay: 1,
      insufficient: knowledgeCount < KNOWLEDGE_Q_COUNT || caseCount < CASE_Q_COUNT || essayCount < 1
    };
  }

  private buildSection(
    key: string,
    name: string,
    questions: QuestionRow[],
    durationMinutes: number,
    fullScore: number,
    passThreshold: number,
    questionType: string,
    scoringRule: string
  ) {
    const dtos: QuestionDTO[] = questions.map((q) => {
      const dto = this.questionService.toDTOPublic(q);
      if (key === "knowledge") {
        dto.answer = null;
        dto.analysis = null;
      }
      return dto;
    });
    return {
      key,
      name,
      questions: dtos,
      totalQuestions: dtos.length,
      durationMinutes,
      fullScore,
      passThreshold,
      questionType,
      scoringRule
    };
  }

  startSimulation(now: Date = new Date()) {
    const baseSelect = `SELECT q.*, d.name AS domain_name FROM questions q LEFT JOIN domains d ON q.domain_id = d.id`;
    const kQs = this.sampleKnowledgeQuestions(KNOWLEDGE_Q_COUNT);
    const cQs = this.db
      .prepare(
        `${baseSelect} WHERE q.question_type = 'CASE' AND q.source NOT IN ('OUTDATED', 'MOCK', 'ARCH_EXCL') AND q.flag_type IS NULL ORDER BY RANDOM() LIMIT ?`
      )
      .all(CASE_Q_COUNT) as unknown as QuestionRow[];
    const eQs = this.db
      .prepare(
        `${baseSelect} WHERE q.question_type = 'ESSAY' AND q.source NOT IN ('OUTDATED', 'MOCK', 'ARCH_EXCL') AND q.flag_type IS NULL ORDER BY RANDOM() LIMIT 1`
      )
      .all() as unknown as QuestionRow[];

    const kFull = kQs.length > 0 ? kQs.length : KNOWLEDGE_Q_COUNT;
    const kPass = kQs.length > 0 ? Math.ceil(kFull * 0.6) : KNOWLEDGE_PASS;
    const cFull = cQs.length > 0 ? cQs.length * 15 : 75;
    const cPass = cQs.length > 0 ? Math.ceil(cFull * 0.6) : CASE_PASS;
    const eFull = 75;
    const ePass = ESSAY_PASS;

    const strategyMeta = {
      sections: {
        knowledge: { totalQuestions: kQs.length, fullScore: kFull, passThreshold: kPass, expectedQuestions: KNOWLEDGE_Q_COUNT },
        case: { totalQuestions: cQs.length, fullScore: cFull, passThreshold: cPass, expectedQuestions: CASE_Q_COUNT },
        essay: { totalQuestions: eQs.length, fullScore: eFull, passThreshold: ePass, expectedQuestions: 1 }
      }
    };

    const res = this.db
      .prepare("INSERT INTO simulations (sim_date, convergence, strategy) VALUES (?, 0, ?)")
      .run(formatLocalDate(now), JSON.stringify(strategyMeta));

    const kRule =
      kQs.length < KNOWLEDGE_Q_COUNT
        ? `每题1分，实抽 ${kQs.length} 题（满分${kFull}分 · 及格线${kPass}分）`
        : "每题1分，共75分";
    const cRule =
      cQs.length < CASE_Q_COUNT
        ? `每题15分，实抽 ${cQs.length} 题（满分${cFull}分 · 及格线${cPass}分）`
        : "每题15分，对照参考答案自评，共75分";

    const sections = [
      this.buildSection("knowledge", "综合知识", kQs, 120, kFull, kPass, "单选题", kRule)
    ];
    if (cQs.length > 0) {
      sections.push(
        this.buildSection("case", "案例分析", cQs, 90, cFull, cPass, "案例分析主观题", cRule)
      );
    }
    if (eQs.length > 0) {
      sections.push(this.buildSection("essay", "论文", eQs, 120, eFull, ePass, "论述题", "自评打分，满分75分"));
    }

    return {
      simulationId: Number(res.lastInsertRowid),
      insufficientBank: kQs.length < KNOWLEDGE_Q_COUNT || cQs.length < CASE_Q_COUNT,
      sections
    };
  }

  private buildScoreDetail(name: string, score: number, fullScore: number, passThreshold: number, passed: boolean) {
    return {
      name,
      score,
      fullScore,
      passThreshold,
      passed,
      accuracy: fullScore > 0 ? Math.round((score / fullScore) * 1000.0) / 1000.0 : 0
    };
  }

  private generateInsights(
    kScore: number,
    cScore: number,
    eScore: number,
    eTotal: number,
    meta?: {
      kFull?: number;
      kPass?: number;
      cFull?: number;
      cPass?: number;
      eFull?: number;
      ePass?: number;
    }
  ): string {
    const kFull = meta?.kFull ?? 75;
    const kPass = meta?.kPass ?? KNOWLEDGE_PASS;
    const cFull = meta?.cFull ?? 75;
    const cPass = meta?.cPass ?? CASE_PASS;
    const eFull = meta?.eFull ?? 75;
    const ePass = meta?.ePass ?? ESSAY_PASS;

    let text = `综合知识 ${kScore}/${kFull}，案例分析 ${cScore}/${cFull}`;
    if (eTotal > 0) text += `，论文 ${eScore}/${eFull}`;
    text += "。";
    if (kScore >= kPass && cScore >= cPass && (eTotal === 0 || eScore >= ePass)) {
      text += "三科均达标，整体实力扎实！";
    } else {
      const weak: string[] = [];
      if (kScore < kPass) weak.push("综合知识");
      if (cScore < cPass) weak.push("案例分析");
      if (eTotal > 0 && eScore < ePass) weak.push("论文");
      text += `薄弱科目：${weak.join("、")}，需重点突破。`;
    }
    return text;
  }

  private gradeObjective(answers: Array<Record<string, unknown>>): number {
    let correct = 0;
    for (const ans of answers) {
      const qId = Number(ans.questionId);
      const userAns = String(ans.userAnswer ?? "").trim().toUpperCase();
      const q = this.db.prepare("SELECT answer FROM questions WHERE id = ?").get(qId) as { answer: string | null } | undefined;
      if (!q) continue;
      if (userAns && userAns === (q.answer ?? "").trim().toUpperCase()) {
        correct++;
      }
    }
    return correct;
  }

  private saveSimAnswers(answers: Array<Record<string, unknown>>, simId: number, section: string, now: Date): void {
    const subjective = section === "case";
    const ts = formatLocalDateTime(now);
    const ins = this.db.prepare(
      "INSERT INTO answer_records (question_id, simulation_id, user_answer, is_correct, created_at) VALUES (?, ?, ?, ?, ?)"
    );
    for (const ans of answers) {
      const qId = Number(ans.questionId);
      const q = this.db.prepare("SELECT answer FROM questions WHERE id = ?").get(qId) as { answer: string | null } | undefined;
      if (!q) continue;
      let normalized: string;
      let isCorrect: boolean;
      if (subjective) {
        normalized = String(ans.selfGrade ?? "").trim();
        isCorrect = normalized === "SELF_PASS";
      } else {
        normalized = String(ans.userAnswer ?? "").trim().toUpperCase().slice(0, 20);
        isCorrect = normalized === (q.answer ?? "").trim().toUpperCase();
      }
      ins.run(qId, simId, normalized, isCorrect ? 1 : 0, ts);
    }
  }

  submitSimulation(body: Record<string, unknown>, now: Date = new Date()) {
    const knowledgeAnswers = Array.isArray(body.knowledge) ? (body.knowledge as Array<Record<string, unknown>>) : [];
    const caseAnswers = Array.isArray(body.case) ? (body.case as Array<Record<string, unknown>>) : [];
    const essayAnswers = Array.isArray(body.essay) ? (body.essay as Array<Record<string, unknown>>) : [];

    const kScore = this.gradeObjective(knowledgeAnswers);
    const cScore = this.gradeObjective(caseAnswers) * 15;
    let eScore = 0;
    const essayFeedback: Array<Record<string, unknown>> = [];

    for (const ea of essayAnswers) {
      const qId = Number(ea.questionId);
      const selfScore = ea.selfScore != null ? Number(ea.selfScore) : null;
      const q = this.db.prepare("SELECT stem, answer FROM questions WHERE id = ?").get(qId) as
        | { stem: string; answer: string | null }
        | undefined;
      if (q) {
        eScore += selfScore ?? 0;
        essayFeedback.push({
          questionId: qId,
          stem: q.stem,
          userEssay: ea.userAnswer ?? null,
          selfScore,
          scoringCriteria: q.answer
        });
      }
    }
    eScore = Math.min(eScore, 75);

    const kPass = kScore >= KNOWLEDGE_PASS;
    const cPass = cScore >= CASE_PASS;
    const ePass = eScore >= ESSAY_PASS;
    const allPass = kPass && cPass && (essayAnswers.length === 0 || ePass);
    const insights = this.generateInsights(kScore, cScore, eScore, essayAnswers.length);
    const simDate = formatLocalDate(now);

    const res = this.db
      .prepare(
        `INSERT INTO simulations (sim_date, knowledge_score, case_score, essay_score, convergence, strategy, insights)
         VALUES (?, ?, ?, ?, ?, '{}', ?)`
      )
      .run(simDate, kScore, cScore, eScore, allPass ? 1 : 0, insights);
    const simId = Number(res.lastInsertRowid);

    this.saveSimAnswers(knowledgeAnswers, simId, "knowledge", now);
    this.saveSimAnswers(caseAnswers, simId, "case", now);
    this.saveSimAnswers(essayAnswers, simId, "essay", now);

    const out: Record<string, unknown> = {
      simulationId: simId,
      simDate,
      scores: {
        knowledge: this.buildScoreDetail("综合知识", kScore, 75, KNOWLEDGE_PASS, kPass),
        case: this.buildScoreDetail("案例分析", cScore, 75, CASE_PASS, cPass),
        essay: this.buildScoreDetail("论文", eScore, 75, ESSAY_PASS, ePass)
      },
      totalScore: kScore + cScore + eScore,
      passed: allPass
    };
    if (essayFeedback.length > 0) {
      out.essayFeedback = essayFeedback;
    }
    out.insights = insights;
    return out;
  }

  submitSection(simId: number, section: string, answers: Array<Record<string, unknown>> = [], now: Date = new Date()) {
    const sim = this.db.prepare("SELECT * FROM simulations WHERE id = ?").get(simId) as
      | {
          id: number;
          sim_date: string;
          knowledge_score: number | null;
          case_score: number | null;
          essay_score: number | null;
          strategy: string | null;
        }
      | undefined;
    if (!sim) throw new Error(`模拟考不存在: id=${simId}`);

    if (section !== "knowledge" && section !== "case" && section !== "essay") {
      throw new Error(`未知科目: ${section}`);
    }
    if (
      (section === "knowledge" && sim.knowledge_score !== null) ||
      (section === "case" && sim.case_score !== null) ||
      (section === "essay" && sim.essay_score !== null)
    ) {
      throw new Error("该科目已交卷,不能重复提交");
    }

    type SectionMetaEntry = {
      totalQuestions?: number;
      fullScore?: number;
      passThreshold?: number;
      expectedQuestions?: number;
    };
    let storedSections: Partial<Record<"knowledge" | "case" | "essay", SectionMetaEntry>> = {};
    try {
      const parsed = JSON.parse(sim.strategy || "{}") as {
        sections?: Partial<Record<"knowledge" | "case" | "essay", SectionMetaEntry>>;
      };
      if (parsed && parsed.sections) storedSections = parsed.sections;
    } catch {
      // ignore invalid legacy JSON
    }

    let score = 0;
    let answeredCount = 0;
    const feedback: Array<Record<string, unknown>> = [];

    if (section === "knowledge") {
      score = this.gradeObjective(answers);
      for (const ans of answers) {
        const qId = Number(ans.questionId);
        const userAns = String(ans.userAnswer ?? "").trim().toUpperCase();
        if (userAns) answeredCount++;
        const q = this.db
          .prepare("SELECT stem, options_json, exam_year, answer, analysis FROM questions WHERE id = ?")
          .get(qId) as
          | {
              stem: string;
              options_json: string | null;
              exam_year: string | null;
              answer: string | null;
              analysis: string | null;
            }
          | undefined;
        if (!q) continue;
        const correctAns = (q.answer ?? "").trim().toUpperCase();
        feedback.push({
          questionId: qId,
          stem: q.stem,
          optionsJson: q.options_json,
          examYear: q.exam_year,
          userAnswer: userAns,
          correctAnswer: correctAns,
          correct: Boolean(userAns) && userAns === correctAns,
          analysis: q.analysis
        });
      }
      this.db.prepare("UPDATE simulations SET knowledge_score = ? WHERE id = ?").run(score, simId);
      sim.knowledge_score = score;
    } else if (section === "case") {
      let sum = 0;
      for (const ca of answers) {
        const qId = Number(ca.questionId);
        const grade = String(ca.selfGrade ?? "").trim();
        if (grade) answeredCount++;
        const qScore = grade === "SELF_PASS" ? 15 : grade === "SELF_PARTIAL" ? 9 : grade === "SELF_FAIL" ? 3 : 0;
        sum += qScore;
        const q = this.db
          .prepare("SELECT stem, options_json, answer, analysis FROM questions WHERE id = ?")
          .get(qId) as
          | { stem: string; options_json: string | null; answer: string | null; analysis: string | null }
          | undefined;
        if (!q) continue;
        feedback.push({
          questionId: qId,
          stem: q.stem,
          subQuestions: q.options_json,
          userAnswer: ca.userAnswer ?? null,
          referenceAnswer: q.answer,
          analysis: q.analysis,
          selfGrade: grade,
          score: qScore
        });
      }
      const cCap = storedSections.case?.fullScore ?? Math.max(answers.length * 15, 15);
      score = Math.min(sum, cCap);
      this.db.prepare("UPDATE simulations SET case_score = ? WHERE id = ?").run(score, simId);
      sim.case_score = score;
    } else {
      let sum = 0;
      for (const ea of answers) {
        const qId = Number(ea.questionId);
        const selfScore = ea.selfScore != null ? Number(ea.selfScore) : 0;
        if (String(ea.userAnswer ?? "").trim() || selfScore > 0) answeredCount++;
        sum += selfScore;
        const q = this.db.prepare("SELECT stem, answer FROM questions WHERE id = ?").get(qId) as
          | { stem: string; answer: string | null }
          | undefined;
        if (!q) continue;
        feedback.push({
          questionId: qId,
          stem: q.stem,
          userEssay: ea.userAnswer ?? null,
          selfScore,
          scoringCriteria: q.answer
        });
      }
      score = Math.min(sum, 75);
      this.db.prepare("UPDATE simulations SET essay_score = ? WHERE id = ?").run(score, simId);
      sim.essay_score = score;
    }

    this.saveSimAnswers(answers, simId, section, now);

    const resolveMeta = (key: "knowledge" | "case" | "essay", fallbackCount: number) => {
      const stored = storedSections[key];
      if (key === "knowledge") {
        const totalQ = stored?.totalQuestions ?? (fallbackCount > 0 ? fallbackCount : KNOWLEDGE_Q_COUNT);
        const fullScore = stored?.fullScore ?? totalQ;
        const threshold = stored?.passThreshold ?? Math.ceil(fullScore * 0.6);
        return { name: "综合知识", totalQ, expectedQ: KNOWLEDGE_Q_COUNT, fullScore, threshold };
      }
      if (key === "case") {
        const totalQ = stored?.totalQuestions ?? (fallbackCount > 0 ? fallbackCount : CASE_Q_COUNT);
        const fullScore = stored?.fullScore ?? totalQ * 15;
        const threshold = stored?.passThreshold ?? Math.ceil(fullScore * 0.6);
        return { name: "案例分析", totalQ, expectedQ: CASE_Q_COUNT, fullScore, threshold };
      }
      return { name: "论文", totalQ: stored?.totalQuestions ?? 1, expectedQ: 1, fullScore: 75, threshold: ESSAY_PASS };
    };

    const secMeta = resolveMeta(section, answers.length);

    const result: Record<string, unknown> = {
      simulationId: simId,
      section,
      feedback,
      scoreDetail: {
        ...this.buildScoreDetail(secMeta.name, score, secMeta.fullScore, secMeta.threshold, score >= secMeta.threshold),
        answeredCount,
        totalQuestions: secMeta.totalQ,
        expectedQuestions: secMeta.expectedQ
      },
      completed: false
    };

    if (sim.knowledge_score !== null && sim.case_score !== null && sim.essay_score !== null) {
      const kMeta = resolveMeta("knowledge", 0);
      const cMeta = resolveMeta("case", 0);
      const eMeta = resolveMeta("essay", 1);
      const kPass = sim.knowledge_score >= kMeta.threshold;
      const cPass = sim.case_score >= cMeta.threshold;
      const ePass = sim.essay_score >= eMeta.threshold;
      const allPass = kPass && cPass && ePass;
      const insights = this.generateInsights(sim.knowledge_score, sim.case_score, sim.essay_score, 1, {
        kFull: kMeta.fullScore,
        kPass: kMeta.threshold,
        cFull: cMeta.fullScore,
        cPass: cMeta.threshold,
        eFull: eMeta.fullScore,
        ePass: eMeta.threshold
      });
      this.db
        .prepare("UPDATE simulations SET convergence = ?, insights = ? WHERE id = ?")
        .run(allPass ? 1 : 0, insights, simId);

      result.completed = true;
      result.simDate = sim.sim_date;
      result.scores = {
        knowledge: this.buildScoreDetail("综合知识", sim.knowledge_score, kMeta.fullScore, kMeta.threshold, kPass),
        case: this.buildScoreDetail("案例分析", sim.case_score, cMeta.fullScore, cMeta.threshold, cPass),
        essay: this.buildScoreDetail("论文", sim.essay_score, eMeta.fullScore, eMeta.threshold, ePass)
      };
      result.totalScore = sim.knowledge_score + sim.case_score + sim.essay_score;
      result.totalFullScore = kMeta.fullScore + cMeta.fullScore + eMeta.fullScore;
      result.passed = allPass;
      result.insights = insights;
    }

    return result;
  }
}
