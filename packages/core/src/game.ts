import type { DatabaseSync } from "node:sqlite";
import { addDays, daysBetween, formatLocalDate, formatLocalDateTime, startOfTodayLocalIso } from "./time.js";

export const GAME_LEVELS = [0, 100, 500, 1000, 2500, 5000, 10000] as const;
export const GAME_TITLES = [
  "学徒",
  "初级架构师",
  "中级架构师",
  "高级架构师",
  "资深架构师",
  "架构专家",
  "架构宗师"
] as const;

export interface GameDelta {
  exp: number;
  combo: number;
  levelUp: boolean;
  newTitle: string | null;
  achievementUnlocked: string | null;
}

/**
 * 连胜结算输入（由弹性学习计划提供）：用「有效漏学日」（剔除休息日/缓冲日/护盾日）
 * 替代日历天数，漏 1 天自动护盾保连胜，漏 ≥2 天不烧盾直接重置。
 */
export interface LoginSettlement {
  /** 错过的学习日数（rest/buffer/已护盾日不计） */
  missedStudyDays: number;
  /** 最近一个漏学的学习日（用于按其所在周结算护盾）；无漏学为 null */
  missedDate: string | null;
  /** 尝试为该漏学日消耗一张护盾；返回是否成功（本周配额内且未重复） */
  tryAutoShield: (missedDate: string) => boolean;
}

export function calcLevel(exp: number): number {
  for (let i = GAME_LEVELS.length - 1; i >= 0; i--) {
    if (exp >= GAME_LEVELS[i]!) return i + 1;
  }
  return 1;
}

export function calculateGold(correct: number, total: number): number {
  if (total <= 0) return 0;
  const pct = correct / total;
  if (pct >= 1.0) return 50;
  if (pct >= 0.9) return 30;
  if (pct >= 0.7) return 20;
  if (pct >= 0.5) return 10;
  return 0;
}

export function round3(v: number): number {
  return Math.round(v * 1000.0) / 1000.0;
}

function clamp01(v: number): number {
  return Math.max(0.0, Math.min(1.0, v));
}

export function calculateBalanceScore(
  metal: number,
  wood: number,
  water: number,
  fire: number,
  earth: number
): number {
  const dims = [metal, wood, water, fire, earth];
  const sum = dims.reduce((a, b) => a + b, 0);
  if (sum <= 0) return 0.0;
  let entropy = 0;
  for (const d of dims) {
    if (d > 0) {
      const p = d / sum;
      entropy -= p * Math.log(p);
    }
  }
  return entropy / Math.log(5);
}

export function detectCrisisDimension(dims: {
  metal: number;
  wood: number;
  water: number;
  fire: number;
  earth: number;
}): string | null {
  const entries: Array<[string, number]> = [
    ["metal", dims.metal],
    ["wood", dims.wood],
    ["water", dims.water],
    ["fire", dims.fire],
    ["earth", dims.earth]
  ];
  let crisisDim: string | null = null;
  let minVal = 0.35;
  for (const [k, v] of entries) {
    if (v < minVal) {
      minVal = v;
      crisisDim = k;
    }
  }
  if (crisisDim !== null) return crisisDim;

  let overgrowthDim: string | null = null;
  let maxVal = 0.85;
  for (const [k, v] of entries) {
    if (v > maxVal) {
      maxVal = v;
      overgrowthDim = k;
    }
  }
  return overgrowthDim;
}

interface GameStateRow {
  id: number;
  exp: number;
  gold: number;
  level: number;
  title: string;
  current_combo: number;
  max_combo: number;
  daily_challenges_used: number;
  daily_challenge_date: string | null;
  login_streak: number;
  last_login_date: string | null;
}

export class GameService {
  private settlementProvider: (() => LoginSettlement | null) | null = null;

  /** 注入漏学日结算提供方（弹性学习计划）；未注入时保持旧日历口径 */
  setSettlementProvider(provider: (() => LoginSettlement | null) | null): void {
    this.settlementProvider = provider;
  }

  constructor(private readonly db: DatabaseSync) {}

  private hasAchievement(key: string): boolean {
    const r = this.db.prepare("SELECT 1 AS ok FROM achievements WHERE achievement_key = ?").get(key);
    return Boolean(r);
  }

  private saveAchievement(key: string, now: Date = new Date()): void {
    this.db
      .prepare("INSERT OR IGNORE INTO achievements (achievement_key, unlocked_at) VALUES (?, ?)")
      .run(key, formatLocalDateTime(now));
  }

