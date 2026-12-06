import type { DatabaseSync } from "node:sqlite";
import { formatLocalDateTime } from "./time.js";

export interface ProgressSummary {
  schemaVersion: number;
  exportedAt: string;
  attempts: number;
  answeredQuestions: number;
  wrong: number;
  bookmarks: number;
  latestAt: string;
  memoryCards?: number;
  errorTags?: number;
  territories?: number;
  diagnoses?: number;
  weeklyTasks?: number;
  simulations?: number;
  projectCards?: number;
  essays?: number;
  caseDrills?: number;
  planWeeks?: number;
  planTasks?: number;
  shieldUsage?: number;
}

/**
 * Schema v3 新增的用户数据表。导出按原始列名（snake_case）整行输出，导入原样写回，
 * 保证 project_card_id / week_id 等引用关系在往返后不变。
 */
const V3_USER_TABLES = [
  ["projectCards", "user_project_cards"],
  ["essays", "user_essays"],
  ["caseDrills", "case_drill_records"],
  ["planProfiles", "study_plan_profiles"],
  ["planWeeks", "study_plan_weeks"],
  ["planTasks", "study_plan_tasks"],
  ["shieldUsage", "shield_usage"]
] as const;

const V3_TABLE_COLUMNS: Record<(typeof V3_USER_TABLES)[number][1], string[]> = {
  user_project_cards: [
    "id",
    "user_id",
    "name",
    "industry",
    "role",
    "track",
    "scale_metrics_json",
    "tech_stack_json",
    "pain_points_json",
    "moat_details_json",
    "card_markdown",
    "is_active",
    "created_at",
    "updated_at"
  ],
  user_essays: [
    "id",
    "user_id",
    "project_card_id",
    "topic",
    "exam_year",
    "abstract",
    "body",
    "abstract_chars",
    "body_chars",
    "last_score",
    "review_summary",
    "cheat_sheet",
    "version",
    "created_at",
    "updated_at"
  ],
  case_drill_records: [
    "id",
    "user_id",
    "drill_mode",
    "question_id",
    "topic_key",
    "question_type",
    "stem_summary",
    "sub_question",
    "score",
    "max_score",
    "error_types_json",
    "missed_points_json",
    "cards_created",
    "options_json",
    "picks_json",
    "recommended_json",
    "created_at"
  ],
  study_plan_profiles: [
    "id",
    "user_id",
    "exam_date",
    "time_mode",
    "foundation",
    "background_notes",
    "created_at",
    "updated_at"
  ],
  study_plan_weeks: [
    "id",
    "user_id",
    "week_key",
    "exam_date",
    "days_to_exam",
    "period_tier",
    "time_mode",
    "foundation",
    "load_factor",
    "rest_weekdays_json",
    "buffer_weekdays_json",
    "dropped_topics_json",
    "downgraded_topics_json",
    "topic_weights_json",
    "focus_topics_json",
    "calibration_json",
    "sprint_mode",
    "replanned_at",
    "created_at",
    "updated_at"
  ],
  study_plan_tasks: [
    "id",
    "user_id",
    "week_id",
    "task_date",
    "tier",
    "subject",
    "topic_key",
    "title",
    "detail",
    "estimated_minutes",
    "done",
    "done_at",
    "carried_from_id",
    "carry_count",
    "template_only",
    "created_at"
  ],
  shield_usage: ["id", "user_id", "target_date", "week_key", "mode", "created_at"]
};

