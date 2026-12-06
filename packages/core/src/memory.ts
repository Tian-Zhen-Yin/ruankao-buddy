import type { DatabaseSync } from "node:sqlite";
import { addDays, formatLocalDateTime } from "./time.js";

export interface Sm2State {
  intervalDays: number;
  easeFactor: number;
  streak: number;
  state: string;
  correctCount: number;
  wrongCount: number;
}

/**
 * Pure SM-2 math matching legacy MemoryService#reviewCard byte-for-byte.
 */
export function computeSm2Review(prev: Sm2State, quality: number): Sm2State {
  let ef = prev.easeFactor;
  let interval = prev.intervalDays;
  let streak = prev.streak;
  let correctCount = prev.correctCount;
  let wrongCount = prev.wrongCount;
  let state = prev.state;

  if (quality >= 2) {
    correctCount += 1;
    streak += 1;
    if (streak === 1) interval = 1;
    else if (streak === 2) interval = 3;
    else interval = Math.round(interval * ef);
    ef = ef + (0.1 - (3 - quality) * (0.08 + (3 - quality) * 0.02));
    if (ef < 1.3) ef = 1.3;
    // Normalize IEEE floating drift to 15 sig figs like Java double where appropriate
    ef = Number(ef.toPrecision(15));
    state = streak >= 5 ? "mastered" : "learning";
  } else {
    wrongCount += 1;
    streak = 0;
    interval = 1;
    ef = Math.max(1.3, Number((ef - 0.2).toPrecision(15)));
    state = "learning";
  }

  return {
    intervalDays: interval,
    easeFactor: ef,
    streak,
    state,
    correctCount,
    wrongCount
  };
}

export interface MemoryCardRow {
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
  created_at: string;
  updated_at: string;
}

export interface MemoryCardView {
  id: number;
  questionId: number | null;
  question: string | null;
  answer: string | null;
  intervalDays: number;
  easeFactor: number;
  streak: number;
  state: string;
  nextReviewAt: string | null;
  wrongCount: number;
  correctCount: number;
  lastAnswerAt: string | null;
  createdAt: string;
  updatedAt: string;
  questionStem?: string;
  questionOptions?: string | null;
  questionAnswer?: string | null;
  questionAnalysis?: string | null;
  domainName?: string;
}

export class MemoryService {
  constructor(private readonly db: DatabaseSync) {}

  private toEntityView(row: MemoryCardRow): MemoryCardView {
    return {
      id: row.id,
      questionId: row.question_id,
      question: row.question,
      answer: row.answer,
      intervalDays: row.interval_days,
      easeFactor: row.ease_factor,
      streak: row.streak,
      state: row.state,
      nextReviewAt: row.next_review_at,
      wrongCount: row.wrong_count,
      correctCount: row.correct_count,
      lastAnswerAt: row.last_answer_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  private enrichCard(row: MemoryCardRow): MemoryCardView {
    const view = this.toEntityView(row);
    if (row.question_id && row.question_id > 0) {
      const q = this.db
        .prepare(
          `SELECT q.stem, q.options_json, q.answer, q.analysis, d.name AS domain_name
           FROM questions q LEFT JOIN domains d ON q.domain_id = d.id WHERE q.id = ?`
        )
        .get(row.question_id) as
        | {
            stem: string;
            options_json: string | null;
            answer: string | null;
            analysis: string | null;
            domain_name: string | null;
          }
        | undefined;
      if (q) {
        view.questionStem = q.stem;
        view.questionOptions = q.options_json;
        view.questionAnswer = q.answer;
        view.questionAnalysis = q.analysis;
        if (q.domain_name) {
          view.domainName = q.domain_name;
        }
      }
    }
    return view;
  }

  getAllCards(): MemoryCardView[] {
    const rows = this.db.prepare("SELECT * FROM memory_cards ORDER BY id ASC").all() as unknown as MemoryCardRow[];
    return rows.map((r) => this.enrichCard(r));
  }

  getDueCards(count = 20, now: Date = new Date()): MemoryCardView[] {
    const nowStr = formatLocalDateTime(now);
    const all = this.db.prepare("SELECT * FROM memory_cards ORDER BY id ASC").all() as unknown as MemoryCardRow[];
    let due = all.filter((c) => c.next_review_at === null || c.next_review_at < nowStr).slice(0, count);
    if (due.length === 0) {
      due = all.slice(0, count);
    }
    return due.map((r) => this.enrichCard(r));
  }

  createCard(question: string, answer: string, questionId = 0, now: Date = new Date()): MemoryCardView {
    const ts = formatLocalDateTime(now);
    const res = this.db
      .prepare(
        `INSERT INTO memory_cards
          (question_id, question, answer, interval_days, ease_factor, streak, state, next_review_at, wrong_count, correct_count, last_answer_at, created_at, updated_at)
         VALUES (?, ?, ?, 1, 2.5, 0, 'new', ?, 0, 0, NULL, ?, ?)`
      )
      .run(questionId, question, answer, ts, ts, ts);
    const row = this.db
      .prepare("SELECT * FROM memory_cards WHERE id = ?")
      .get(Number(res.lastInsertRowid)) as unknown as MemoryCardRow;
    return this.toEntityView(row);
  }

  reviewCard(id: number, quality: number, now: Date = new Date()): MemoryCardView {
    const row = this.db.prepare("SELECT * FROM memory_cards WHERE id = ?").get(id) as unknown as MemoryCardRow | undefined;
    if (!row) {
      throw new Error(`Card not found: ${id}`);
    }
    const next = computeSm2Review(
      {
        intervalDays: row.interval_days,
        easeFactor: row.ease_factor,
        streak: row.streak,
        state: row.state,
        correctCount: row.correct_count,
        wrongCount: row.wrong_count
      },
      quality
    );
    const nowTs = formatLocalDateTime(now);
    const nextReviewTs = formatLocalDateTime(addDays(now, next.intervalDays));
    this.db
      .prepare(
        `UPDATE memory_cards
         SET streak = ?, interval_days = ?, ease_factor = ?, state = ?,
             correct_count = ?, wrong_count = ?, next_review_at = ?, last_answer_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        next.streak,
        next.intervalDays,
        next.easeFactor,
        next.state,
        next.correctCount,
        next.wrongCount,
        nextReviewTs,
        nowTs,
        nowTs,
        id
      );
    const updated = this.db.prepare("SELECT * FROM memory_cards WHERE id = ?").get(id) as unknown as MemoryCardRow;
    return this.toEntityView(updated);
  }

  deleteCard(id: number): void {
    this.db.prepare("DELETE FROM memory_cards WHERE id = ?").run(id);
  }

  getStats(now: Date = new Date()): {
    total: number;
    new: number;
    learning: number;
    mastered: number;
    due: number;
  } {
    const nowStr = formatLocalDateTime(now);
    const all = this.db.prepare("SELECT * FROM memory_cards").all() as unknown as MemoryCardRow[];
    return {
      new: all.filter((c) => c.state === "new").length,
      total: all.length,
      due: all.filter((c) => c.next_review_at !== null && c.next_review_at < nowStr).length,
      learning: all.filter((c) => c.state === "learning").length,
      mastered: all.filter((c) => c.state === "mastered").length
    };
  }
}