  getOrCreate(now: Date = new Date(), settlementOverride?: LoginSettlement): GameStateRow {
    let gs = this.db.prepare("SELECT * FROM game_states ORDER BY id ASC LIMIT 1").get() as unknown as
      | GameStateRow
      | undefined;
    if (!gs) {
      this.db
        .prepare(
          `INSERT INTO game_states (id, exp, gold, level, title, current_combo, max_combo, daily_challenges_used, login_streak)
           VALUES (1, 0, 0, 1, '学徒', 0, 0, 0, 1)`
        )
        .run();
      gs = this.db.prepare("SELECT * FROM game_states WHERE id = 1").get() as unknown as GameStateRow;
    }

    const today = formatLocalDate(now);
    const yesterday = formatLocalDate(addDays(now, -1));

    if (gs.daily_challenge_date === null || gs.daily_challenge_date !== today) {
      gs.daily_challenges_used = 0;
      gs.daily_challenge_date = today;
    }

    // 连胜结算：同日幂等（今日已结算直接跳过，绝不重复加连胜）
    if (gs.last_login_date !== today) {
      if (gs.last_login_date === null || gs.last_login_date === undefined) {
        gs.login_streak = 1;
      } else if (gs.last_login_date === yesterday) {
        gs.login_streak += 1;
      } else {
        // 中断后回归：优先用弹性计划的「有效漏学日」结算；未注入时退回旧日历口径（直接重置）
        const settlement = settlementOverride ?? this.settlementProvider?.() ?? null;
        const missed = settlement ? settlement.missedStudyDays : daysBetween(gs.last_login_date, today) - 1;
        if (missed <= 0) {
          // 错过的日历日全是休息日/缓冲日/已护盾日 → 连胜延续
          gs.login_streak += 1;
        } else if (missed === 1 && settlement && settlement.missedDate && settlement.tryAutoShield(settlement.missedDate)) {
          // 漏 1 天且本周护盾有余 → 自动用盾，连胜保持后 +1
          gs.login_streak += 1;
        } else {
          // 漏 1 天无盾，或漏 ≥2 天（不连烧护盾）→ 连胜重置
          gs.login_streak = 1;
        }
      }
      gs.last_login_date = today;
    }

    if (gs.daily_challenges_used >= 3 && !this.hasAchievement("perfect_day")) {
      this.saveAchievement("perfect_day", now);
    }

    this.db
      .prepare(
        `UPDATE game_states
         SET daily_challenges_used = ?, daily_challenge_date = ?, login_streak = ?, last_login_date = ?
         WHERE id = ?`
      )
      .run(gs.daily_challenges_used, gs.daily_challenge_date, gs.login_streak, gs.last_login_date, gs.id);

    return gs;
  }

  private checkAchievements(gs: GameStateRow, now: Date = new Date()): string | null {
    if (gs.exp >= 1 && !this.hasAchievement("first_blood")) {
      this.saveAchievement("first_blood", now);
      return "初出茅庐";
    }
    if (gs.max_combo >= 20 && !this.hasAchievement("combo_king")) {
      this.saveAchievement("combo_king", now);
      return "连击之王";
    }
    if (gs.exp >= 100 && !this.hasAchievement("hundred_kills")) {
      this.saveAchievement("hundred_kills", now);
      return "百题斩";
    }
    if (gs.exp >= 1000 && !this.hasAchievement("thousand_kills")) {
      this.saveAchievement("thousand_kills", now);
      return "千题斩";
    }
    if (gs.login_streak >= 7 && !this.hasAchievement("seven_day_streak")) {
      this.saveAchievement("seven_day_streak", now);
      return "七日坚持";
    }
    return null;
  }

  onAnswer(correct: boolean, now: Date = new Date()): GameDelta {
    const gs = this.getOrCreate(now);
    const oldLevel = gs.level;
    let levelUp = false;
    let newTitle: string | null = null;

    if (correct) {
      gs.exp += 1;
      gs.current_combo += 1;
      if (gs.current_combo >= 5) {
        gs.exp += 1;
      }
      if (gs.current_combo > gs.max_combo) {
        gs.max_combo = gs.current_combo;
      }
    } else {
      gs.current_combo = 0;
    }

    gs.level = calcLevel(gs.exp);
    gs.title = GAME_TITLES[gs.level - 1] ?? "学徒";
    if (gs.level > oldLevel) {
      levelUp = true;
      newTitle = gs.title;
    }

    const achievement = this.checkAchievements(gs, now);
    this.db
      .prepare(
        `UPDATE game_states SET exp = ?, level = ?, title = ?, current_combo = ?, max_combo = ? WHERE id = ?`
      )
      .run(gs.exp, gs.level, gs.title, gs.current_combo, gs.max_combo, gs.id);

    return {
      exp: gs.exp,
      combo: gs.current_combo,
      levelUp,
      newTitle,
      achievementUnlocked: achievement
    };
  }

