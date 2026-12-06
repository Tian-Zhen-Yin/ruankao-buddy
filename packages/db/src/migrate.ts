import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";

export const SCHEMA_VERSION = 4;

const SCHEMA_V1_DDL = `
CREATE TABLE IF NOT EXISTS seed_meta (
  key TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS domains (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  pct INTEGER NOT NULL DEFAULT 0,
  priority TEXT NOT NULL DEFAULT '掌握',
  state TEXT NOT NULL DEFAULT '待诊断'
);

CREATE TABLE IF NOT EXISTS kp_nodes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id INTEGER,
  is_parent INTEGER NOT NULL DEFAULT 0,
  freq TEXT NOT NULL DEFAULT '高频',
  essence TEXT,
  question_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS kp_edges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  src_id INTEGER NOT NULL,
  dst_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'semantic',
  weight INTEGER NOT NULL DEFAULT 1,
  note TEXT
);

CREATE TABLE IF NOT EXISTS exam_papers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  subject TEXT NOT NULL,
  exam_date TEXT
);

CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER DEFAULT 1,
  source TEXT NOT NULL DEFAULT 'MANUAL',
  subject TEXT NOT NULL DEFAULT '综合知识',
  question_type TEXT NOT NULL DEFAULT 'MCQ',
  domain_id INTEGER,
  kp_node_id INTEGER,
  paper_id INTEGER,
  exam_sort INTEGER,
  stem TEXT NOT NULL,
  options_json TEXT,
  answer TEXT,
  analysis TEXT,
  exam_year TEXT,
  source_file TEXT,
  image_url TEXT,
  flag_type TEXT,
  flag_note TEXT,
  flagged_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_questions_domain ON questions(domain_id);
CREATE INDEX IF NOT EXISTS idx_questions_kp ON questions(kp_node_id);
CREATE INDEX IF NOT EXISTS idx_questions_paper ON questions(paper_id);

CREATE TABLE IF NOT EXISTS question_quality (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL,
  domain_id INTEGER,
  knowledge_point TEXT NOT NULL,
  quality_score REAL DEFAULT 1.0
);

CREATE TABLE IF NOT EXISTS simulations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  sim_date TEXT NOT NULL,
  knowledge_score INTEGER,
  case_score INTEGER,
  essay_score INTEGER,
  strategy TEXT,
  insights TEXT,
  convergence INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS answer_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  question_id INTEGER NOT NULL,
  simulation_id INTEGER,
  user_answer TEXT NOT NULL,
  is_correct INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_answer_records_question ON answer_records(question_id);
CREATE INDEX IF NOT EXISTS idx_answer_records_created ON answer_records(created_at);

CREATE TABLE IF NOT EXISTS bookmarks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  question_id INTEGER NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memory_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  question_id INTEGER DEFAULT 0,
  question TEXT,
  answer TEXT,
  interval_days INTEGER NOT NULL DEFAULT 1,
  ease_factor REAL NOT NULL DEFAULT 2.5,
  streak INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'new',
  next_review_at TEXT,
  wrong_count INTEGER NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  last_answer_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memory_cards_question ON memory_cards(question_id);

CREATE TABLE IF NOT EXISTS error_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  answer_record_id INTEGER,
  question_id INTEGER NOT NULL,
  domain_id INTEGER,
  error_type TEXT NOT NULL,
  confidence REAL DEFAULT 1.0,
  ai_explanation TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game_states (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  exp INTEGER NOT NULL DEFAULT 0,
  gold INTEGER NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL DEFAULT '学徒',
  current_combo INTEGER NOT NULL DEFAULT 0,
  max_combo INTEGER NOT NULL DEFAULT 0,
  daily_challenges_used INTEGER NOT NULL DEFAULT 0,
  daily_challenge_date TEXT,
  login_streak INTEGER NOT NULL DEFAULT 1,
  last_login_date TEXT
);

CREATE TABLE IF NOT EXISTS achievements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  achievement_key TEXT NOT NULL UNIQUE,
  unlocked_at TEXT
);

CREATE TABLE IF NOT EXISTS territories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  domain_id INTEGER NOT NULL UNIQUE,
  state TEXT NOT NULL DEFAULT 'fog',
  accuracy REAL NOT NULL DEFAULT 0.0,
  boss_defeated INTEGER NOT NULL DEFAULT 0,
  questions_answered INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS user_profiles (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL DEFAULT 1,
  metal_precision REAL NOT NULL DEFAULT 0.5,
  wood_growth REAL NOT NULL DEFAULT 0.5,
  water_fluency REAL NOT NULL DEFAULT 0.5,
  fire_enthusiasm REAL NOT NULL DEFAULT 0.5,
  earth_stability REAL NOT NULL DEFAULT 0.5,
  balance_score REAL NOT NULL DEFAULT 1.0,
  crisis_dimension TEXT,
  total_rounds INTEGER NOT NULL DEFAULT 0,
  total_correct INTEGER NOT NULL DEFAULT 0,
  current_streak INTEGER NOT NULL DEFAULT 0,
  last_answer_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS diagnoses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  diag_date TEXT NOT NULL,
  subject TEXT DEFAULT '综合知识',
  domain_id INTEGER,
  score INTEGER DEFAULT 0,
  total INTEGER DEFAULT 0,
  weaknesses TEXT,
  notes TEXT,
  trigger_type TEXT,
  report_json TEXT,
  weak_domain_ranking TEXT,
  error_distribution TEXT,
  llm_tokens_used INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS weekly_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  week_num INTEGER NOT NULL,
  text TEXT NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  day TEXT,
  domain_id INTEGER,
  focus TEXT,
  source TEXT NOT NULL DEFAULT 'MANUAL',
  estimated_minutes INTEGER
);

CREATE TABLE IF NOT EXISTS study_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  weekly_task_id INTEGER NOT NULL UNIQUE,
  focus TEXT,
  domain_name TEXT,
  content TEXT,
  tokens_used INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS study_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  study_date TEXT NOT NULL,
  hours REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS essays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  title TEXT,
  abstract_text TEXT,
  body_text TEXT,
  score INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS llm_provider_configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  provider TEXT NOT NULL,
  display_name TEXT NOT NULL,
  api_key TEXT,
  base_url TEXT,
  api_format TEXT,
  model TEXT,
  timeout_seconds INTEGER NOT NULL DEFAULT 30,
  enabled INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS llm_cache (
  cache_key TEXT PRIMARY KEY,
  content TEXT NOT NULL,
  tokens_used INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_quiz_sessions (
  id TEXT PRIMARY KEY,
  question_ids_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_idempotent_submissions (
  idempotency_key TEXT PRIMARY KEY,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

/**
 * Schema v3（核心模块升级）：论文事实卡与范文库、案例演练、弹性学习计划、休息护盾。
 * 全部幂等（IF NOT EXISTS），老库升级前由 migrateDatabase 自动备份。
 */
const SCHEMA_V3_DDL = `
CREATE TABLE IF NOT EXISTS user_project_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  industry TEXT,
  role TEXT,
  track TEXT NOT NULL DEFAULT 'A',
  scale_metrics_json TEXT NOT NULL DEFAULT '[]',
  tech_stack_json TEXT NOT NULL DEFAULT '[]',
  pain_points_json TEXT NOT NULL DEFAULT '[]',
  moat_details_json TEXT NOT NULL DEFAULT '[]',
  card_markdown TEXT,
  is_active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_project_cards_active ON user_project_cards(user_id, is_active);

