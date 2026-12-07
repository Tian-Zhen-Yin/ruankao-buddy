import fs from "node:fs";
import path from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import {
  buildBattleReportRadarOption,
  buildFreqHeatmapOption,
  buildKpGraphOption,
  renderBattleReportHtmlFragment,
  renderEmbedViewHtml,
  renderKpCardHtmlFragment
} from "@ruankao-buddy/charts";
import {
  HttpStatusError,
  LlmUnavailableError,
  RUANKAO_BUDDY_SERVER_VERSION,
  convertPdfBufferToQuestions,
  formatLocalDateTime,
  importStructuredQuestionsToDb,
  parseBatchImportText,
  type PdfParsedQuestion,
  type RuankaoBuddyCore
} from "@ruankao-buddy/core";
import { Hono } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export interface HealthPayload {
  status: "ok";
  app: "ruankao-buddy";
  version: string;
}

export function getHealthPayload(): HealthPayload {
  return {
    status: "ok",
    app: "ruankao-buddy",
    version: RUANKAO_BUDDY_SERVER_VERSION
  };
}

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".md": "text/markdown; charset=utf-8"
};

function safeResolveUnder(baseDir: string, relPath: string): string | null {
  const clean = relPath.replace(/^\/+/, "");
  const resolved = path.resolve(baseDir, clean);
  const normBase = path.resolve(baseDir);
  if (resolved !== normBase && !resolved.startsWith(normBase + path.sep)) {
    return null;
  }
  return resolved;
}

export interface CapabilitiesPayload {
  edition: "community" | "pro";
  version: string;
  examPacks: string[];
  questionBank: {
    tier: "starter" | "full";
    questionCount: number;
  };
  features: {
    essayCharCheck: boolean;
    essayWorkspace: boolean;
    essayGrading: boolean;
    caseDrills: boolean;
    elasticPlan: boolean;
    agentMcpPro: boolean;
  };
  upgradeUrl: string;
}

export function buildCommunityCapabilities(core: RuankaoBuddyCore): CapabilitiesPayload {
  const row = core.db.sqlite.prepare("SELECT COUNT(*) AS c FROM questions").get() as { c: number };
  return {
    edition: "community",
    version: RUANKAO_BUDDY_SERVER_VERSION,
    examPacks: ["sys-arch"],
    questionBank: {
      tier: "starter",
      questionCount: row.c
    },
    features: {
      essayCharCheck: true,
      essayWorkspace: false,
      essayGrading: false,
      caseDrills: false,
      elasticPlan: false,
      agentMcpPro: false
    },
    upgradeUrl: "https://tian-zhen-yin.github.io/ruankao-buddy/#pro-upgrade"
  };
}

export interface CreateServerAppOptions {
  uploadsDir?: string;
  mcpFetchHandler?: (req: Request) => Promise<Response>;
  registerExtraRoutes?: (app: Hono) => void;
  capabilitiesProvider?: () => CapabilitiesPayload;
}

const ALLOWED_FLAG_TYPES = new Set([
  "INCOMPLETE_STEM",
  "MISSING_IMAGE",
  "BROKEN_OPTIONS",
  "WRONG_ANSWER",
  "MISSING_ANALYSIS",
  "OTHER"
]);

