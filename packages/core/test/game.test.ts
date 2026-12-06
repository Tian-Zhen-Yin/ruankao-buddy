import { describe, expect, it } from "vitest";
import { createRuankaoBuddyDb } from "@ruankao-buddy/db";
import { createRuankaoBuddyCore, type LoginSettlement } from "../src/index.ts";

/** 2026-12-03 是周四；所在周键 2026-11-30（周一） */
const NOW = new Date(2026, 11, 3, 10, 0, 0);

function makeCore() {
  const db = createRuankaoBuddyDb({ dbPath: ":memory:" });
  const core = createRuankaoBuddyCore(db);
  return { db, core };
}

function fakeSettlement(missedStudyDays: number, allowShield = true): LoginSettlement {
  return {
    missedStudyDays,
    missedDate: missedStudyDays > 0 ? "2026-12-02" : null,
    tryAutoShield: () => allowShield
  };
}

describe("game · 连胜结算状态机", () => {
  it("全新库：连胜为 1，且同日重复调用幂等", () => {
    const { db, core } = makeCore();
    try {
      const s1 = core.game.getOrCreate(NOW);
      expect(s1.login_streak).toBe(1);
      const s2 = core.game.getOrCreate(NOW);
      expect(s2.login_streak).toBe(1); // 同日不重复加
    } finally {
      db.close();
    }
  });

  it("漏 0 天（休息日/缓冲日）→ 连胜延续 +1", () => {
    const { db, core } = makeCore();
    try {
      core.game.getOrCreate(NOW);
      db.sqlite.prepare("UPDATE game_states SET last_login_date = '2026-12-01T10:00:00.000000', login_streak = 5 WHERE id = 1").run();
      const s = core.game.getOrCreate(NOW, fakeSettlement(0));
      expect(s.login_streak).toBe(6);
    } finally {
      db.close();
    }
  });

  it("漏 1 天有盾 → 自动用盾保连胜 +1", () => {
    const { db, core } = makeCore();
    try {
      core.game.getOrCreate(NOW);
      db.sqlite.prepare("UPDATE game_states SET last_login_date = '2026-12-01T10:00:00.000000', login_streak = 5 WHERE id = 1").run();
      let shieldCalls = 0;
      const settlement = fakeSettlement(1, true);
      const orig = settlement.tryAutoShield;
      settlement.tryAutoShield = (d) => {
        shieldCalls += 1;
        return orig(d);
      };
      const s = core.game.getOrCreate(NOW, settlement);
      expect(s.login_streak).toBe(6);
      expect(shieldCalls).toBe(1);
    } finally {
      db.close();
    }
  });

  it("漏 1 天无盾 → 连胜重置为 1", () => {
    const { db, core } = makeCore();
    try {
      core.game.getOrCreate(NOW);
      db.sqlite.prepare("UPDATE game_states SET last_login_date = '2026-12-01T10:00:00.000000', login_streak = 5 WHERE id = 1").run();
      const s = core.game.getOrCreate(NOW, fakeSettlement(1, false));
      expect(s.login_streak).toBe(1);
    } finally {
      db.close();
    }
  });

  it("漏 ≥2 天 → 不烧护盾，连胜重置为 1", () => {
    const { db, core } = makeCore();
    try {
      core.game.getOrCreate(NOW);
      db.sqlite.prepare("UPDATE game_states SET last_login_date = '2026-11-28T10:00:00.000000', login_streak = 7 WHERE id = 1").run();
      let shieldCalls = 0;
      const settlement: LoginSettlement = {
        missedStudyDays: 3,
        missedDate: "2026-11-29",
        tryAutoShield: () => {
          shieldCalls += 1;
          return true;
        }
      };
      const s = core.game.getOrCreate(NOW, settlement);
      expect(s.login_streak).toBe(1);
      expect(shieldCalls).toBe(0);
    } finally {
      db.close();
    }
  });

  it("未注入结算提供方时保持旧日历口径（隔日直接重置）", () => {
    const { db } = makeCore();
    try {
      const core2 = createRuankaoBuddyCore(db);
      core2.game.setSettlementProvider(null);
      core2.game.getOrCreate(NOW);
      db.sqlite.prepare("UPDATE game_states SET last_login_date = '2026-12-01T10:00:00.000000', login_streak = 5 WHERE id = 1").run();
      const s = core2.game.getOrCreate(NOW);
      expect(s.login_streak).toBe(1);
    } finally {
      db.close();
    }
  });
});
