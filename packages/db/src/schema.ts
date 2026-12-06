import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const domains = sqliteTable("domains", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull().unique(),
  pct: integer("pct").notNull().default(0),
  priority: text("priority").notNull().default("掌握"),
  state: text("state").notNull().default("待诊断")
});

export const kpNodes = sqliteTable("kp_nodes", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
  parentId: integer("parent_id"),
  isParent: integer("is_parent", { mode: "boolean" }).notNull().default(false),
  freq: text("freq").notNull().default("高频"),
  essence: text("essence"),
  questionCount: integer("question_count").notNull().default(0)
});

export const kpEdges = sqliteTable("kp_edges", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  srcId: integer("src_id").notNull(),
  dstId: integer("dst_id").notNull(),
  kind: text("kind").notNull().default("semantic"),
  weight: integer("weight").notNull().default(1),
  note: text("note")
});

export const examPapers = sqliteTable("exam_papers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  subject: text("subject").notNull(),
  examDate: text("exam_date")
});

export const questions = sqliteTable("questions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").default(1),
  source: text("source").notNull().default("MANUAL"),
  subject: text("subject").notNull().default("综合知识"),
  type: text("question_type").notNull().default("MCQ"),
  domainId: integer("domain_id"),
  kpNodeId: integer("kp_node_id"),
  paperId: integer("paper_id"),
  examSort: integer("exam_sort"),
  stem: text("stem").notNull(),
  optionsJson: text("options_json"),
  answer: text("answer"),
  analysis: text("analysis"),
  examYear: text("exam_year"),
  sourceFile: text("source_file"),
  imageUrl: text("image_url"),
  flagType: text("flag_type"),
  flagNote: text("flag_note"),
  flaggedAt: text("flagged_at")
});

export const questionQuality = sqliteTable("question_quality", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  questionId: integer("question_id").notNull(),
  domainId: integer("domain_id"),
  knowledgePoint: text("knowledge_point").notNull(),
  qualityScore: real("quality_score").default(1.0)
});

export const simulations = sqliteTable("simulations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  simDate: text("sim_date").notNull(),
  knowledgeScore: integer("knowledge_score"),
  caseScore: integer("case_score"),
  essayScore: integer("essay_score"),
  strategy: text("strategy"),
  insights: text("insights"),
  convergence: integer("convergence", { mode: "boolean" }).notNull().default(false)
});

export const answerRecords = sqliteTable("answer_records", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  questionId: integer("question_id").notNull(),
  simulationId: integer("simulation_id"),
  userAnswer: text("user_answer").notNull(),
  isCorrect: integer("is_correct", { mode: "boolean" }).notNull(),
  createdAt: text("created_at").notNull()
});

export const bookmarks = sqliteTable("bookmarks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  questionId: integer("question_id").notNull(),
  createdAt: text("created_at").notNull()
});

export const memoryCards = sqliteTable("memory_cards", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  questionId: integer("question_id").default(0),
  question: text("question"),
  answer: text("answer"),
  intervalDays: integer("interval_days").notNull().default(1),
  easeFactor: real("ease_factor").notNull().default(2.5),
  streak: integer("streak").notNull().default(0),
  state: text("state").notNull().default("new"),
  nextReviewAt: text("next_review_at"),
  wrongCount: integer("wrong_count").notNull().default(0),
  correctCount: integer("correct_count").notNull().default(0),
  lastAnswerAt: text("last_answer_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
});

export const errorTags = sqliteTable("error_tags", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  answerRecordId: integer("answer_record_id"),
  questionId: integer("question_id").notNull(),
  domainId: integer("domain_id"),
  errorType: text("error_type").notNull(),
  confidence: real("confidence").default(1.0),
  aiExplanation: text("ai_explanation"),
  createdAt: text("created_at").notNull()
});

export const gameStates = sqliteTable("game_states", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  exp: integer("exp").notNull().default(0),
  gold: integer("gold").notNull().default(0),
  level: integer("level").notNull().default(1),
  title: text("title").notNull().default("学徒"),
  currentCombo: integer("current_combo").notNull().default(0),
  maxCombo: integer("max_combo").notNull().default(0),
  dailyChallengesUsed: integer("daily_challenges_used").notNull().default(0),
  dailyChallengeDate: text("daily_challenge_date"),
  loginStreak: integer("login_streak").notNull().default(1),
  lastLoginDate: text("last_login_date")
});

export const achievements = sqliteTable("achievements", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  achievementKey: text("achievement_key").notNull().unique(),
  unlockedAt: text("unlocked_at")
});

