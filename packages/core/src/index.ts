import fs from "node:fs";
import path from "node:path";
import type { RuankaoBuddyDb } from "@ruankao-buddy/db";
import {
  DiagnosisService,
  LlmRegistryService,
  MODEL_PRESETS,
  PlanService,
  PromptRegistry,
  PROVIDER_META,
  SqliteLlmCache,
  StudyMaterialService,
  TutorService,
  maskApiKey,
  type LlmChatRequest,
  type LlmChatResponse,
  type ProviderType
} from "./ai.js";
import { BookmarkService, DashboardService, DomainService, PastExamService } from "./dashboard.js";
import { HttpStatusError, LlmUnavailableError } from "./errors.js";
import {
  ESSAY_ABSTRACT_LIMIT,
  ESSAY_BODY_LIMIT,
  checkEssayCharLimits,
  type EssayCharLimitInput,
  type EssayCharLimitResult
} from "./essay-char-limit.js";
import {
  FiveElementsService,
  GAME_LEVELS,
  GAME_TITLES,
  GameService,
  TerritoryService,
  calcLevel,
  calculateBalanceScore,
  calculateGold,
  detectCrisisDimension,
  round3,
  type GameDelta,
  type LoginSettlement
} from "./game.js";
import {
  FILE_DOMAIN_MAP,
  importMarkdownQuestionsToDb,
  parseMarkdownContent,
  parseMarkdownFile,
  parseMarkdownPath,
  parseQuestionBlock,
  type ImportResultDTO,
  type ParsedMarkdownQuestion
} from "./importer.js";
import {
  VALID_DOMAIN_NAMES,
  classifyQuestionDomain,
  convertPdfBufferToQuestions,
  extractPdfText,
  importStructuredQuestionsToDb,
  parseBatchImportText,
  parseQuestionsFromText,
  type PdfConvertResult,
  type PdfParsedQuestion
} from "./pdf-importer.js";
import { KpService, type KnowledgeSearchHit } from "./kp.js";
import { MemoryService, computeSm2Review, type MemoryCardView, type Sm2State } from "./memory.js";
import { ProgressService, type ProgressSummary } from "./progress.js";
import {
  CASE_ERROR_TYPES,
  ERROR_TYPES,
  ERROR_TYPE_LABELS,
  PriorityService,
  QuestionService,
  QuizService,
  normalizeErrorType,
  toQuestionView,
  type AnswerResponse,
  type ErrorTypeCode,
  type QuestionDTO,
  type QuestionRow,
  type QuestionView,
  type QuizSetRequest
} from "./quiz.js";
import { SimulationService } from "./simulation.js";
import { daysBetween, formatLocalDate } from "./time.js";

export * from "./time.js";
export {
  HttpStatusError,
  LlmUnavailableError,
  ESSAY_ABSTRACT_LIMIT,
  ESSAY_BODY_LIMIT,
  checkEssayCharLimits,
  MemoryService,
  computeSm2Review,
  GameService,
  TerritoryService,
  FiveElementsService,
  GAME_LEVELS,
  GAME_TITLES,
  calcLevel,
  calculateGold,
  calculateBalanceScore,
  detectCrisisDimension,
  round3,
  FILE_DOMAIN_MAP,
  parseQuestionBlock,
  parseMarkdownContent,
  parseMarkdownFile,
  parseMarkdownPath,
  importMarkdownQuestionsToDb,
  KpService,
  PriorityService,
  QuestionService,
  QuizService,
  toQuestionView,
  CASE_ERROR_TYPES,
  ERROR_TYPES,
  ERROR_TYPE_LABELS,
  normalizeErrorType,
  ProgressService,
  SimulationService,
  DomainService,
  BookmarkService,
  PastExamService,
  DashboardService,
  PromptRegistry,
  SqliteLlmCache,
  LlmRegistryService,
  TutorService,
  DiagnosisService,
  PlanService,
  StudyMaterialService,
  PROVIDER_META,
  MODEL_PRESETS,
  maskApiKey
};

export type {
  EssayCharLimitInput,
  EssayCharLimitResult,
  MemoryCardView,
  Sm2State,
  GameDelta,
  LoginSettlement,
  ParsedMarkdownQuestion,
  ImportResultDTO,
  KnowledgeSearchHit,
  QuestionRow,
  QuestionDTO,
  QuestionView,
  QuizSetRequest,
  AnswerResponse,
  ErrorTypeCode,
  ProgressSummary,
  ProviderType,
  LlmChatRequest,
  LlmChatResponse
};

