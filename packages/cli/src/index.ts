import fs from "node:fs";
import path from "node:path";
import {
  RUANKAO_BUDDY_SERVER_VERSION,
  importMarkdownQuestionsToDb,
  parseMarkdownPath
} from "@ruankao-buddy/core";
import { createRuankaoBuddyDb, ensureRuankaoBuddyDirs, resolveRuankaoBuddyPaths, type RuankaoBuddyPaths } from "@ruankao-buddy/db";
import { getHealthPayload, startRuankaoBuddyHttpServer, type RunningHttpServer } from "@ruankao-buddy/server";
import {
  createEditionApp,
  createEditionCore,
  createMcpHttpFetchHandler,
  getMcpManifestInfo,
  getOrCreateMcpToken,
  redirectConsoleToStderr,
  startMcpStdioServer,
  type EditionCore
} from "./edition.js";

export type SupportedHost = "qoder" | "trae" | "zcode" | "workbuddy";

export function checkNodeVersion(versionStr = process.versions.node): { ok: boolean; message?: string } {
  const [maj, min] = versionStr.split(".").map((n) => Number(n));
  if ((maj ?? 0) > 24 || ((maj ?? 0) === 24 && (min ?? 0) >= 15)) {
    return { ok: true };
  }
  return {
    ok: false,
    message: `当前 Node.js 版本为 v${versionStr}，ruankao-buddy 需要 Node.js >= 24.15（内置 node:sqlite 支持）。请升级至 Node 24 LTS 或 26 LTS。`
  };
}

export async function probeRuankaoBuddyHttp(port: number): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 600);
    const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return false;
    const data = (await res.json()) as { app?: string; status?: string };
    return data?.app === "ruankao-buddy" && data?.status === "ok";
  } catch {
    return false;
  }
}

export interface HttpCoordinatorHandle {
  getPort: () => number;
  getBaseUrl: () => string;
  isOwner: () => boolean;
  stop: () => Promise<void>;
}

/**
 * First-comer binds 127.0.0.1:<port> (default 18080, auto-incrementing if occupied by non-ruankao-buddy);
 * subsequent processes reuse existing ruankao-buddy HTTP server and monitor every 30s to take over if needed.
 */
export async function acquireOrReuseHttpServer(
  core: EditionCore,
  paths: RuankaoBuddyPaths,
  options: { preferredPort?: number; takeoverIntervalMs?: number } = {}
): Promise<HttpCoordinatorHandle> {
  ensureRuankaoBuddyDirs(paths);
  const token = getOrCreateMcpToken(paths.tokenPath);
  const basePort = options.preferredPort ?? Number(process.env.RUANKAO_BUDDY_PORT || 18080);

  let activePort = basePort;
  let ownedServer: RunningHttpServer | null = null;
  let monitorTimer: NodeJS.Timeout | null = null;

  const tryBindOrReuse = async (): Promise<void> => {
    // 1. Check runtime.json first
    if (fs.existsSync(paths.runtimeJsonPath)) {
      try {
        const rt = JSON.parse(fs.readFileSync(paths.runtimeJsonPath, "utf8")) as { port?: number };
        if (rt.port && (await probeRuankaoBuddyHttp(rt.port))) {
          activePort = rt.port;
          return;
        }
      } catch {
        // ignore stale runtime.json
      }
    }

    // 2. Scan up to 10 candidate ports
    for (let offset = 0; offset < 10; offset++) {
      const candidate = basePort + offset;
      if (await probeRuankaoBuddyHttp(candidate)) {
        activePort = candidate;
        return;
      }
      try {
        const mcpHandler = createMcpHttpFetchHandler(core, {
          expectedToken: token,
          getHttpBaseUrl: () => `http://127.0.0.1:${activePort}`
        });
        const app = createEditionApp(core, {
          uploadsDir: paths.uploadsDir,
          mcpFetchHandler: mcpHandler
        });
        ownedServer = await startRuankaoBuddyHttpServer(app, { port: candidate, hostname: "127.0.0.1" });
        activePort = ownedServer.port;
        fs.writeFileSync(
          paths.runtimeJsonPath,
          JSON.stringify(
            {
              port: activePort,
              pid: process.pid,
              version: RUANKAO_BUDDY_SERVER_VERSION,
              startedAt: new Date().toISOString()
            },
            null,
            2
          ) + "\n",
          "utf8"
        );
        return;
      } catch {
        // Port occupied by another non-ruankao-buddy process -> try next port
      }
    }
  };

  await tryBindOrReuse();

  // If we reused another process's HTTP server, monitor periodically to take over if it exits
  const intervalMs = options.takeoverIntervalMs ?? 30_000;
  if (!ownedServer && intervalMs > 0) {
    monitorTimer = setInterval(async () => {
      if (ownedServer) return;
      const alive = await probeRuankaoBuddyHttp(activePort);
      if (!alive) {
        await tryBindOrReuse();
      }
    }, intervalMs);
    monitorTimer.unref();
  }

  return {
    getPort: () => activePort,
    getBaseUrl: () => `http://127.0.0.1:${activePort}`,
    isOwner: () => ownedServer !== null,
    stop: async () => {
      if (monitorTimer) {
        clearInterval(monitorTimer);
        monitorTimer = null;
      }
      if (ownedServer) {
        await ownedServer.close();
        ownedServer = null;
      }
    }
  };
}