  onChallengeResult(correct: number, total: number, now: Date = new Date()): GameDelta {
    const gs = this.getOrCreate(now);
    const gold = calculateGold(correct, total);
    gs.gold += gold;
    gs.daily_challenges_used += 1;

    let achievement: string | null = null;
    if (total > 0 && correct === total && !this.hasAchievement("flawless")) {
      this.saveAchievement("flawless", now);
      achievement = "不死鸟";
    }

    this.db
      .prepare("UPDATE game_states SET gold = ?, daily_challenges_used = ? WHERE id = ?")
      .run(gs.gold, gs.daily_challenges_used, gs.id);

    return {
      exp: gs.exp,
      combo: gs.current_combo,
      levelUp: false,
      newTitle: null,
      achievementUnlocked: achievement
    };
  }

  onBossVictory(now: Date = new Date()): GameDelta {
    const gs = this.getOrCreate(now);
    const oldLevel = gs.level;
    gs.exp += 100;
    gs.gold -= 30;
    gs.level = calcLevel(gs.exp);
    gs.title = GAME_TITLES[gs.level - 1] ?? "学徒";

    let achievement: string | null = null;
    if (!this.hasAchievement("conqueror")) {
      this.saveAchievement("conqueror", now);
      achievement = "征服者";
    }

    this.db
      .prepare("UPDATE game_states SET exp = ?, gold = ?, level = ?, title = ? WHERE id = ?")
      .run(gs.exp, gs.gold, gs.level, gs.title, gs.id);

    return {
      exp: gs.exp,
      combo: gs.current_combo,
      levelUp: gs.level > oldLevel,
      newTitle: gs.level > oldLevel ? gs.title : null,
      achievementUnlocked: achievement
    };
  }

  deductBossCost(now: Date = new Date()): void {
    const gs = this.getOrCreate(now);
    this.db.prepare("UPDATE game_states SET gold = ? WHERE id = ?").run(gs.gold - 30, gs.id);
  }

  getStateDTO(now: Date = new Date()) {
    const gs = this.getOrCreate(now);
    const nextExp = gs.level < GAME_LEVELS.length ? GAME_LEVELS[gs.level]! : gs.exp;
    const achRows = this.db.prepare("SELECT achievement_key FROM achievements ORDER BY id ASC").all() as Array<{
      achievement_key: string;
    }>;
    const ansStats = this.db
      .prepare(
        "SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END), 0) AS correct FROM answer_records"
      )
      .get() as { total: number; correct: number } | undefined;
    const totalQuestions = Number(ansStats?.total ?? 0);
    const correctQuestions = Number(ansStats?.correct ?? 0);
    const accuracy = totalQuestions > 0 ? correctQuestions / totalQuestions : 0;
    return {
      exp: gs.exp,
      gold: gs.gold,
      coin: gs.gold,
      level: gs.level,
      title: gs.title,
      nextExp,
      maxExp: nextExp,
      currentCombo: gs.current_combo,
      maxCombo: gs.max_combo,
      dailyChallengesUsed: gs.daily_challenges_used,
      dailyChallengesMax: 3,
      loginStreak: gs.login_streak,
      streak: gs.login_streak,
      totalQuestions,
      correctQuestions,
      accuracy,
      achievements: achRows.map((a) => a.achievement_key)
    };
  }

  getAchievements() {
    const ACHIEVEMENT_NAMES: Record<string, string> = {
      first_blood: "初露锋芒",
      combo_king: "连击之王",
      hundred_kills: "百题斩",
      thousand_kills: "千题大师",
      seven_day_streak: "七日坚持",
      perfect_day: "完美一日",
      flawless: "毫发无伤",
      conqueror: "领域征服者"
    };
    const rows = this.db.prepare("SELECT id, achievement_key, unlocked_at FROM achievements ORDER BY id ASC").all() as Array<{
      id: number;
      achievement_key: string;
      unlocked_at: string | null;
    }>;
    return rows.map((r) => ({
      id: r.id,
      achievementKey: r.achievement_key,
      name: ACHIEVEMENT_NAMES[r.achievement_key] ?? r.achievement_key,
      unlockedAt: r.unlocked_at
    }));
  }
}

export class TerritoryService {
  constructor(private readonly db: DatabaseSync) {}