export function createRuankaoBuddyApp(core: RuankaoBuddyCore, options: CreateServerAppOptions = {}): Hono {
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof LlmUnavailableError) {
      return c.json(
        {
          code: "LLM_UNAVAILABLE",
          reason: err.reasonCode,
          message: err.message
        },
        503
      );
    }
    if (err instanceof HttpStatusError) {
      return c.json(
        {
          code: err.statusText,
          message: err.message
        },
        err.status as ContentfulStatusCode
      );
    }
    return c.json(
      {
        code: "INTERNAL_ERROR",
        message: err instanceof Error ? err.message : "服务器内部错误"
      },
      500
    );
  });

  app.get("/health", (c) => c.json(getHealthPayload()));
  app.get("/api/capabilities", (c) =>
    c.json(options.capabilitiesProvider ? options.capabilitiesProvider() : buildCommunityCapabilities(core))
  );
  app.post("/api/tools/char-limit", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { abstractText?: string; bodyText?: string };
    return c.json(
      core.checkEssayCharLimits({
        abstractText: String(body.abstractText ?? ""),
        bodyText: String(body.bodyText ?? "")
      })
    );
  });

  if (options.mcpFetchHandler) {
    app.all("/mcp", (c) => options.mcpFetchHandler!(c.req.raw));
  }

  /* ==================== Dashboard & Config ==================== */
  app.get("/api/config", (c) => c.json({ code: 200, data: core.dashboard.getConfig(), message: "ok" }));
  app.get("/api/dashboard", (c) => c.json({ code: 200, data: core.dashboard.getDashboard(), message: "ok" }));
  app.get("/api/dashboard/trend", (c) => {
    const rawDays = Number(c.req.query("days") || 7);
    const days = Number.isFinite(rawDays) && rawDays >= 1 && rawDays <= 90 ? Math.floor(rawDays) : 7;
    return c.json({ code: 200, data: core.dashboard.getTrend(days), message: "ok" });
  });

  /* ==================== Domains & Territories ==================== */
  app.get("/api/domains", (c) => c.json({ code: 200, data: core.domains.getAllDomains(), message: "ok" }));
  app.put("/api/domains/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const body = await c.req.json();
    return c.json({ code: 200, data: core.domains.updateDomain(id, body), message: "ok" });
  });
  app.get("/api/territories", (c) => c.json(core.territories.getMap()));

  /* ==================== Five Elements ==================== */
  app.get("/api/profile/five-elements", (c) => {
    const profile = core.fiveElements.getProfileAsMap();
    const ov = core.getOverview();
    return c.json({
      ...profile,
      totalAnswered: ov.accuracy.totalAnswered,
      overallAccuracyPct: ov.accuracy.overallAccuracyPct,
      currentCombo: ov.game.combo
    });
  });
  app.post("/api/profile/five-elements/decay", (c) => c.json({ message: "Decay triggered" }));

  /* ==================== Game ==================== */
  app.get("/api/game/state", (c) => c.json(core.game.getStateDTO()));
  app.get("/api/game/achievements", (c) => c.json(core.game.getAchievements()));
  app.post("/api/game/daily-challenge", (c) => {
    const gs = core.game.getOrCreate();
    if (gs.daily_challenges_used >= 3) {
      return c.json({ error: "today limit reached" }, 400);
    }
    const questions = core.questions.getQuestions(null, null, null).slice(0, 20);
    return c.json({ questions, timeLimit: 600 });
  });
  app.post("/api/game/daily-challenge/result", async (c) => {
    const body = (await c.req.json()) as { answers?: Array<{ questionId: number; userAnswer: string }> };
    const answers = body.answers ?? [];
    let correct = 0;
    for (const a of answers) {
      const q = core.db.sqlite.prepare("SELECT answer FROM questions WHERE id = ?").get(a.questionId) as
        | { answer: string | null }
        | undefined;
      if (q?.answer && q.answer.trim().toUpperCase() === (a.userAnswer ?? "").trim().toUpperCase()) {
        correct++;
      }
    }
    const gameDelta = core.game.onChallengeResult(correct, answers.length);
    const gold =
      answers.length > 0
        ? correct / answers.length >= 1
          ? 50
          : correct / answers.length >= 0.9
            ? 30
            : correct / answers.length >= 0.7
              ? 20
              : correct / answers.length >= 0.5
                ? 10
                : 0
        : 0;
    return c.json({ correct, total: answers.length, gold, gameDelta });
  });
  app.post("/api/game/boss/:domainId", (c) => {
    const domainId = Number(c.req.param("domainId"));
    const gs = core.game.getOrCreate();
    if (gs.gold < 30) return c.json({ error: "not enough gold" }, 400);
    if (!core.territories.tryBossBattle(domainId)) return c.json({ error: "boss not unlocked" }, 400);
    const questions = core.questions.getQuestions(domainId, null, null).slice(0, 10);
    return c.json({ questions, timeLimit: 300 });
  });
  app.post("/api/game/boss/:domainId/result", async (c) => {
    const domainId = Number(c.req.param("domainId"));
    const body = (await c.req.json()) as { answers?: Array<{ questionId: number; userAnswer: string }> };
    const answers = body.answers ?? [];
    const allCorrect =
      answers.length > 0 &&
      answers.every((a) => {
        const q = core.db.sqlite.prepare("SELECT answer FROM questions WHERE id = ?").get(a.questionId) as
          | { answer: string | null }
          | undefined;
        return Boolean(q?.answer && q.answer.trim().toUpperCase() === (a.userAnswer ?? "").trim().toUpperCase());
      });
    if (allCorrect) {
      core.territories.defeatBoss(domainId);
      const gameDelta = core.game.onBossVictory();
      return c.json({ victory: true, gameDelta });
    }
    core.game.deductBossCost();
    return c.json({ victory: false });
  });

  /* ==================== Knowledge Points ==================== */
  app.get("/api/kp/tree", (c) => c.json(core.kp.getTree()));
  app.get("/api/kp/edges", (c) => c.json(core.kp.getEdges()));
  app.get("/api/kp/:id", (c) => {
    const id = Number(c.req.param("id"));
    return c.json(core.kp.getDetail(id));
  });

  /* ==================== Questions & Quiz ==================== */
  app.get("/api/questions/modules", (c) => c.json(core.questions.getModuleStats()));
  app.get("/api/questions/count", (c) => {
    const domainId = Number(c.req.query("domainId"));
    return c.json({ code: 200, data: { domainId, count: core.questions.countByDomain(domainId) }, message: "ok" });
  });
  app.get("/api/questions/flagged", (c) => {
    const rows = core.db.sqlite
      .prepare(
        `SELECT q.id, q.stem, d.name AS domain_name, q.flag_type, q.flag_note, q.flagged_at
         FROM questions q LEFT JOIN domains d ON q.domain_id = d.id
         WHERE q.flag_type IS NOT NULL ORDER BY q.id ASC`
      )
      .all() as Array<{
      id: number;
      stem: string;
      domain_name: string | null;
      flag_type: string;
      flag_note: string | null;
      flagged_at: string | null;
    }>;
    const data = rows.map((q) => ({
      id: q.id,
      stem: q.stem.length > 80 ? q.stem.slice(0, 80) + "…" : q.stem,
      domainName: q.domain_name,
      flagType: q.flag_type,
      flagNote: q.flag_note,
      flaggedAt: q.flagged_at
    }));
    return c.json({ code: 200, data, message: "ok" });
  });
  app.get("/api/questions", (c) => {
    const domainIdRaw = c.req.query("domainId");
    const countRaw = c.req.query("count");
    const source = c.req.query("source") ?? null;
    const domainId = domainIdRaw != null && domainIdRaw !== "" ? Number(domainIdRaw) : null;
    const count = domainId !== null ? (countRaw != null && countRaw !== "" ? Number(countRaw) : 10) : null;
    return c.json({ code: 200, data: core.questions.getQuestions(domainId, count, source), message: "ok" });
  });
  app.post("/api/questions", async (c) => {
    const body = (await c.req.json()) as Record<string, unknown>;
    const rawType = String(body.type ?? "MCQ");
    const type = rawType === "CASE" || rawType === "ESSAY" ? rawType : "MCQ";
    const domainId = body.domainId != null ? Number(body.domainId) : null;
    const res = core.db.sqlite
      .prepare(
        `INSERT INTO questions (source, subject, question_type, domain_id, stem, options_json, answer, analysis)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(body.source ?? "MANUAL"),
        String(body.subject ?? "综合知识"),
        type,
        domainId,
        String(body.stem ?? ""),
        body.optionsJson != null ? String(body.optionsJson) : null,
        body.answer != null ? String(body.answer) : null,
        String(body.analysis ?? "")
      );
    return c.json({ code: 200, data: { id: Number(res.lastInsertRowid) }, message: "created" });
  });
  app.put("/api/questions/:id", async (c) => {
    const id = Number(c.req.param("id"));
    const existing = core.db.sqlite.prepare("SELECT * FROM questions WHERE id = ?").get(id) as
      | { options_json: string | null; answer: string | null; analysis: string | null; image_url: string | null }
      | undefined;
    if (!existing) throw new Error(`Question not found: ${id}`);
    const body = (await c.req.json()) as Record<string, string>;
    core.db.sqlite
      .prepare("UPDATE questions SET options_json = ?, answer = ?, analysis = ?, image_url = ? WHERE id = ?")
      .run(
        "optionsJson" in body ? body.optionsJson ?? null : existing.options_json,
        "answer" in body ? body.answer ?? null : existing.answer,
        body.analysis ?? existing.analysis,
        "imageUrl" in body ? body.imageUrl ?? null : existing.image_url,
        id
      );
    return c.json({ code: 200, message: "ok" });
  });
  app.delete("/api/questions/:id", (c) => {
    const id = Number(c.req.param("id"));
    core.db.sqlite.prepare("DELETE FROM questions WHERE id = ?").run(id);
    return c.json({ code: 200, message: "deleted" });
  });
  app.post("/api/questions/import/markdown", async (c) => {
    const body = (await c.req.json()) as { path: string };
    return c.json({ code: 200, data: core.questions.importMarkdown(body.path), message: "import complete" });
  });
  app.post("/api/questions/convert/pdf", async (c) => {
    const formData = await c.req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return c.json({ code: "400 BAD_REQUEST", message: "请上传 PDF 文件（字段名 file）" }, 400);
    }
    const useAi = String(formData.get("useAi") ?? "").toLowerCase() === "true";
    const buf = Buffer.from(await file.arrayBuffer());
    const result = await convertPdfBufferToQuestions(buf, {
      filename: file.name || "upload.pdf",
      useAi,
      llm: core.llm,
      db: core.db.sqlite
    });
    return c.json({
      code: 200,
      data: {
        ...result,
        count: result.questions.length
      },
      message: "convert complete"
    });
  });
  app.post("/api/questions/import/pdf", async (c) => {
    const formData = await c.req.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      return c.json({ code: "400 BAD_REQUEST", message: "请上传 PDF 文件（字段名 file）" }, 400);
    }
    const useAi = String(formData.get("useAi") ?? "").toLowerCase() === "true";
    const dryRun = String(formData.get("dryRun") ?? "").toLowerCase() === "true";
    const buf = Buffer.from(await file.arrayBuffer());
    const converted = await convertPdfBufferToQuestions(buf, {
      filename: file.name || "upload.pdf",
      useAi,
      llm: core.llm,
      db: core.db.sqlite
    });
    const imported = importStructuredQuestionsToDb(core.db.sqlite, converted.questions, dryRun);
    return c.json({
      code: 200,
      data: {
        ...imported,
        mode: converted.mode,
        totalPages: converted.totalPages,
        warnings: converted.warnings
      },
      message: "import complete"
    });
  });
  app.post("/api/questions/import/batch", async (c) => {
    const body = (await c.req.json()) as {
      questions?: PdfParsedQuestion[];
      text?: string;
      filename?: string;
      dryRun?: boolean;
    };
    const items = Array.isArray(body.questions)
      ? body.questions
      : parseBatchImportText(body.text ?? "", body.filename ?? "batch-import.txt");
    if (items.length === 0) {
      return c.json({ code: "400 BAD_REQUEST", message: "未解析出有效题目，请检查 JSON / JSONL / Markdown 格式" }, 400);
    }
    const res = importStructuredQuestionsToDb(core.db.sqlite, items, Boolean(body.dryRun));
    return c.json({ code: 200, data: res, message: "batch import complete" });
  });
  app.post("/api/questions/:id/flag", async (c) => {
    const id = Number(c.req.param("id"));
    const body = (await c.req.json()) as { type?: string; note?: string };
    const t = body.type && ALLOWED_FLAG_TYPES.has(body.type) ? body.type : "OTHER";
    core.db.sqlite
      .prepare("UPDATE questions SET flag_type = ?, flag_note = ?, flagged_at = ? WHERE id = ?")
      .run(t, body.note ?? "", formatLocalDateTime(), id);
    return c.json({ code: 200, message: "flagged" });
  });
  app.delete("/api/questions/:id/flag", (c) => {
    const id = Number(c.req.param("id"));
    core.db.sqlite
      .prepare("UPDATE questions SET flag_type = NULL, flag_note = NULL, flagged_at = NULL WHERE id = ?")
      .run(id);
    return c.json({ code: 200, message: "unflagged" });
  });

  app.post("/api/quiz/set", async (c) => {
    const req = await c.req.json();
    const rows = core.quiz.buildPracticeSet(req);
    const dtos = rows.map((r) => core.questions.toDTOPublic(r));
    core.questions.annotateAnsweredStatus(dtos);
    return c.json(dtos);
  });
  app.post("/api/quiz/answer", async (c) => {
    const req = (await c.req.json()) as { questionId: number; userAnswer: string };
    return c.json(core.quiz.gradeAnswer(Number(req.questionId), req.userAnswer ?? ""));
  });
  app.get("/api/quiz/case-summary", (c) => c.json(core.quiz.caseSummary()));
  app.get("/api/quiz/variants/:id", (c) => {
    const id = Number(c.req.param("id"));
    const count = Number(c.req.query("count") ?? "3");
    const dtos = core.quiz.findVariants(id, count).map((r) => core.questions.toDTOPublic(r));
    core.questions.annotateAnsweredStatus(dtos);
    return c.json(dtos);
  });

  /* ==================== Bookmarks ==================== */
  app.get("/api/bookmarks", (c) => c.json(core.bookmarks.getAll()));
  app.post("/api/bookmarks/:questionId", (c) => c.json(core.bookmarks.toggle(Number(c.req.param("questionId")))));

  /* ==================== Memory (SM-2) ==================== */
  app.get("/api/memory/cards", (c) => c.json(core.memory.getAllCards()));
  app.get("/api/memory/due", (c) => c.json(core.memory.getDueCards(Number(c.req.query("count") ?? "20"))));
  app.get("/api/memory/stats", (c) => c.json(core.memory.getStats()));
  app.post("/api/memory/cards", async (c) => {
    const body = (await c.req.json()) as { question: string; answer: string };
    return c.json(core.memory.createCard(body.question ?? "", body.answer ?? ""));
  });
  app.post("/api/memory/cards/:id/review", async (c) => {
    const id = Number(c.req.param("id"));
    const body = (await c.req.json()) as { quality: number };
    return c.json(core.memory.reviewCard(id, Number(body.quality ?? 3)));
  });
  app.delete("/api/memory/cards/:id", (c) => {
    core.memory.deleteCard(Number(c.req.param("id")));
    return c.json({ deleted: true });
  });

  /* ==================== Stats & Priority ==================== */
  app.get("/api/stats/domain-frequency", (c) => c.json(core.priority.getDomainFrequency()));
  app.get("/api/stats/priority", (c) => c.json(core.priority.getPriorityList()));
  app.get("/api/stats/recommended-domain", (c) => c.json({ domainId: core.priority.getRecommendedDomainId() }));
  app.get("/api/stats/kp-mastery", (c) => c.json(core.priority.getKpMastery()));

  /* ==================== Progress Export / Import ==================== */
  app.get("/api/progress/export", (c) => c.json(core.progress.exportProgress()));
  app.post("/api/progress/import/preview", async (c) => {
    const payload = await c.req.json();
    return c.json(core.progress.previewImport(payload));
  });
  app.post("/api/progress/import/apply", async (c) => {
    const payload = await c.req.json();
    core.progress.applyImport(payload);
    return c.json({ success: "true" });
  });
  app.get("/api/progress/diagnosis", (c) => c.json(core.progress.generateStaticDiagnosis()));

  /* ==================== Past Exams ==================== */
  app.get("/api/past-exam/papers", (c) => c.json(core.pastExam.getPapers()));
  app.get("/api/past-exam/papers/:id/questions", (c) =>
    c.json(core.pastExam.getPaperQuestions(Number(c.req.param("id"))))
  );
  app.get("/api/past-exam/questions/:id", (c) =>
    c.json(core.pastExam.getQuestionDetail(Number(c.req.param("id"))))
  );

  /* ==================== Simulations ==================== */
  app.get("/api/simulations", (c) => c.json(core.simulations.getAllSimulations()));
  app.get("/api/simulations/meta", (c) => c.json(core.simulations.getBankReadiness()));
  app.post("/api/simulations/start", (c) => c.json(core.simulations.startSimulation()));
  app.post("/api/simulations/submit", async (c) => c.json(core.simulations.submitSimulation(await c.req.json())));
  app.post("/api/simulations/:id/submit-section", async (c) => {
    const id = Number(c.req.param("id"));
    const body = (await c.req.json()) as { section: string; answers?: Array<Record<string, unknown>> };
    return c.json(core.simulations.submitSection(id, body.section, body.answers ?? []));
  });

  /* ==================== LLM Settings, Tutor, Diagnosis, Plan ==================== */
  app.get("/api/llm/settings", (c) => c.json({ code: 200, data: core.llm.listSettings(), message: "ok" }));
  app.post("/api/llm/settings", async (c) => {
    const saved = core.llm.createConfig(await c.req.json());
    return c.json({ code: 200, data: saved, message: "ok" });
  });
  app.put("/api/llm/settings/active/:id", (c) => {
    const saved = core.llm.setActive(Number(c.req.param("id")));
    return c.json({ code: 200, data: saved, message: "ok" });
  });
  app.put("/api/llm/settings/:id", async (c) => {
    const saved = core.llm.updateConfig(Number(c.req.param("id")), await c.req.json());
    return c.json({ code: 200, data: saved, message: "ok" });
  });
  app.delete("/api/llm/settings/:id", (c) => {
    core.llm.deleteConfig(Number(c.req.param("id")));
    return c.json({ code: 200, data: true, message: "ok" });
  });
  app.post("/api/llm/settings/:id/test", async (c) => {
    let modelOverride: string | undefined;
    try {
      const body = (await c.req.json()) as { model?: string };
      if (body && typeof body.model === "string") modelOverride = body.model;
    } catch {
      // empty body is valid
    }
    const res = await core.llm.testConnection(Number(c.req.param("id")), modelOverride);
    return c.json({ code: 200, data: res, message: "ok" });
  });
  app.post("/api/llm/models/fetch", async (c) => {
    const body = (await c.req.json()) as {
      id?: number;
      provider?: "ARK" | "ZHIPU" | "DEEPSEEK" | "OPENAI_COMPAT" | "MOCK";
      baseUrl?: string;
      apiKey?: string;
      apiFormat?: string;
    };
    const res = await core.llm.fetchRemoteModels(body);
    return c.json({ code: 200, data: res, message: "ok" });
  });

  app.post("/api/tutor/explain", async (c) => {
    const body = (await c.req.json()) as { answerRecordId?: number; force?: boolean };
    if (body.answerRecordId == null) {
      throw new HttpStatusError(400, "answerRecordId 不能为空");
    }
    return c.json(await core.tutor.explain(Number(body.answerRecordId), { force: Boolean(body.force) }));
  });

  app.get("/api/diagnosis/latest", (c) => c.json(core.diagnosis.getLatest()));
  app.get("/api/diagnosis/history", (c) => c.json(core.diagnosis.getHistory()));
  app.post("/api/diagnosis/generate", async (c) => c.json(await core.diagnosis.generate()));

  app.get("/api/plan/current", (c) => c.json(core.plan.getCurrentPlan()));
  app.post("/api/plan/generate", async (c) => c.json(await core.plan.generate()));
  app.patch("/api/plan/task/:id/toggle", (c) => c.json(core.plan.toggleTask(Number(c.req.param("id")))));
  app.get("/api/plan/material/:taskId", (c) => {
    const m = core.materials.getMaterial(Number(c.req.param("taskId")));
    if (!m) return c.body(null, 404);
    return c.json(m);
  });
  app.post("/api/plan/material/:taskId", async (c) =>
    c.json(await core.materials.generateMaterial(Number(c.req.param("taskId"))))
  );

  /* ==================== Optional Extension Routes (e.g. Pro Plugin) ==================== */
  if (options.registerExtraRoutes) {
    options.registerExtraRoutes(app);
  }

  /* ==================== L2 Embed Views ==================== */
  app.get("/embed/:view", (c) => {
    const view = c.req.param("view");
    if (view === "kp-graph") {
      const focusParam = c.req.query("focus");
      const { nodes } = core.kp.getTree();
      const { edges } = core.kp.getEdges();
      let focusId: number | null = null;
      if (focusParam) {
        if (/^\d+$/.test(focusParam)) focusId = Number(focusParam);
        else {
          const hit = nodes.find((n) => n.name.includes(focusParam));
          if (hit) focusId = hit.id;
        }
      }
      const option = buildKpGraphOption({
        nodes,
        edges: edges as Array<{ src: number; dst: number; kind: string; weight: number; note?: string }>,
        focusId
      });
      const html = renderEmbedViewHtml({
        view: "kp-graph",
        title: focusId ? `知识图谱（聚焦 #${focusId}）` : "架构师核心考点知识图谱",
        echartOption: option as Record<string, unknown>,
        promptHint: "结合我的知识图谱薄弱点出 5 道练习题"
      });
      return c.html(html);
    }

    if (view === "freq-heatmap") {
      const domains = core.priority.getDomainFrequency();
      const option = buildFreqHeatmapOption(domains);
      const html = renderEmbedViewHtml({
        view: "freq-heatmap",
        title: "知识域历年考频热力图",
        echartOption: option as Record<string, unknown>,
        promptHint: "按考频最高的 Top3 知识域给我制定冲刺刷题清单"
      });
      return c.html(html);
    }

    if (view === "kp-card") {
      const kpId = Number(c.req.query("kpId") ?? "302");
      const detail = core.kp.getDetail(kpId);
      const cardData = {
        id: detail.id,
        name: detail.name,
        freq: detail.freq,
        questionCount: detail.questionCount,
        essence: detail.essence,
        years: detail.years,
        children: detail.children,
        related: detail.related as Array<{ id: number; name: string; weight: number; note?: string }>,
        questions: detail.questions as Array<{
          id: number;
          type: string | null;
          subject: string;
          examYear: string | null;
          stem: string;
        }>
      };
      const html = renderEmbedViewHtml({
        view: "kp-card",
        title: `知识点卡 · ${detail.name}`,
        cardHtml: renderKpCardHtmlFragment(cardData),
        promptHint: `针对考点「${detail.name}」出 3 道题并对比易混概念`
      });
      return c.html(html);
    }

    if (view === "battle-report") {
      const urlObj = new URL(c.req.url);
      const base = `${urlObj.protocol}//${urlObj.host}`;
      const ov = core.getOverview(new Date(), base);
      const fe = core.fiveElements.getProfileAsMap();
      const reportInput = {
        hudLine: ov.hudLine,
        countdownDays: ov.countdownDays,
        level: ov.game.level,
        title: ov.game.title,
        exp: ov.game.exp,
        nextExp: ov.game.nextExp,
        gold: ov.game.gold,
        loginStreak: ov.game.loginStreak,
        totalAnswered: ov.accuracy.totalAnswered,
        overallAccuracyPct: ov.accuracy.overallAccuracyPct,
        dueReviewsCount: ov.dueReviewsCount,
        recentWrongCount: ov.recentWrongCount,
        fiveElements: {
          metal: fe.metal.value,
          wood: fe.wood.value,
          water: fe.water.value,
          fire: fe.fire.value,
          earth: fe.earth.value
        },
        topWeakDomains: ov.topWeakDomains,
        webHallBaseUrl: base
      };
      const html = renderEmbedViewHtml({
        view: "battle-report",
        title: "冒险者备考战报与五行雷达",
        cardHtml: renderBattleReportHtmlFragment(reportInput),
        echartOption: buildBattleReportRadarOption(reportInput.fiveElements) as Record<string, unknown>,
        promptHint: "复盘我最近的错题并给我今天 30 分钟冲刺任务"
      });
      return c.html(html);
    }

    return c.text(`Unknown view: ${view}`, 404);
  });

  /* ==================== Static Assets (web/, handbook data/*.html, uploads/) ==================== */
  app.get("/*", (c) => {
    const reqPath = c.req.path === "/" ? "/index.html" : c.req.path;

    if (reqPath.startsWith("/uploads/") && options.uploadsDir) {
      const file = safeResolveUnder(options.uploadsDir, reqPath.slice("/uploads/".length));
      if (file && fs.existsSync(file) && fs.statSync(file).isFile()) {
        const ext = path.extname(file).toLowerCase();
        return new Response(fs.readFileSync(file), {
          headers: { "Content-Type": MIME_BY_EXT[ext] ?? "application/octet-stream" }
        });
      }
    }

    for (const rootDir of [core.dirs.webDir, core.dirs.handbookDir]) {
      if (!rootDir || !fs.existsSync(rootDir)) continue;
      const file = safeResolveUnder(rootDir, reqPath);
      if (file && fs.existsSync(file) && fs.statSync(file).isFile()) {
        const ext = path.extname(file).toLowerCase();
        const headers: Record<string, string> = {
          "Content-Type": MIME_BY_EXT[ext] ?? "application/octet-stream"
        };
        if (ext === ".html" || ext === ".js" || ext === ".css") {
          headers["Cache-Control"] = "no-cache, no-store, must-revalidate";
        }
        return new Response(fs.readFileSync(file), { headers });
      }
    }

    return c.notFound();
  });

  return app;
}

export interface RunningHttpServer {
  server: ServerType;
  port: number;
  hostname: string;
  close: () => Promise<void>;
}

export function startRuankaoBuddyHttpServer(
  app: Hono,
  options: { port?: number; hostname?: string } = {}
): Promise<RunningHttpServer> {
  const hostname = options.hostname ?? "127.0.0.1";
  const port = options.port ?? 18080;

  return new Promise((resolve, reject) => {
    const server = serve(
      {
        fetch: app.fetch,
        hostname,
        port
      },
      (info) => {
        resolve({
          server,
          port: info.port,
          hostname,
          close: () =>
            new Promise<void>((res, rej) => {
              server.close((err) => (err ? rej(err) : res()));
            })
        });
      }
    );
    server.once("error", (err) => reject(err));
  });
}
