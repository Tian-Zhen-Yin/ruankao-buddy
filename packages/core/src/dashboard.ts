import type { DatabaseSync } from "node:sqlite";
import { addDays, daysBetween, formatLocalDate, formatLocalDateTime, mondayOfWeek, weekdayName } from "./time.js";

export class DomainService {
  constructor(private readonly db: DatabaseSync) {}

  getAllDomains() {
    return this.db.prepare("SELECT id, name, pct, priority, state FROM domains ORDER BY id ASC").all() as Array<{
      id: number;
      name: string;
      pct: number;
      priority: string;
      state: string;
    }>;
  }

  updateDomain(id: number, dto: { pct?: number; state?: string; priority?: string }) {
    const existing = this.db.prepare("SELECT id, name, pct, priority, state FROM domains WHERE id = ?").get(id) as
      | { id: number; name: string; pct: number; priority: string; state: string }
      | undefined;
    if (!existing) throw new Error(`Domain not found: ${id}`);
    const pct = dto.pct ?? existing.pct;
    const state = dto.state ?? existing.state;
    const priority = dto.priority ?? existing.priority;
    this.db.prepare("UPDATE domains SET pct = ?, state = ?, priority = ? WHERE id = ?").run(pct, state, priority, id);
    return { id, name: existing.name, pct, priority, state };
  }
}

export class BookmarkService {
  constructor(private readonly db: DatabaseSync) {}

  toggle(questionId: number, now: Date = new Date()): { bookmarked: boolean } {
    const existing = this.db.prepare("SELECT id FROM bookmarks WHERE question_id = ?").get(questionId) as
      | { id: number }
      | undefined;
    if (existing) {
      this.db.prepare("DELETE FROM bookmarks WHERE question_id = ?").run(questionId);
      return { bookmarked: false };
    }
    this.db
      .prepare("INSERT INTO bookmarks (question_id, created_at) VALUES (?, ?)")
      .run(questionId, formatLocalDateTime(now));
    return { bookmarked: true };
  }

  getAll() {
    const rows = this.db.prepare("SELECT id, question_id, created_at FROM bookmarks ORDER BY id ASC").all() as Array<{
      id: number;
      question_id: number;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      questionId: r.question_id,
      createdAt: r.created_at
    }));
  }
}

export class PastExamService {
  constructor(private readonly db: DatabaseSync) {}

  getPapers() {
    const papers = this.db
      .prepare("SELECT id, name, subject, exam_date FROM exam_papers ORDER BY COALESCE(exam_date, '') DESC, id DESC")
      .all() as Array<{ id: number; name: string; subject: string; exam_date: string | null }>;

    const out = papers.map((p) => {
      const qs = this.db
        .prepare("SELECT question_type FROM questions WHERE paper_id = ? ORDER BY COALESCE(exam_sort, 0) ASC")
        .all(p.id) as Array<{ question_type: string | null }>;
      let mcqCount = 0;
      let caseCount = 0;
      let essayCount = 0;
      for (const q of qs) {
        if (q.question_type === "CASE") caseCount++;
        else if (q.question_type === "ESSAY") essayCount++;
        else mcqCount++;
      }
      return {
        id: p.id,
        name: p.name,
        subject: p.subject,
        examDate: p.exam_date,
        mcqCount,
        caseCount,
        essayCount
      };
    });
    return { papers: out };
  }