export class ProgressService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly backupFn?: (reason?: string) => string | null
  ) {}

  exportProgress(now: Date = new Date()): Record<string, unknown> {
    const attemptRows = this.db
      .prepare(
        `SELECT ar.question_id, ar.user_answer, ar.is_correct, ar.created_at, q.answer AS correct_answer
         FROM answer_records ar
         LEFT JOIN questions q ON ar.question_id = q.id
         ORDER BY ar.id ASC`
      )
      .all() as Array<{
      question_id: number | null;
      user_answer: string;
      is_correct: number;
      created_at: string | null;
      correct_answer: string | null;
    }>;

    const attempts = attemptRows.map((a) => ({
      questionId: a.question_id !== null ? String(a.question_id) : "",
      answer: a.user_answer,
      correctAnswer: a.correct_answer ?? "",
      correct: Boolean(a.is_correct),
      answeredAt: a.created_at ?? ""
    }));

    const bookmarkRows = this.db
      .prepare("SELECT question_id, created_at FROM bookmarks ORDER BY id ASC")
      .all() as Array<{ question_id: number; created_at: string | null }>;
    const bookmarks = bookmarkRows.map((b) => ({
      questionId: String(b.question_id),
      createdAt: b.created_at ?? ""
    }));

    const cardRows = this.db.prepare("SELECT * FROM memory_cards ORDER BY id ASC").all() as Array<{
      id: number;
      question_id: number | null;
      question: string | null;
      answer: string | null;
      interval_days: number;
      ease_factor: number;
      streak: number;
      state: string;
      next_review_at: string | null;
      wrong_count: number;
      correct_count: number;
      last_answer_at: string | null;
      created_at: string | null;
      updated_at: string | null;
    }>;
    const memoryCards = cardRows.map((c) => ({
      id: c.id,
      questionId: c.question_id,
      question: c.question,
      answer: c.answer,
      intervalDays: c.interval_days,
      easeFactor: c.ease_factor,
      streak: c.streak,
      state: c.state,
      nextReviewAt: c.next_review_at,
      wrongCount: c.wrong_count,
      correctCount: c.correct_count,
      lastAnswerAt: c.last_answer_at,
      createdAt: c.created_at,
      updatedAt: c.updated_at
    }));

    const tagRows = this.db.prepare("SELECT * FROM error_tags ORDER BY id ASC").all() as Array<{
      id: number;
      question_id: number;
      domain_id: number | null;
      error_type: string | null;
      confidence: number | null;
      ai_explanation: string | null;
      created_at: string | null;
    }>;
    const errorTags = tagRows.map((t) => ({
      id: t.id,
      questionId: t.question_id,
      domainId: t.domain_id,
      errorType: t.error_type,
      confidence: t.confidence,
      aiExplanation: t.ai_explanation,
      createdAt: t.created_at
    }));

    const terrRows = this.db.prepare("SELECT * FROM territories ORDER BY id ASC").all() as Array<{
      domain_id: number;
      state: string;
      accuracy: number;
      boss_defeated: number;
      questions_answered: number;
    }>;
    const territories = terrRows.map((t) => ({
      domainId: t.domain_id,
      state: t.state,
      accuracy: t.accuracy,
      bossDefeated: Boolean(t.boss_defeated),
      questionsAnswered: t.questions_answered
    }));

    const diagRows = this.db.prepare("SELECT * FROM diagnoses ORDER BY id ASC").all() as Array<{
      id: number;
      diag_date: string | null;
      subject: string | null;
      domain_id: number | null;
      score: number | null;
      total: number | null;
      weaknesses: string | null;
      notes: string | null;
      trigger_type: string | null;
      report_json: string | null;
      weak_domain_ranking: string | null;
      error_distribution: string | null;
      created_at: string | null;
    }>;
    const diagnoses = diagRows.map((d) => ({
      id: d.id,
      diagDate: d.diag_date,
      subject: d.subject,
      domainId: d.domain_id,
      score: d.score,
      total: d.total,
      weaknesses: d.weaknesses,
      notes: d.notes,
      triggerType: d.trigger_type,
      reportJson: d.report_json,
      weakDomainRanking: d.weak_domain_ranking,
      errorDistribution: d.error_distribution,
      createdAt: d.created_at
    }));

    const taskRows = this.db.prepare("SELECT * FROM weekly_tasks ORDER BY id ASC").all() as Array<{
      id: number;
      week_num: number;
      text: string;
      done: number;
      day: string | null;
      domain_id: number | null;
      focus: string | null;
      source: string;
      estimated_minutes: number | null;
    }>;
    const weeklyTasks = taskRows.map((w) => ({
      id: w.id,
      weekNum: w.week_num,
      text: w.text,
      done: Boolean(w.done),
      day: w.day,
      domainId: w.domain_id,
      focus: w.focus,
      source: w.source,
      estimatedMinutes: w.estimated_minutes
    }));

    const simRows = this.db.prepare("SELECT * FROM simulations ORDER BY id ASC").all() as Array<{
      id: number;
      sim_date: string | null;
      knowledge_score: number | null;
      case_score: number | null;
      essay_score: number | null;
      strategy: string | null;
      insights: string | null;
      convergence: number;
    }>;
    const simulations = simRows.map((s) => ({
      id: s.id,
      simDate: s.sim_date,
      knowledgeScore: s.knowledge_score,
      caseScore: s.case_score,
      essayScore: s.essay_score,
      strategy: s.strategy,
      insights: s.insights,
      convergence: Boolean(s.convergence)
    }));

    const result: Record<string, unknown> = {
      schemaVersion: 2,
      exportedAt: formatLocalDateTime(now),
      attempts,
      bookmarks,
      memoryCards,
      errorTags,
      territories,
      diagnoses,
      weeklyTasks,
      simulations
    };

    for (const [key, table] of V3_USER_TABLES) {
      result[key] = this.db.prepare(`SELECT * FROM ${table} ORDER BY id ASC`).all();
    }

    const profile = this.db.prepare("SELECT * FROM user_profiles WHERE id = 1").get() as
      | {
          metal_precision: number;
          wood_growth: number;
          water_fluency: number;
          fire_enthusiasm: number;
          earth_stability: number;
          balance_score: number;
          crisis_dimension: string | null;
          total_rounds: number;
          total_correct: number;
          current_streak: number;
          last_answer_at: string | null;
        }
      | undefined;
    if (profile) {
      result.userProfile = {
        metalPrecision: profile.metal_precision,
        woodGrowth: profile.wood_growth,
        waterFluency: profile.water_fluency,
        fireEnthusiasm: profile.fire_enthusiasm,
        earthStability: profile.earth_stability,
        balanceScore: profile.balance_score,
        crisisDimension: profile.crisis_dimension,
        totalRounds: profile.total_rounds,
        totalCorrect: profile.total_correct,
        currentStreak: profile.current_streak,
        lastAnswerAt: profile.last_answer_at
      };
    }

    const gs = this.db.prepare("SELECT * FROM game_states ORDER BY id ASC LIMIT 1").get() as
      | {
          exp: number;
          gold: number;
          level: number;
          title: string;
          max_combo: number;
          login_streak: number;
        }
      | undefined;
    if (gs) {
      const achRows = this.db.prepare("SELECT achievement_key FROM achievements ORDER BY id ASC").all() as Array<{
        achievement_key: string;
      }>;
      result.game = {
        exp: gs.exp,
        gold: gs.gold,
        level: gs.level,
        title: gs.title,
        maxCombo: gs.max_combo,
        loginStreak: gs.login_streak,
        achievements: achRows.map((a) => a.achievement_key)
      };
    }

    return result;
  }

  previewImport(payload: Record<string, unknown>): ProgressSummary {
    const atts = Array.isArray(payload.attempts) ? (payload.attempts as Array<Record<string, unknown>>) : [];
    const bm = Array.isArray(payload.bookmarks) ? (payload.bookmarks as Array<Record<string, unknown>>) : [];
    const distinctQ = new Set(atts.map((a) => String(a.questionId ?? "")));
    const wrong = atts.filter((a) => a.correct !== true).length;
    const latestAt =
      atts
        .map((a) => (typeof a.answeredAt === "string" ? a.answeredAt : ""))
        .filter(Boolean)
        .sort()
        .at(-1) ?? "";

    return {
      schemaVersion: typeof payload.schemaVersion === "number" ? payload.schemaVersion : 0,
      exportedAt: typeof payload.exportedAt === "string" ? payload.exportedAt : "",
      attempts: atts.length,
      answeredQuestions: distinctQ.size,
      wrong,
      bookmarks: bm.length,
      latestAt,
      memoryCards: Array.isArray(payload.memoryCards) ? payload.memoryCards.length : 0,
      errorTags: Array.isArray(payload.errorTags) ? payload.errorTags.length : 0,
      territories: Array.isArray(payload.territories) ? payload.territories.length : 0,
      diagnoses: Array.isArray(payload.diagnoses) ? payload.diagnoses.length : 0,
      weeklyTasks: Array.isArray(payload.weeklyTasks) ? payload.weeklyTasks.length : 0,
      simulations: Array.isArray(payload.simulations) ? payload.simulations.length : 0,
      projectCards: Array.isArray(payload.projectCards) ? payload.projectCards.length : 0,
      essays: Array.isArray(payload.essays) ? payload.essays.length : 0,
      caseDrills: Array.isArray(payload.caseDrills) ? payload.caseDrills.length : 0,
      planWeeks: Array.isArray(payload.planWeeks) ? payload.planWeeks.length : 0,
      planTasks: Array.isArray(payload.planTasks) ? payload.planTasks.length : 0,
      shieldUsage: Array.isArray(payload.shieldUsage) ? payload.shieldUsage.length : 0
    };
  }

  applyImport(
    payload: Record<string, unknown>,
    options: { dryRun?: boolean } = {}
  ): { dryRun: boolean; backupPath: string | null; summary: ProgressSummary } {
    const summary = this.previewImport(payload);
    if (options.dryRun) {
      return { dryRun: true, backupPath: null, summary };
    }

    const backupPath = this.backupFn ? this.backupFn("pre-import") : null;
    const nowTs = formatLocalDateTime();

    this.db.exec("BEGIN IMMEDIATE;");
    try {
      this.db.exec("DELETE FROM answer_records;");
      this.db.exec("DELETE FROM bookmarks;");

      const checkQ = this.db.prepare("SELECT id FROM questions WHERE id = ?");
      const insAttempt = this.db.prepare(
        "INSERT INTO answer_records (question_id, user_answer, is_correct, created_at) VALUES (?, ?, ?, ?)"
      );
      const atts = Array.isArray(payload.attempts) ? (payload.attempts as Array<Record<string, unknown>>) : [];
      for (const a of atts) {
        const qid = Number(a.questionId);
        if (!Number.isFinite(qid) || !checkQ.get(qid)) continue;
        insAttempt.run(
          qid,
          String(a.answer ?? ""),
          a.correct === true ? 1 : 0,
          typeof a.answeredAt === "string" && a.answeredAt ? a.answeredAt : nowTs
        );
      }

      const insBm = this.db.prepare("INSERT OR IGNORE INTO bookmarks (question_id, created_at) VALUES (?, ?)");
      const bms = Array.isArray(payload.bookmarks) ? (payload.bookmarks as Array<Record<string, unknown>>) : [];
      for (const b of bms) {
        const qid = Number(b.questionId);
        if (!Number.isFinite(qid)) continue;
        insBm.run(qid, typeof b.createdAt === "string" && b.createdAt ? b.createdAt : nowTs);
      }

      if (Array.isArray(payload.memoryCards)) {
        this.db.exec("DELETE FROM memory_cards;");
        const insCard = this.db.prepare(
          `INSERT INTO memory_cards
            (question_id, question, answer, interval_days, ease_factor, streak, state, next_review_at, wrong_count, correct_count, last_answer_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const c of payload.memoryCards as Array<Record<string, unknown>>) {
          insCard.run(
            c.questionId != null ? Number(c.questionId) : 0,
            (c.question as string | null) ?? null,
            (c.answer as string | null) ?? null,
            Number(c.intervalDays ?? 1),
            Number(c.easeFactor ?? 2.5),
            Number(c.streak ?? 0),
            String(c.state ?? "new"),
            (c.nextReviewAt as string | null) ?? null,
            Number(c.wrongCount ?? 0),
            Number(c.correctCount ?? 0),
            (c.lastAnswerAt as string | null) ?? null,
            typeof c.createdAt === "string" && c.createdAt ? c.createdAt : nowTs,
            typeof c.updatedAt === "string" && c.updatedAt ? c.updatedAt : nowTs
          );
        }
      }

      if (Array.isArray(payload.errorTags)) {
        this.db.exec("DELETE FROM error_tags;");
        const insTag = this.db.prepare(
          `INSERT INTO error_tags (question_id, domain_id, error_type, confidence, ai_explanation, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        );
        for (const t of payload.errorTags as Array<Record<string, unknown>>) {
          insTag.run(
            Number(t.questionId ?? 0),
            t.domainId != null ? Number(t.domainId) : null,
            String(t.errorType ?? "CONCEPT_MISS"),
            t.confidence != null ? Number(t.confidence) : 1.0,
            (t.aiExplanation as string | null) ?? null,
            typeof t.createdAt === "string" && t.createdAt ? t.createdAt : nowTs
          );
        }
      }

      if (Array.isArray(payload.territories)) {
        this.db.exec("DELETE FROM territories;");
        const insTerr = this.db.prepare(
          `INSERT OR REPLACE INTO territories (domain_id, state, accuracy, boss_defeated, questions_answered)
           VALUES (?, ?, ?, ?, ?)`
        );
        for (const t of payload.territories as Array<Record<string, unknown>>) {
          insTerr.run(
            Number(t.domainId),
            String(t.state ?? "fog"),
            Number(t.accuracy ?? 0),
            t.bossDefeated === true ? 1 : 0,
            Number(t.questionsAnswered ?? 0)
          );
        }
      }

      if (Array.isArray(payload.diagnoses)) {
        this.db.exec("DELETE FROM diagnoses;");
        const insDiag = this.db.prepare(
          `INSERT INTO diagnoses
            (diag_date, subject, domain_id, score, total, weaknesses, notes, trigger_type, report_json, weak_domain_ranking, error_distribution, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const d of payload.diagnoses as Array<Record<string, unknown>>) {
          insDiag.run(
            String(d.diagDate ?? nowTs.slice(0, 10)),
            (d.subject as string | null) ?? "综合知识",
            d.domainId != null ? Number(d.domainId) : null,
            Number(d.score ?? 0),
            Number(d.total ?? 0),
            (d.weaknesses as string | null) ?? null,
            (d.notes as string | null) ?? null,
            (d.triggerType as string | null) ?? null,
            (d.reportJson as string | null) ?? null,
            (d.weakDomainRanking as string | null) ?? null,
            (d.errorDistribution as string | null) ?? null,
            typeof d.createdAt === "string" && d.createdAt ? d.createdAt : nowTs
          );
        }
      }

      if (Array.isArray(payload.weeklyTasks)) {
        this.db.exec("DELETE FROM weekly_tasks;");
        const insTask = this.db.prepare(
          `INSERT INTO weekly_tasks (week_num, text, done, day, domain_id, focus, source, estimated_minutes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const w of payload.weeklyTasks as Array<Record<string, unknown>>) {
          insTask.run(
            Number(w.weekNum ?? 1),
            String(w.text ?? ""),
            w.done === true ? 1 : 0,
            (w.day as string | null) ?? null,
            w.domainId != null ? Number(w.domainId) : null,
            (w.focus as string | null) ?? null,
            String(w.source ?? "MANUAL"),
            w.estimatedMinutes != null ? Number(w.estimatedMinutes) : null
          );
        }
      }

      if (Array.isArray(payload.simulations)) {
        this.db.exec("DELETE FROM simulations;");
        const insSim = this.db.prepare(
          `INSERT INTO simulations (sim_date, knowledge_score, case_score, essay_score, strategy, insights, convergence)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        for (const s of payload.simulations as Array<Record<string, unknown>>) {
          insSim.run(
            String(s.simDate ?? nowTs.slice(0, 10)),
            s.knowledgeScore != null ? Number(s.knowledgeScore) : null,
            s.caseScore != null ? Number(s.caseScore) : null,
            s.essayScore != null ? Number(s.essayScore) : null,
            (s.strategy as string | null) ?? "{}",
            (s.insights as string | null) ?? null,
            s.convergence === true ? 1 : 0
          );
        }
      }

      if (payload.userProfile && typeof payload.userProfile === "object") {
        const up = payload.userProfile as Record<string, unknown>;
        this.db
          .prepare(
            `INSERT INTO user_profiles
              (id, metal_precision, wood_growth, water_fluency, fire_enthusiasm, earth_stability, balance_score, crisis_dimension, total_rounds, total_correct, current_streak, last_answer_at, created_at, updated_at)
             VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               metal_precision = excluded.metal_precision,
               wood_growth = excluded.wood_growth,
               water_fluency = excluded.water_fluency,
               fire_enthusiasm = excluded.fire_enthusiasm,
               earth_stability = excluded.earth_stability,
               balance_score = excluded.balance_score,
               crisis_dimension = excluded.crisis_dimension,
               total_rounds = excluded.total_rounds,
               total_correct = excluded.total_correct,
               current_streak = excluded.current_streak,
               last_answer_at = excluded.last_answer_at,
               updated_at = excluded.updated_at`
          )
          .run(
            Number(up.metalPrecision ?? 0.5),
            Number(up.woodGrowth ?? 0.5),
            Number(up.waterFluency ?? 0.5),
            Number(up.fireEnthusiasm ?? 0.5),
            Number(up.earthStability ?? 0.5),
            Number(up.balanceScore ?? 1.0),
            (up.crisisDimension as string | null) ?? null,
            Number(up.totalRounds ?? 0),
            Number(up.totalCorrect ?? 0),
            Number(up.currentStreak ?? 0),
            (up.lastAnswerAt as string | null) ?? null,
            nowTs,
            nowTs
          );
      }

      if (payload.game && typeof payload.game === "object") {
        const g = payload.game as Record<string, unknown>;
        this.db.exec("DELETE FROM game_states;");
        this.db
          .prepare(
            `INSERT INTO game_states (id, exp, gold, level, title, current_combo, max_combo, daily_challenges_used, login_streak)
             VALUES (1, ?, ?, ?, ?, 0, ?, 0, ?)`
          )
          .run(
            Number(g.exp ?? 0),
            Number(g.gold ?? 0),
            Number(g.level ?? 1),
            String(g.title ?? "学徒"),
            Number(g.maxCombo ?? 0),
            Number(g.loginStreak ?? 1)
          );
        if (Array.isArray(g.achievements)) {
          this.db.exec("DELETE FROM achievements;");
          const insAch = this.db.prepare("INSERT OR IGNORE INTO achievements (achievement_key, unlocked_at) VALUES (?, ?)");
          for (const key of g.achievements) {
            if (typeof key === "string") insAch.run(key, nowTs);
          }
        }
      }

      // Schema v3 新表：沿用既有守卫——导出文件里没有该键（旧版备份）时整表保持不动，绝不误删用户数据
      for (const [key, table] of V3_USER_TABLES) {
        if (!Array.isArray(payload[key])) continue;
        const cols = V3_TABLE_COLUMNS[table];
        this.db.exec(`DELETE FROM ${table};`);
        const ins = this.db.prepare(
          `INSERT OR REPLACE INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`
        );
        for (const rawRow of payload[key] as Array<Record<string, unknown>>) {
          if (!rawRow || typeof rawRow !== "object") continue;
          ins.run(...cols.map((c) => (rawRow[c] === undefined ? null : (rawRow[c] as string | number | null))));
        }
      }

      this.db.exec("COMMIT;");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK;");
      } catch {
        // ignore
      }
      throw err;
    }

    return { dryRun: false, backupPath, summary };
  }

  generateStaticDiagnosis(now: Date = new Date()) {
    return {
      schemaVersion: 1,
      generatedAt: formatLocalDateTime(now),
      app: "ruankao-buddy",
      aiInstructions: [
        "先按模块正确率找短板，不要只看单题。",
        "区分概念不会、审题失误、记忆混淆、计算错误。",
        "给出下一周6-8小时可执行学习安排。",
        "结合游戏数据（等级/成就/领地）评估学习投入度。"
      ]
    };
  }
}