export const RUANKAO_BUDDY_SERVER_VERSION = "0.1.0";
export const RUANKAO_BUDDY_TOOLS_SCHEMA_VERSION = "1.0.0";

export interface OverviewExtension {
  plan?: Record<string, unknown> | null;
  hasProjectCard?: boolean;
  weakCaseTopics?: Array<{ key: string; name: string; avgScore: number; drills: number; status: string }>;
}

export type OverviewExtender = (now: Date) => OverviewExtension;

export function resolveRepoContentDirs(explicitContentRoot?: string): {
  contentRoot: string;
  papersDir: string;
  promptsDir: string;
  sampleBankDir: string;
  webDir: string;
  handbookDir: string;
} {
  const candidates = [
    explicitContentRoot,
    path.resolve(import.meta.dirname, "../../../content"),
    path.resolve(import.meta.dirname, "../../content"),
    // 买家交付包布局：<包>/engine/*.js + <包>/content|web|data
    path.resolve(import.meta.dirname, "../content"),
    path.resolve(process.cwd(), "content")
  ].filter((p): p is string => Boolean(p));

  const contentRoot = candidates.find((c) => fs.existsSync(c)) ?? candidates[0]!;
  const repoRoot = path.dirname(contentRoot);

  const webCandidates = [
    path.join(repoRoot, "web"),
    path.resolve(import.meta.dirname, "../../../web"),
    path.resolve(process.cwd(), "web")
  ];
  const webDir = webCandidates.find((c) => fs.existsSync(c)) ?? webCandidates[0]!;

  const handbookCandidates = [
    path.join(repoRoot, "data"),
    path.resolve(import.meta.dirname, "../../../data"),
    path.resolve(process.cwd(), "data")
  ];
  const handbookDir = handbookCandidates.find((c) => fs.existsSync(c)) ?? handbookCandidates[0]!;

  return {
    contentRoot,
    papersDir: path.join(contentRoot, "papers"),
    promptsDir: path.join(contentRoot, "prompts"),
    sampleBankDir: path.join(contentRoot, "sample-bank"),
    webDir,
    handbookDir
  };
}