  getMap() {
    const domains = this.db.prepare("SELECT id, name FROM domains ORDER BY id ASC").all() as Array<{
      id: number;
      name: string;
    }>;
    const existingRows = this.db.prepare("SELECT * FROM territories").all() as Array<{
      id: number;
      domain_id: number;
      state: string;
      accuracy: number;
      boss_defeated: number;
      questions_answered: number;
    }>;
    const territoryByDomain = new Map(existingRows.map((t) => [t.domain_id, t]));

    const aggRows = this.db
      .prepare(
        `SELECT q.domain_id AS domainId,
                COUNT(*) AS totalAttempts,
                SUM(CASE WHEN ar.is_correct = 1 THEN 1 ELSE 0 END) AS correctCount,
                COUNT(DISTINCT ar.question_id) AS distinctAnswered
         FROM answer_records ar
         JOIN questions q ON ar.question_id = q.id
         WHERE q.domain_id IS NOT NULL
         GROUP BY q.domain_id`
      )
      .all() as Array<{
      domainId: number;
      totalAttempts: number;
      correctCount: number;
      distinctAnswered: number;
    }>;
    const aggMap = new Map(aggRows.map((r) => [r.domainId, r]));

    return domains.map((d) => {
      let t = territoryByDomain.get(d.id);
      if (!t) {
        this.db
          .prepare(
            "INSERT OR IGNORE INTO territories (domain_id, state, accuracy, boss_defeated, questions_answered) VALUES (?, 'fog', 0.0, 0, 0)"
          )
          .run(d.id);
        t = this.db.prepare("SELECT * FROM territories WHERE domain_id = ?").get(d.id) as {
          id: number;
          domain_id: number;
          state: string;
          accuracy: number;
          boss_defeated: number;
          questions_answered: number;
        };
      }
      const agg = aggMap.get(d.id);
      const answered = agg ? agg.distinctAnswered : 0;
      const accuracy = agg && agg.totalAttempts > 0 ? agg.correctCount / agg.totalAttempts : 0.0;
      const bossDefeated = Boolean(t.boss_defeated);
      let state = "fog";
      if (bossDefeated) {
        state = "conquered";
      } else if (answered > 0 && accuracy >= 0.8) {
        state = "lit";
      } else if (answered > 0) {
        state = "learning";
      }

      const totalQuestions = (
        this.db
          .prepare(
            `SELECT COUNT(*) AS c FROM questions
             WHERE domain_id = ? AND source NOT IN ('OUTDATED', 'MOCK', 'ARCH_EXCL') AND flag_type IS NULL`
          )
          .get(d.id) as { c: number }
      ).c;

      return {
        domainId: d.id,
        domainName: d.name,
        state,
        accuracy,
        bossDefeated,
        bossUnlocked: accuracy >= 0.8,
        questionsAnswered: answered,
        totalQuestions
      };
    });
  }

  tryBossBattle(domainId: number): boolean {
    const map = this.getMap();
    const item = map.find((t) => t.domainId === domainId);
    if (!item) throw new Error("Territory not found");
    return item.accuracy >= 0.8;
  }

  defeatBoss(domainId: number, now: Date = new Date()): void {
    this.db
      .prepare(
        "INSERT INTO territories (domain_id, state, accuracy, boss_defeated, questions_answered) VALUES (?, 'conquered', 0.8, 1, 0) ON CONFLICT(domain_id) DO UPDATE SET boss_defeated = 1, state = 'conquered'"
      )
      .run(domainId);
    this.db
      .prepare("INSERT OR IGNORE INTO achievements (achievement_key, unlocked_at) VALUES ('conqueror', ?)")
      .run(formatLocalDateTime(now));
  }
}

interface UserProfileRow {
  id: number;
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
  created_at: string;
  updated_at: string;
}

export class FiveElementsService {
  constructor(private readonly db: DatabaseSync) {}

  getOrCreate(now: Date = new Date()): UserProfileRow {
    let p = this.db.prepare("SELECT * FROM user_profiles WHERE id = 1").get() as unknown as UserProfileRow | undefined;
    if (!p) {
      const ts = formatLocalDateTime(now);
      const bal = round3(calculateBalanceScore(0.5, 0.5, 0.5, 0.5, 0.5));
      this.db
        .prepare(
          `INSERT INTO user_profiles
            (id, metal_precision, wood_growth, water_fluency, fire_enthusiasm, earth_stability, balance_score, crisis_dimension, total_rounds, total_correct, current_streak, last_answer_at, created_at, updated_at)
           VALUES (1, 0.5, 0.5, 0.5, 0.5, 0.5, ?, NULL, 0, 0, 0, NULL, ?, ?)`
        )
        .run(bal, ts, ts);
      p = this.db.prepare("SELECT * FROM user_profiles WHERE id = 1").get() as unknown as UserProfileRow;
    }
    return p;
  }