CREATE TABLE IF NOT EXISTS user_essays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  project_card_id INTEGER,
  topic TEXT NOT NULL,
  exam_year TEXT,
  abstract TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  abstract_chars INTEGER NOT NULL DEFAULT 0,
  body_chars INTEGER NOT NULL DEFAULT 0,
  last_score INTEGER,
  review_summary TEXT,
  cheat_sheet TEXT,
  author_type TEXT NOT NULL DEFAULT 'host-ai',
  author_model TEXT,
  score_trust_level TEXT,
  score_source TEXT,
  score_disputed INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_essays_card ON user_essays(project_card_id, topic);

CREATE TABLE IF NOT EXISTS essay_gradings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  essay_id INTEGER NOT NULL,
  essay_version INTEGER NOT NULL DEFAULT 1,
  grading_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  author_type TEXT NOT NULL DEFAULT 'host-ai',
  grader_type TEXT,
  grader_model TEXT,
  isolation TEXT,
  trust_level TEXT,
  raw_total INTEGER,
  final_total INTEGER,
  dimensions_json TEXT,
  ceilings_json TEXT,
  ceiling_hits_json TEXT,
  deductions_count INTEGER NOT NULL DEFAULT 0,
  disputed INTEGER NOT NULL DEFAULT 0,
  review_summary TEXT,
  created_at TEXT NOT NULL,
  submitted_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_essay_gradings_essay ON essay_gradings(essay_id, status, id);

