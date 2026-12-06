import { describe, expect, it } from "vitest";
import { createRuankaoBuddyDb } from "@ruankao-buddy/db";
import { createRuankaoBuddyCore } from "../src/index.ts";

function makeCoreWithQuestions() {
  const db = createRuankaoBuddyDb({ dbPath: ":memory:" });
  const core = createRuankaoBuddyCore(db);

  db.sqlite.exec("DELETE FROM question_quality; DELETE FROM answer_records; DELETE FROM memory_cards; DELETE FROM questions;");

  const insertQ = db.sqlite.prepare(
    `INSERT INTO questions (id, domain_id, stem, options_json, answer, analysis, source, question_type, exam_year)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'MCQ', ?)`
  );

  // Domain 1: 10 题（前 6 题标记为薄弱考点 KP_WEAK，后 4 题为已掌握考点 KP_STRONG）
  for (let i = 1; i <= 10; i++) {
    insertQ.run(i, 1, `D1 题 ${i}`, '["A","B","C","D"]', "A", "解析", "PAST_EXAM", "2024-11");
  }
  // Domain 2: 10 题（全部标记为已掌握考点 KP_D2_OK）
  for (let i = 11; i <= 20; i++) {
    insertQ.run(i, 2, `D2 题 ${i}`, '["A","B","C","D"]', "B", "解析", "PAST_EXAM", "2025-05");
  }
  // 架构补充题源 CHEKO_SUPP: 4 题
  for (let i = 21; i <= 24; i++) {
    insertQ.run(i, 2, `系分补充题 ${i}`, '["A","B","C","D"]', "C", "解析", "CHEKO_SUPP", "2024-05");
  }

  return { db, core };
}

describe("quiz · 刷题模式精简与智能推荐考点级选题", () => {
  it("智能推荐优先选择薄弱考点题目，且 getWeakKpKeys 正确按 0-100 阈值识别", () => {
    const { db, core } = makeCoreWithQuestions();
    try {
      const insertQQ = db.sqlite.prepare(
        "INSERT INTO question_quality (question_id, domain_id, knowledge_point) VALUES (?, ?, ?)"
      );
      for (let i = 1; i <= 6; i++) insertQQ.run(i, 1, "Cache一致性");
      for (let i = 7; i <= 10; i++) insertQQ.run(i, 1, "流水线");
      for (let i = 11; i <= 20; i++) insertQQ.run(i, 2, "质量属性");

      const insertAns = db.sqlite.prepare(
        "INSERT INTO answer_records (question_id, user_answer, is_correct, created_at) VALUES (?, ?, ?, ?)"
      );
      // Cache一致性：答对 1 题、答错 3 题 → mastery = 25% (< 70%)
      insertAns.run(1, "A", 1, "2026-12-01T10:00:00");
      insertAns.run(2, "B", 0, "2026-12-01T10:01:00");
      insertAns.run(3, "B", 0, "2026-12-01T10:02:00");
      insertAns.run(4, "B", 0, "2026-12-01T10:03:00");

      // 流水线与质量属性：全部答对 → mastery = 100%
      for (let i = 7; i <= 10; i++) insertAns.run(i, "A", 1, "2026-12-01T10:10:00");
      for (let i = 11; i <= 20; i++) insertAns.run(i, "B", 1, "2026-12-01T10:20:00");

      // getWeakKpKeys 应识别出 1|Cache一致性（修复 0.7 -> 70 阈值后）
      const weakKeys = core.priority.getWeakKpKeys(5);
      expect(weakKeys).toContain("1|Cache一致性");

      // 连续 3 组抽 6 题，薄弱考点题（1..6）应占绝对主导，且错题/未做题排在最前
      for (let run = 0; run < 3; run++) {
        const set = core.quiz.buildPracticeSet({ mode: "smart", count: 6 });
        expect(set.length).toBe(6);
        const weakCount = set.filter((q) => q.id >= 1 && q.id <= 6).length;
        expect(weakCount).toBeGreaterThanOrEqual(5);
      }
    } finally {
      db.close();
    }
  });

  it("无考点标注数据时，智能推荐安全回退到领域级推荐", () => {
    const { db, core } = makeCoreWithQuestions();
    try {
      const set = core.quiz.buildPracticeSet({ mode: "smart", count: 5 });
      expect(set.length).toBe(5);
    } finally {
      db.close();
    }
  });

  it("全部领域 + random 跨领域出题；CHEKO_SUPP 仅返回架构补充题源", () => {
    const { db, core } = makeCoreWithQuestions();
    try {
      const allRandom = core.quiz.buildPracticeSet({ mode: "random", count: 24 });
      const domainsSeen = new Set(allRandom.map((q) => q.domain_id));
      expect(domainsSeen.size).toBe(2);

      const suppSet = core.quiz.buildPracticeSet({ mode: "random", source: "CHEKO_SUPP", count: 10 });
      expect(suppSet.length).toBe(4);
      expect(suppSet.every((q) => q.source === "CHEKO_SUPP")).toBe(true);
    } finally {
      db.close();
    }
  });

  it("旧 mode 别名（practice / timed / endless / daily / intensive / sequence）保持兼容", () => {
    const { db, core } = makeCoreWithQuestions();
    try {
      for (const mode of ["practice", "timed", "endless", "daily", "intensive", "sequence"]) {
        const set = core.quiz.buildPracticeSet({ mode, count: 5 });
        expect(set.length).toBeGreaterThan(0);
      }
    } finally {
      db.close();
    }
  });
});