  updateOnAnswer(correct: boolean, questionId: number | null, now: Date = new Date()): void {
    const profile = this.getOrCreate(now);
    const hasLatestRecord =
      questionId !== null &&
      Boolean(this.db.prepare("SELECT 1 FROM answer_records WHERE question_id = ? LIMIT 1").get(questionId));

    const alpha = 0.15;
    let metal = profile.metal_precision;
    let wood = profile.wood_growth;
    let water = profile.water_fluency;
    let fire = profile.fire_enthusiasm;
    let earth = profile.earth_stability;

    // Metal
    metal = correct ? metal + alpha * (1.0 - metal) : metal - 0.03 * metal;

    // Wood
    wood = correct ? wood + 0.01 * (1.0 - wood) : wood + Math.max(0, 0.7 - wood) * 0.02;

    // Water (responseSeconds = 30 in legacy Java when record exists)
    if (hasLatestRecord) {
      water = water + (correct ? 0.01 : 0.0) * (1.0 - water);
    }

    // Fire (legacy checks if profile.lastAnswerAt == null -> todayRounds = 0)
    let todayRounds = 0;
    if (profile.last_answer_at !== null) {
      const startIso = startOfTodayLocalIso(now);
      todayRounds = (
        this.db.prepare("SELECT COUNT(*) AS c FROM answer_records WHERE created_at > ?").get(startIso) as { c: number }
      ).c;
    }
    const frequencyScore = Math.min(1.0, todayRounds / 20.0);
    fire = fire + alpha * (frequencyScore - fire);

    // Earth
    const card =
      questionId !== null
        ? (this.db
            .prepare("SELECT interval_days, streak FROM memory_cards WHERE question_id = ? LIMIT 1")
            .get(questionId) as { interval_days: number | null; streak: number | null } | undefined)
        : undefined;
    if (!card) {
      earth = earth + (correct ? 0.01 : 0.0) * (1.0 - earth);
    } else {
      const interval = card.interval_days ?? 1;
      const streak = card.streak ?? 0;
      const intervalFactor = Math.min(1.0, interval / 14.0);
      const streakFactor = Math.min(1.0, streak / 5.0);
      const earthTarget = (intervalFactor + streakFactor) / 2.0;
      earth = earth + alpha * (earthTarget - earth);
    }

    // Persist with DECIMAL(4,3) rounding parity
    const mRounded = round3(clamp01(metal));
    const wRounded = round3(clamp01(wood));
    const waRounded = round3(clamp01(water));
    const fRounded = round3(clamp01(fire));
    const eRounded = round3(clamp01(earth));
    const bal = round3(calculateBalanceScore(mRounded, wRounded, waRounded, fRounded, eRounded));
    const crisis = detectCrisisDimension({
      metal: mRounded,
      wood: wRounded,
      water: waRounded,
      fire: fRounded,
      earth: eRounded
    });

    const totalRounds = profile.total_rounds + 1;
    const totalCorrect = profile.total_correct + (correct ? 1 : 0);
    const currentStreak = correct ? profile.current_streak + 1 : 0;
    const ts = formatLocalDateTime(now);

    this.db
      .prepare(
        `UPDATE user_profiles
         SET metal_precision = ?, wood_growth = ?, water_fluency = ?, fire_enthusiasm = ?, earth_stability = ?,
             balance_score = ?, crisis_dimension = ?, total_rounds = ?, total_correct = ?, current_streak = ?,
             last_answer_at = ?, updated_at = ?
         WHERE id = 1`
      )
      .run(
        mRounded,
        wRounded,
        waRounded,
        fRounded,
        eRounded,
        bal,
        crisis,
        totalRounds,
        totalCorrect,
        currentStreak,
        ts,
        ts
      );
  }

  getProfileAsMap(now: Date = new Date()) {
    const p = this.getOrCreate(now);
    return {
      metal: { value: round3(p.metal_precision), name: "金·精准" },
      wood: { value: round3(p.wood_growth), name: "木·成长" },
      water: { value: round3(p.water_fluency), name: "水·流畅" },
      fire: { value: round3(p.fire_enthusiasm), name: "火·热情" },
      earth: { value: round3(p.earth_stability), name: "土·稳固" },
      balanceScore: round3(p.balance_score),
      crisisDimension: p.crisis_dimension,
      totalRounds: p.total_rounds,
      totalCorrect: p.total_correct,
      accuracy: p.total_rounds > 0 ? round3(p.total_correct / p.total_rounds) : 0.0,
      currentStreak: p.current_streak,
      lastAnswerAt: p.last_answer_at
    };
  }
}