export async function runDoctor(env: NodeJS.ProcessEnv = process.env) {
  const nodeCheck = checkNodeVersion();
  const paths = resolveRuankaoBuddyPaths(env);
  ensureRuankaoBuddyDirs(paths);
  const token = getOrCreateMcpToken(paths.tokenPath);
  const db = createRuankaoBuddyDb({ env });
  const core = createEditionCore(db, { env, notesDir: paths.notesDir });

  let runtimePort: number | null = null;
  let httpAlive = false;
  if (fs.existsSync(paths.runtimeJsonPath)) {
    try {
      const rt = JSON.parse(fs.readFileSync(paths.runtimeJsonPath, "utf8")) as { port?: number };
      if (rt.port) {
        runtimePort = rt.port;
        httpAlive = await probeRuankaoBuddyHttp(rt.port);
      }
    } catch {
      // ignore
    }
  }

  const questionCount = (db.sqlite.prepare("SELECT COUNT(*) AS c FROM questions").get() as { c: number }).c;
  const kpCount = (db.sqlite.prepare("SELECT COUNT(*) AS c FROM kp_nodes").get() as { c: number }).c;
  const overview = core.getOverview();
  db.close();

  return {
    ok: nodeCheck.ok,
    nodeVersion: process.version,
    nodeCheck,
    paths,
    tokenMasked: `${token.slice(0, 6)}••••${token.slice(-4)}`,
    database: {
      questionCount,
      kpCount,
      level: overview.game.level,
      totalAnswered: overview.accuracy.totalAnswered
    },
    httpServer: {
      runtimePort,
      alive: httpAlive
    },
    health: getHealthPayload(),
    mcp: getMcpManifestInfo()
  };
}

export function runImportCommand(
  targetPath: string,
  options: { dryRun?: boolean; env?: NodeJS.ProcessEnv } = {}
) {
  const env = options.env ?? process.env;
  const paths = resolveRuankaoBuddyPaths(env);
  ensureRuankaoBuddyDirs(paths);
  const db = createRuankaoBuddyDb({ env });
  const core = createEditionCore(db, { env, notesDir: paths.notesDir });

  try {
    const resolved = path.resolve(targetPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`导入路径不存在: ${resolved}`);
    }

    const stat = fs.statSync(resolved);
    if (stat.isFile() && resolved.endsWith(".json")) {
      const payload = JSON.parse(fs.readFileSync(resolved, "utf8")) as Record<string, unknown>;
      const res = core.progress.applyImport(payload, { dryRun: options.dryRun });
      return { kind: "progress-backup" as const, ...res };
    }

    const parsed = parseMarkdownPath(resolved);
    const backupPath = !options.dryRun ? db.backup("pre-md-import") : null;
    const importRes = importMarkdownQuestionsToDb(db.sqlite, parsed, Boolean(options.dryRun));
    return {
      kind: "markdown-bank" as const,
      dryRun: Boolean(options.dryRun),
      backupPath,
      result: importRes
    };
  } finally {
    db.close();
  }
}