CREATE TABLE IF NOT EXISTS case_drill_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  drill_mode TEXT NOT NULL DEFAULT 'single',
  question_id INTEGER,
  topic_key TEXT NOT NULL,
  question_type TEXT,
  stem_summary TEXT,
  sub_question TEXT,
  score REAL NOT NULL DEFAULT 0,
  max_score REAL NOT NULL DEFAULT 25,
  error_types_json TEXT NOT NULL DEFAULT '[]',
  missed_points_json TEXT NOT NULL DEFAULT '[]',
  cards_created INTEGER NOT NULL DEFAULT 0,
  options_json TEXT,
  picks_json TEXT,
  recommended_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_case_drill_topic ON case_drill_records(user_id, topic_key, drill_mode);

CREATE TABLE IF NOT EXISTS study_plan_profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL UNIQUE DEFAULT 1,
  exam_date TEXT,
  time_mode TEXT NOT NULL DEFAULT 'A',
  foundation TEXT NOT NULL DEFAULT 'VETERAN',
  background_notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS study_plan_weeks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  week_key TEXT NOT NULL,
  exam_date TEXT,
  days_to_exam INTEGER,
  period_tier TEXT NOT NULL,
  time_mode TEXT NOT NULL,
  foundation TEXT NOT NULL,
  load_factor REAL NOT NULL DEFAULT 1.0,
  rest_weekdays_json TEXT NOT NULL DEFAULT '[0]',
  buffer_weekdays_json TEXT NOT NULL DEFAULT '[5]',
  dropped_topics_json TEXT NOT NULL DEFAULT '[]',
  downgraded_topics_json TEXT NOT NULL DEFAULT '[]',
  topic_weights_json TEXT NOT NULL DEFAULT '[]',
  focus_topics_json TEXT NOT NULL DEFAULT '[]',
  calibration_json TEXT,
  sprint_mode INTEGER NOT NULL DEFAULT 0,
  replanned_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_study_plan_weeks_key ON study_plan_weeks(user_id, week_key);

CREATE TABLE IF NOT EXISTS study_plan_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  week_id INTEGER NOT NULL,
  task_date TEXT NOT NULL,
  tier TEXT NOT NULL,
  subject TEXT NOT NULL,
  topic_key TEXT,
  title TEXT NOT NULL,
  detail TEXT,
  estimated_minutes INTEGER NOT NULL DEFAULT 15,
  done INTEGER NOT NULL DEFAULT 0,
  done_at TEXT,
  carried_from_id INTEGER,
  carry_count INTEGER NOT NULL DEFAULT 0,
  template_only INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_study_plan_tasks_date ON study_plan_tasks(user_id, task_date);