  getPaperQuestions(paperId: number) {
    const paper = this.db
      .prepare("SELECT id, name, subject, exam_date FROM exam_papers WHERE id = ?")
      .get(paperId) as { id: number; name: string; subject: string; exam_date: string | null } | undefined;
    if (!paper) throw new Error(`试卷不存在: id=${paperId}`);

    const rows = this.db
      .prepare(
        `SELECT q.id, q.exam_sort, q.question_type, q.subject, q.stem, q.options_json, k.name AS kp_name
         FROM questions q
         LEFT JOIN kp_nodes k ON q.kp_node_id = k.id
         WHERE q.paper_id = ?
         ORDER BY COALESCE(q.exam_sort, 0) ASC, q.id ASC`
      )
      .all(paperId) as Array<{
      id: number;
      exam_sort: number | null;
      question_type: string | null;
      subject: string;
      stem: string;
      options_json: string | null;
      kp_name: string | null;
    }>;

    const questions = rows.map((q) => {
      const m: Record<string, unknown> = {
        id: q.id,
        examSort: q.exam_sort,
        type: q.question_type,
        subject: q.subject,
        stem: q.stem,
        hasSubQuestions: Boolean(q.options_json && q.options_json.includes("question"))
      };
      if (q.kp_name) m.kpName = q.kp_name;
      return m;
    });

    return {
      paper: {
        id: paper.id,
        name: paper.name,
        subject: paper.subject,
        examDate: paper.exam_date ?? ""
      },
      questions
    };
  }

  getQuestionDetail(id: number) {
    const q = this.db
      .prepare(
        `SELECT q.*, p.name AS paper_name, k.id AS kp_id, k.name AS kp_name
         FROM questions q
         LEFT JOIN exam_papers p ON q.paper_id = p.id
         LEFT JOIN kp_nodes k ON q.kp_node_id = k.id
         WHERE q.id = ?`
      )
      .get(id) as
      | {
          id: number;
          question_type: string | null;
          subject: string;
          stem: string;
          image_url: string | null;
          options_json: string | null;
          answer: string | null;
          analysis: string | null;
          exam_year: string | null;
          exam_sort: number | null;
          paper_name: string | null;
          kp_id: number | null;
          kp_name: string | null;
        }
      | undefined;
    if (!q) throw new Error(`题目不存在: id=${id}`);

    const out: Record<string, unknown> = {
      id: q.id,
      type: q.question_type,
      subject: q.subject,
      stem: q.stem,
      imageUrl: q.image_url,
      optionsJson: q.options_json,
      answer: q.answer,
      analysis: q.analysis,
      examYear: q.exam_year,
      examSort: q.exam_sort
    };
    if (q.paper_name) out.paperName = q.paper_name;
    if (q.kp_id !== null && q.kp_name) {
      out.kp = { id: q.kp_id, name: q.kp_name };
    }
    return out;
  }
}