function resolveLocalCliEntry(): string | null {
  const candidates = [
    // 开发布局：packages/cli/dist/cli.js
    path.resolve(import.meta.dirname, "cli.js"),
    // 买家交付包布局：<包>/engine/ruankao-buddy.js（与 build-agent-kit 内嵌命名一致）
    path.resolve(import.meta.dirname, "ruankao-buddy.js"),
    // 源码直跑布局：packages/cli/src → ../dist/cli.js
    path.resolve(import.meta.dirname, "../dist/cli.js"),
    path.resolve(process.cwd(), "packages/cli/dist/cli.js")
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function buildHostConfig(
  host: SupportedHost,
  options: { httpMode?: boolean; port?: number; env?: NodeJS.ProcessEnv; useNpx?: boolean } = {}
): { host: SupportedHost; mode: "stdio" | "http"; config: Record<string, unknown>; warning?: string } {
  const env = options.env ?? process.env;
  const paths = resolveRuankaoBuddyPaths(env);
  ensureRuankaoBuddyDirs(paths);
  const port = options.port ?? 18080;
  const localCli = resolveLocalCliEntry();
  const serveHint = localCli ? `node "${localCli}" serve` : "./scripts/start.sh";

  if (host === "workbuddy" || options.httpMode) {
    const token = getOrCreateMcpToken(paths.tokenPath);
    if (host === "workbuddy") {
      return {
        host,
        mode: "http",
        config: {
          name: "软考搭子 软考备考引擎",
          endpoint: `http://127.0.0.1:${port}/mcp`,
          headers: {
            Authorization: `Bearer ${token}`
          }
        },
        warning: `⚠️ 以上配置包含本机鉴权 Token，请勿提交到公开 Git 仓库；使用前请先运行 \`${serveHint}\`。`
      };
    }

    return {
      host,
      mode: "http",
      config: {
        mcpServers: {
          "ruankao-buddy": {
            type: "streamable-http",
            url: `http://127.0.0.1:${port}/mcp`,
            headers: {
              Authorization: `Bearer ${token}`
            }
          }
        }
      },
      warning: `⚠️ 以上配置包含本机鉴权 Token，请勿提交到公开 Git 仓库；使用前请先运行 \`${serveHint}\`。`
    };
  }

  if (!options.useNpx && localCli) {
    return {
      host,
      mode: "stdio",
      config: {
        mcpServers: {
          "ruankao-buddy": {
            command: "node",
            args: [localCli]
          }
        }
      },
      warning: "ℹ️ 已自动输出本机绝对路径（可直接启动，无需依赖 npm 发布）；如需 npx 格式请加 --npx。"
    };
  }

  return {
    host,
    mode: "stdio",
    config: {
      mcpServers: {
        "ruankao-buddy": {
          command: "npx",
          args: ["-y", "ruankao-buddy"]
        }
      }
    },
    warning: "⚠️ 当前使用 npx 模式；若 ruankao-buddy 尚未发布到 npm，请先执行 `pnpm build` 后去掉 --npx 以输出本机绝对路径。"
  };
}

function copyTreeSync(src: string, dst: string): void {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyTreeSync(s, d);
    else fs.copyFileSync(s, d);
  }
}

export function initStudyWorkspace(targetDir: string, repoRootOverride?: string) {
  const wsDir = path.resolve(targetDir);
  fs.mkdirSync(wsDir, { recursive: true });
  fs.mkdirSync(path.join(wsDir, "views"), { recursive: true });

  const localCli = resolveLocalCliEntry();
  const stdioServerEntry = localCli
    ? { command: "node", args: [localCli] }
    : { command: "npx", args: ["-y", "ruankao-buddy"] };
  const stdioMcpJson =
    JSON.stringify(
      {
        mcpServers: {
          "ruankao-buddy": stdioServerEntry
        }
      },
      null,
      2
    ) + "\n";

  // Locate agent-kit/skills from repo or package
  const candidateRoots = [
    repoRootOverride,
    path.resolve(import.meta.dirname, "../../.."),
    path.resolve(import.meta.dirname, "../.."),
    process.cwd()
  ].filter((p): p is string => Boolean(p));
  const kitRoot = candidateRoots.find((r) => fs.existsSync(path.join(r, "agent-kit", "skills")));
  const skillsSrc = kitRoot ? path.join(kitRoot, "agent-kit", "skills") : null;

  for (const hostDir of [".qoder", ".trae", ".zcode"]) {
    const base = path.join(wsDir, hostDir);
    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(path.join(base, "mcp.json"), stdioMcpJson, "utf8");
    if (skillsSrc) {
      copyTreeSync(skillsSrc, path.join(base, "skills"));
    }
  }

  const readmePath = path.join(wsDir, "STUDY_WORKSPACE_README.md");
  fs.writeFileSync(
    readmePath,
    `# ⚔️ 软考搭子 专属软考备考工作区\n\n` +
      `在 Qoder / TRAE Work / ZCode 中直接打开本文件夹（若提示是否信任工作区，请选择**信任**），即可在对话中使用：\n\n` +
      `- 「帮我看一下目前的备考总览和薄弱知识域」\n` +
      `- 「按我的薄弱点来 5 道架构设计练习题」\n` +
      `- 「开始今天的 SM-2 记忆熔炉卡片复习」\n` +
      `- 「看看我的知识图谱和历年考频热力图」\n` +
      `- 「帮我批改这篇论文草稿，检查有没有超过 300/2500 字机考硬限」\n\n` +
      `> 本工作区内的 \`mcp.json\` 采用无密钥 stdio 模式（数据保存在 \`~/.ruankao-buddy/\`），可安全提交到私有或公开 Git 仓库。\n`,
    "utf8"
  );

  return {
    workspaceDir: wsDir,
    viewsDir: path.join(wsDir, "views"),
    skillsCopied: Boolean(skillsSrc),
    readmePath
  };
}

export async function runStdioMode(env: NodeJS.ProcessEnv = process.env) {
  redirectConsoleToStderr();
  const paths = resolveRuankaoBuddyPaths(env);
  ensureRuankaoBuddyDirs(paths);
  const db = createRuankaoBuddyDb({ env });
  const core = createEditionCore(db, { env, notesDir: paths.notesDir });
  let currentBaseUrl = `http://127.0.0.1:${Number(env.RUANKAO_BUDDY_PORT || 18080)}`;
  const stdio = await startMcpStdioServer(core, {
    getHttpBaseUrl: () => currentBaseUrl
  });
  const httpHandle = await acquireOrReuseHttpServer(core, paths);
  currentBaseUrl = httpHandle.getBaseUrl();
  return { db, core, httpHandle, stdio };
}