export interface CreateCoreOptions {
  contentRoot?: string;
  notesDir?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

export function createRuankaoBuddyCore(ruankaoBuddyDb: RuankaoBuddyDb, options: CreateCoreOptions = {}) {
  const { sqlite } = ruankaoBuddyDb;
  const env = options.env ?? process.env;
  const dirs = resolveRepoContentDirs(options.contentRoot);

  const memory = new MemoryService(sqlite);
  const game = new GameService(sqlite);
  const territories = new TerritoryService(sqlite);
  const fiveElements = new FiveElementsService(sqlite);
  const priority = new PriorityService(sqlite);
  const questions = new QuestionService(sqlite);
  const quiz = new QuizService(sqlite, questions, priority, game, fiveElements);
  const kp = new KpService(sqlite, { papersDir: dirs.papersDir, notesDir: options.notesDir });
  const progress = new ProgressService(sqlite, ruankaoBuddyDb.backup);
  const simulations = new SimulationService(sqlite, questions);
  const domains = new DomainService(sqlite);
  const bookmarks = new BookmarkService(sqlite);
  const pastExam = new PastExamService(sqlite);
  const dashboard = new DashboardService(sqlite, env);

  const prompts = new PromptRegistry(dirs.promptsDir);
  const llm = new LlmRegistryService(sqlite, options.fetchImpl);
  const tutor = new TutorService(sqlite, llm, prompts);
  const diagnosis = new DiagnosisService(sqlite, llm, prompts);
  const plan = new PlanService(sqlite, diagnosis, llm, prompts);
  const materials = new StudyMaterialService(sqlite, llm, prompts);

  let overviewExtender: OverviewExtender | null = null;
  function setOverviewExtender(extender: OverviewExtender | null): void {
    overviewExtender = extender;
  }

  function renderBar(current: number, max: number, width = 10): string {
    const safeMax = max > 0 ? max : 100;
    const ratio = Math.max(0, Math.min(1, current / safeMax));
    const filled = Math.round(ratio * width);
    return "█".repeat(filled) + "░".repeat(Math.max(0, width - filled));
  }

  function formatRpgHudLine(now: Date = new Date()): string {
    const gs = game.getStateDTO(now);
    const bar = renderBar(gs.exp, gs.nextExp, 8);
    return `❤️ HP 100/100 | ✨ Lv.${gs.level} ${gs.title} [${bar}] ${gs.exp}/${gs.nextExp} EXP | 🔥 连击 ×${gs.currentCombo} | 📅 连胜 ${gs.loginStreak} 天 | 🪙 ${gs.gold}`;
  }

  function getOverview(now: Date = new Date(), baseUrl = "http://127.0.0.1:18080") {
    const gs = game.getStateDTO(now);
    const memStats = memory.getStats(now);
    const totRow = sqlite
      .prepare(
        "SELECT COUNT(*) AS total, SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) AS correct FROM answer_records"
      )
      .get() as { total: number; correct: number | null };
    const totalAnswered = totRow.total;
    const totalCorrect = totRow.correct ?? 0;
    const overallAccuracy = totalAnswered > 0 ? Math.round((totalCorrect * 1000.0) / totalAnswered) / 10.0 : 0.0;
    const topPriorities = priority.getPriorityList(now).slice(0, 3);
    const recentWrongCount = quiz.getRecentWrongAnswers(10).length;

    const examDateCfg = (env.APP_EXAM_DATE ?? "").trim() || `${now.getFullYear() + 1}-05-24`;
    const countdownDays = Math.max(0, daysBetween(formatLocalDate(now), examDateCfg));
    const cleanBase = baseUrl.replace(/\/+$/, "");

    let extra: OverviewExtension = {};
    if (overviewExtender) {
      try {
        extra = overviewExtender(now) ?? {};
      } catch {
        extra = {};
      }
    }

    return {
      serverVersion: RUANKAO_BUDDY_SERVER_VERSION,
      toolsSchemaVersion: RUANKAO_BUDDY_TOOLS_SCHEMA_VERSION,
      examDate: examDateCfg,
      countdownDays,
      hudLine: formatRpgHudLine(now),
      game: {
        level: gs.level,
        title: gs.title,
        exp: gs.exp,
        nextExp: gs.nextExp,
        gold: gs.gold,
        combo: gs.currentCombo,
        loginStreak: gs.loginStreak
      },
      accuracy: {
        totalAnswered,
        totalCorrect,
        overallAccuracyPct: overallAccuracy
      },
      dueReviewsCount: memStats.due,
      totalMemoryCards: memStats.total,
      recentWrongCount,
      topWeakDomains: topPriorities.map((p) => ({
        domainId: p.domainId,
        name: p.name,
        masteryPct: p.mastery,
        frequencyPct: p.frequency,
        recommend: p.recommend
      })),
      plan: extra.plan ?? null,
      hasProjectCard: extra.hasProjectCard ?? false,
      weakCaseTopics: extra.weakCaseTopics ?? [],
      webHallUrls: {
        home: `${cleanBase}/`,
        quiz: `${cleanBase}/#quiz`,
        memory: `${cleanBase}/#memory`,
        kpGraph: `${cleanBase}/#kp-graph`,
        essayInsight: `${cleanBase}/#essay-insight`,
        simulation: `${cleanBase}/#simulation`,
        battleReport: `${cleanBase}/embed/battle-report`
      }
    };
  }

  return {
    db: ruankaoBuddyDb,
    dirs,
    memory,
    game,
    territories,
    fiveElements,
    priority,
    questions,
    quiz,
    kp,
    progress,
    simulations,
    domains,
    bookmarks,
    pastExam,
    dashboard,
    prompts,
    llm,
    tutor,
    diagnosis,
    plan,
    materials,
    formatRpgHudLine,
    getOverview,
    setOverviewExtender,
    checkEssayCharLimits
  };
}

export {
  VALID_DOMAIN_NAMES,
  classifyQuestionDomain,
  convertPdfBufferToQuestions,
  extractPdfText,
  importStructuredQuestionsToDb,
  parseBatchImportText,
  parseQuestionsFromText,
  type PdfConvertResult,
  type PdfParsedQuestion
};

export type RuankaoBuddyCore = ReturnType<typeof createRuankaoBuddyCore>;