export const territories = sqliteTable("territories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  domainId: integer("domain_id").notNull().unique(),
  state: text("state").notNull().default("fog"),
  accuracy: real("accuracy").notNull().default(0.0),
  bossDefeated: integer("boss_defeated", { mode: "boolean" }).notNull().default(false),
  questionsAnswered: integer("questions_answered").notNull().default(0)
});

export const userProfiles = sqliteTable("user_profiles", {
  id: integer("id").primaryKey(),
  userId: integer("user_id").notNull().default(1),
  metalPrecision: real("metal_precision").notNull().default(0.5),
  woodGrowth: real("wood_growth").notNull().default(0.5),
  waterFluency: real("water_fluency").notNull().default(0.5),
  fireEnthusiasm: real("fire_enthusiasm").notNull().default(0.5),
  earthStability: real("earth_stability").notNull().default(0.5),
  balanceScore: real("balance_score").notNull().default(1.0),
  crisisDimension: text("crisis_dimension"),
  totalRounds: integer("total_rounds").notNull().default(0),
  totalCorrect: integer("total_correct").notNull().default(0),
  currentStreak: integer("current_streak").notNull().default(0),
  lastAnswerAt: text("last_answer_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
});

export const diagnoses = sqliteTable("diagnoses", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  diagDate: text("diag_date").notNull(),
  subject: text("subject").default("综合知识"),
  domainId: integer("domain_id"),
  score: integer("score").default(0),
  total: integer("total").default(0),
  weaknesses: text("weaknesses"),
  notes: text("notes"),
  triggerType: text("trigger_type"),
  reportJson: text("report_json"),
  weakDomainRanking: text("weak_domain_ranking"),
  errorDistribution: text("error_distribution"),
  llmTokensUsed: integer("llm_tokens_used").default(0),
  createdAt: text("created_at").notNull()
});

export const weeklyTasks = sqliteTable("weekly_tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  weekNum: integer("week_num").notNull(),
  text: text("text").notNull(),
  done: integer("done", { mode: "boolean" }).notNull().default(false),
  day: text("day"),
  domainId: integer("domain_id"),
  focus: text("focus"),
  source: text("source").notNull().default("MANUAL"),
  estimatedMinutes: integer("estimated_minutes")
});

export const studyMaterials = sqliteTable("study_materials", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  weeklyTaskId: integer("weekly_task_id").notNull(),
  focus: text("focus"),
  domainName: text("domain_name"),
  content: text("content"),
  tokensUsed: integer("tokens_used").default(0),
  createdAt: text("created_at").notNull()
});

export const studyLogs = sqliteTable("study_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  studyDate: text("study_date").notNull(),
  hours: real("hours").notNull().default(0)
});

export const llmProviderConfigs = sqliteTable("llm_provider_configs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  provider: text("provider").notNull(),
  displayName: text("display_name").notNull(),
  apiKey: text("api_key"),
  baseUrl: text("base_url"),
  apiFormat: text("api_format"),
  model: text("model"),
  timeoutSeconds: integer("timeout_seconds").notNull().default(30),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  active: integer("active", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
});

export const llmCache = sqliteTable("llm_cache", {
  cacheKey: text("cache_key").primaryKey(),
  content: text("content").notNull(),
  tokensUsed: integer("tokens_used").notNull().default(0),
  expiresAt: integer("expires_at").notNull(),
  createdAt: text("created_at").notNull()
});

export const mcpQuizSessions = sqliteTable("mcp_quiz_sessions", {
  id: text("id").primaryKey(),
  questionIdsJson: text("question_ids_json").notNull(),
  createdAt: text("created_at").notNull()
});

export const mcpIdempotentSubmissions = sqliteTable("mcp_idempotent_submissions", {
  idempotencyKey: text("idempotency_key").primaryKey(),
  responseJson: text("response_json").notNull(),
  createdAt: text("created_at").notNull()
});

/* ==================== Schema v3：核心模块升级 ==================== */

export const userProjectCards = sqliteTable("user_project_cards", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  name: text("name").notNull(),
  industry: text("industry"),
  role: text("role"),
  track: text("track").notNull().default("A"),
  scaleMetricsJson: text("scale_metrics_json").notNull().default("[]"),
  techStackJson: text("tech_stack_json").notNull().default("[]"),
  painPointsJson: text("pain_points_json").notNull().default("[]"),
  moatDetailsJson: text("moat_details_json").notNull().default("[]"),
  cardMarkdown: text("card_markdown"),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
});