export class DashboardService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly env: NodeJS.ProcessEnv = process.env
  ) {}

  getConfig() {
    return {
      examDate: (this.env.APP_EXAM_DATE ?? "").trim(),
      weekStartDate: (this.env.APP_WEEK_START_DATE ?? "").trim()
    };
  }

  private getCurrentWeekIdx(now: Date): number {
    const ws = (this.env.APP_WEEK_START_DATE ?? "").trim();
    if (!ws) return 1;
    try {
      const days = daysBetween(ws, formatLocalDate(now));
      const week = Math.trunc(days / 7) + 1;
      return Math.max(1, Math.min(13, week));
    } catch {
      return 1;
    }
  }

  private calcStreak(now: Date): number {
    const rows = this.db.prepare("SELECT DISTINCT study_date FROM study_logs ORDER BY study_date DESC").all() as Array<{
      study_date: string;
    }>;
    let streak = 0;
    for (let i = 0; i < rows.length; i++) {
      const expected = formatLocalDate(addDays(now, -i));
      if (rows[i]!.study_date === expected) {
        streak++;
      } else {
        break;
      }
    }
    return streak;
  }

  getDashboard(now: Date = new Date()) {
    const today = formatLocalDate(now);
    const monday = mondayOfWeek(now);

    const totalHours = (
      this.db.prepare("SELECT COALESCE(SUM(hours), 0) AS s FROM study_logs").get() as { s: number }
    ).s;
    const weeklyHours = (
      this.db
        .prepare("SELECT COALESCE(SUM(hours), 0) AS s FROM study_logs WHERE study_date >= ? AND study_date <= ?")
        .get(monday, today) as { s: number }
    ).s;

    const totalTasks = (this.db.prepare("SELECT COUNT(*) AS c FROM weekly_tasks").get() as { c: number }).c;
    const doneTasks = (this.db.prepare("SELECT COUNT(*) AS c FROM weekly_tasks WHERE done = 1").get() as { c: number }).c;
    const taskRate = totalTasks > 0 ? Math.round((doneTasks * 1000.0) / totalTasks) / 10.0 : 0.0;
    const streak = this.calcStreak(now);

    const weekIdx = this.getCurrentWeekIdx(now);
    const tasks = this.db
      .prepare("SELECT id, text, done, day, week_num FROM weekly_tasks WHERE week_num = ? ORDER BY id ASC")
      .all(weekIdx) as Array<{ id: number; text: string; done: number; day: string | null; week_num: number }>;
    const todayDay = weekdayName(today);
    let relevant = tasks.filter((t) => t.day === null || t.day === todayDay);
    if (relevant.length === 0 && tasks.length > 0) {
      relevant = tasks.slice(0, Math.min(3, tasks.length));
    }
    const todayTasks = relevant.map((t) => ({
      id: t.id,
      text: t.text,
      done: Boolean(t.done),
      weekNum: t.week_num
    }));

    const domains = this.db
      .prepare("SELECT id, name, pct, state, priority FROM domains ORDER BY id ASC")
      .all() as Array<{ id: number; name: string; pct: number; state: string; priority: string }>;

    const recentSimRows = this.db
      .prepare("SELECT * FROM simulations ORDER BY sim_date DESC, id DESC LIMIT 3")
      .all() as Array<{
      id: number;
      sim_date: string;
      knowledge_score: number | null;
      case_score: number | null;
      essay_score: number | null;
      convergence: number;
    }>;

    const recentSimulations = recentSimRows.map((s) => ({
      id: s.id,
      simDate: s.sim_date,
      knowledgeScore: s.knowledge_score,
      caseScore: s.case_score,
      essayScore: s.essay_score,
      convergence: Boolean(s.convergence)
    }));

    const converged =
      recentSimRows.length >= 3 &&
      recentSimRows.every(
        (s) => (s.knowledge_score ?? 0) >= 50 && (s.case_score ?? 0) >= 50 && (s.essay_score ?? 0) >= 50
      );

    return {
      stats: {
        totalHours: Math.round(totalHours * 10.0) / 10.0,
        weeklyHours: Math.round(weeklyHours * 10.0) / 10.0,
        taskCompletionRate: taskRate,
        streak
      },
      todayTasks,
      radarData: domains,
      recentSimulations,
      streak,
      converged
    };
  }

  getTrend(days = 7, now: Date = new Date()) {
    const startDate = addDays(now, -(days - 1));
    const startIso = `${formatLocalDate(startDate)}T00:00:00`;

    const rows = this.db
      .prepare(
        `SELECT SUBSTR(created_at, 1, 10) AS d,
                COUNT(*) AS answered,
                SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct
         FROM answer_records
         WHERE created_at >= ?
         GROUP BY SUBSTR(created_at, 1, 10)`
      )
      .all(startIso) as Array<{ d: string; answered: number; correct: number | null }>;

    const byDate = new Map(rows.map((r) => [r.d, { answered: r.answered, correct: r.correct ?? 0 }]));
    const series: Array<{
      date: string;
      weekday: string;
      answered: number;
      correct: number;
      accuracy: number;
    }> = [];

    let totalAnswered = 0;
    let totalCorrect = 0;

    for (let i = 0; i < days; i++) {
      const dStr = formatLocalDate(addDays(startDate, i));
      const stat = byDate.get(dStr) ?? { answered: 0, correct: 0 };
      totalAnswered += stat.answered;
      totalCorrect += stat.correct;
      series.push({
        date: dStr,
        weekday: weekdayName(dStr),
        answered: stat.answered,
        correct: stat.correct,
        accuracy: stat.answered > 0 ? Math.round((stat.correct * 1000.0) / stat.answered) / 10.0 : 0.0
      });
    }

    return {
      days,
      totalAnswered,
      totalCorrect,
      overallAccuracy: totalAnswered > 0 ? Math.round((totalCorrect * 1000.0) / totalAnswered) / 10.0 : 0.0,
      series
    };
  }
}