CREATE INDEX IF NOT EXISTS idx_study_plan_tasks_week ON study_plan_tasks(week_id);

CREATE TABLE IF NOT EXISTS shield_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 1,
  target_date TEXT NOT NULL,
  week_key TEXT NOT NULL,
  mode TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_shield_usage_target ON shield_usage(user_id, target_date);
CREATE INDEX IF NOT EXISTS idx_shield_usage_week ON shield_usage(user_id, week_key);
`;

export function backupSqliteDatabase(
  db: DatabaseSync,
  dbPath: string,
  backupsDir: string,
  reason = "auto"
): string | null {
  if (dbPath === ":memory:" || !fs.existsSync(dbPath)) {
    return null;
  }
  const stat = fs.statSync(dbPath);
  if (stat.size === 0) {
    return null;
  }
  fs.mkdirSync(backupsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = path.join(backupsDir, `ruankao-buddy-${reason}-${stamp}.db`);
  const escaped = target.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escaped}';`);

  // Prune old backups beyond 7 copies
  const files = fs
    .readdirSync(backupsDir)
    .filter((f) => f.startsWith("ruankao-buddy-") && f.endsWith(".db"))
    .map((f) => ({ name: f, full: path.join(backupsDir, f), mtime: fs.statSync(path.join(backupsDir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  for (const old of files.slice(7)) {
    try {
      fs.unlinkSync(old.full);
    } catch {
      // ignore
    }
  }
  return target;
}

export function migrateDatabase(db: DatabaseSync, dbPath = ":memory:", backupsDir?: string): void {
  db.exec("BEGIN IMMEDIATE;");
  try {
    const row = db.prepare("PRAGMA user_version;").get() as { user_version: number } | undefined;
    const currentVersion = row?.user_version ?? 0;
    if (currentVersion >= SCHEMA_VERSION) {
      db.exec("COMMIT;");
      return;
    }
    if (currentVersion > 0 && backupsDir && dbPath !== ":memory:") {
      db.exec("COMMIT;");
      backupSqliteDatabase(db, dbPath, backupsDir, `pre-migrate-v${currentVersion}`);
      db.exec("BEGIN IMMEDIATE;");
    }
    db.exec(SCHEMA_V1_DDL);
    const llmCols = db.prepare("PRAGMA table_info(llm_provider_configs)").all() as Array<{ name: string }>;
    if (!llmCols.some((c) => c.name === "api_format")) {
      db.exec("ALTER TABLE llm_provider_configs ADD COLUMN api_format TEXT;");
    }
    db.exec(SCHEMA_V3_DDL);
    const essayCols = db.prepare("PRAGMA table_info(user_essays)").all() as Array<{ name: string }>;
    const essayColSet = new Set(essayCols.map((c) => c.name));
    if (!essayColSet.has("author_type")) {
      db.exec("ALTER TABLE user_essays ADD COLUMN author_type TEXT NOT NULL DEFAULT 'host-ai';");
    }
    if (!essayColSet.has("author_model")) {
      db.exec("ALTER TABLE user_essays ADD COLUMN author_model TEXT;");
    }
    if (!essayColSet.has("score_trust_level")) {
      db.exec("ALTER TABLE user_essays ADD COLUMN score_trust_level TEXT;");
    }
    if (!essayColSet.has("score_source")) {
      db.exec("ALTER TABLE user_essays ADD COLUMN score_source TEXT;");
    }
    if (!essayColSet.has("score_disputed")) {
      db.exec("ALTER TABLE user_essays ADD COLUMN score_disputed INTEGER NOT NULL DEFAULT 0;");
    }
    // 历史分数保留并统一补标为 L0 · 旧版自评
    db.exec(
      "UPDATE user_essays SET score_trust_level = 'L0', score_source = 'legacy-self' WHERE last_score IS NOT NULL AND score_trust_level IS NULL;"
    );
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
    db.exec("COMMIT;");
  } catch (err) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // ignore
    }
    throw err;
  }
}