export const userEssays = sqliteTable("user_essays", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  projectCardId: integer("project_card_id"),
  topic: text("topic").notNull(),
  examYear: text("exam_year"),
  abstract: text("abstract").notNull().default(""),
  body: text("body").notNull().default(""),
  abstractChars: integer("abstract_chars").notNull().default(0),
  bodyChars: integer("body_chars").notNull().default(0),
  lastScore: integer("last_score"),
  reviewSummary: text("review_summary"),
  cheatSheet: text("cheat_sheet"),
  authorType: text("author_type").notNull().default("host-ai"),
  authorModel: text("author_model"),
  scoreTrustLevel: text("score_trust_level"),
  scoreSource: text("score_source"),
  scoreDisputed: integer("score_disputed", { mode: "boolean" }).notNull().default(false),
  version: integer("version").notNull().default(1),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
});

export const essayGradings = sqliteTable("essay_gradings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  essayId: integer("essay_id").notNull(),
  essayVersion: integer("essay_version").notNull().default(1),
  gradingId: text("grading_id").notNull().unique(),
  status: text("status").notNull().default("pending"),
  authorType: text("author_type").notNull().default("host-ai"),
  graderType: text("grader_type"),
  graderModel: text("grader_model"),
  isolation: text("isolation"),
  trustLevel: text("trust_level"),
  rawTotal: integer("raw_total"),
  finalTotal: integer("final_total"),
  dimensionsJson: text("dimensions_json"),
  ceilingsJson: text("ceilings_json"),
  ceilingHitsJson: text("ceiling_hits_json"),
  deductionsCount: integer("deductions_count").notNull().default(0),
  disputed: integer("disputed", { mode: "boolean" }).notNull().default(false),
  reviewSummary: text("review_summary"),
  createdAt: text("created_at").notNull(),
  submittedAt: text("submitted_at")
});

export const caseDrillRecords = sqliteTable("case_drill_records", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  drillMode: text("drill_mode").notNull().default("single"),
  questionId: integer("question_id"),
  topicKey: text("topic_key").notNull(),
  questionType: text("question_type"),
  stemSummary: text("stem_summary"),
  subQuestion: text("sub_question"),
  score: real("score").notNull().default(0),
  maxScore: real("max_score").notNull().default(25),
  errorTypesJson: text("error_types_json").notNull().default("[]"),
  missedPointsJson: text("missed_points_json").notNull().default("[]"),
  cardsCreated: integer("cards_created").notNull().default(0),
  optionsJson: text("options_json"),
  picksJson: text("picks_json"),
  recommendedJson: text("recommended_json"),
  createdAt: text("created_at").notNull()
});

export const studyPlanProfiles = sqliteTable("study_plan_profiles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().unique().default(1),
  examDate: text("exam_date"),
  timeMode: text("time_mode").notNull().default("A"),
  foundation: text("foundation").notNull().default("VETERAN"),
  backgroundNotes: text("background_notes"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
});

export const studyPlanWeeks = sqliteTable("study_plan_weeks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  weekKey: text("week_key").notNull(),
  examDate: text("exam_date"),
  daysToExam: integer("days_to_exam"),
  periodTier: text("period_tier").notNull(),
  timeMode: text("time_mode").notNull(),
  foundation: text("foundation").notNull(),
  loadFactor: real("load_factor").notNull().default(1.0),
  restWeekdaysJson: text("rest_weekdays_json").notNull().default("[0]"),
  bufferWeekdaysJson: text("buffer_weekdays_json").notNull().default("[5]"),
  droppedTopicsJson: text("dropped_topics_json").notNull().default("[]"),
  downgradedTopicsJson: text("downgraded_topics_json").notNull().default("[]"),
  topicWeightsJson: text("topic_weights_json").notNull().default("[]"),
  focusTopicsJson: text("focus_topics_json").notNull().default("[]"),
  calibrationJson: text("calibration_json"),
  sprintMode: integer("sprint_mode", { mode: "boolean" }).notNull().default(false),
  replannedAt: text("replanned_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
});

export const studyPlanTasks = sqliteTable("study_plan_tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  weekId: integer("week_id").notNull(),
  taskDate: text("task_date").notNull(),
  tier: text("tier").notNull(),
  subject: text("subject").notNull(),
  topicKey: text("topic_key"),
  title: text("title").notNull(),
  detail: text("detail"),
  estimatedMinutes: integer("estimated_minutes").notNull().default(15),
  done: integer("done", { mode: "boolean" }).notNull().default(false),
  doneAt: text("done_at"),
  carriedFromId: integer("carried_from_id"),
  carryCount: integer("carry_count").notNull().default(0),
  templateOnly: integer("template_only", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull()
});

export const shieldUsage = sqliteTable("shield_usage", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1),
  targetDate: text("target_date").notNull(),
  weekKey: text("week_key").notNull(),
  mode: text("mode").notNull(),
  createdAt: text("created_at").notNull()
});
