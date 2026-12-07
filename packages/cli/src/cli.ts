#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { convertPdfBufferToQuestions } from "@ruankao-buddy/core";
import { createRuankaoBuddyDb, ensureRuankaoBuddyDirs, resolveRuankaoBuddyPaths } from "@ruankao-buddy/db";
import { createEditionCore, redirectConsoleToStderr } from "./edition.js";
import {
  acquireOrReuseHttpServer,
  buildHostConfig,
  checkNodeVersion,
  initStudyWorkspace,
  runDoctor,
  runImportCommand,
  runStdioMode,
  type SupportedHost
} from "./index.js";

function parseFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

function printHelp(): void {
  process.stdout.write(
    `软考搭子 (ruankao-buddy) CLI — 软考系统架构设计师本地备考引擎与 MCP 服务\n\n` +
      `用法:\n` +
      `  ruankao-buddy [命令] [选项]\n\n` +
      `可用命令:\n` +
      `  (默认) / --stdio / stdio             以 MCP stdio 模式启动（供 Qoder / TRAE Work / ZCode 宿主调用）\n` +
      `  serve [--port <端口>]                 启动本地 HTTP 服务与 Web 冒险者大厅（默认 18080）\n` +
      `  doctor                               环境与数据库自检（Node 版本、题库数量、MCP 工具数）\n` +
      `  import <json|md目录> [--dry-run]      导入进度备份 JSON 或 Markdown 个人题库\n` +
      `  pdf-to-json <file.pdf> [--out <out.json>] [--ai]\n` +
      `                                       将文字版 PDF 试卷转换为标准题库 JSON（可选 --ai 辅助清洗）\n` +
      `  print-config [--host <宿主>] [--http] [--port <端口>] [--npx]\n` +
      `                                       输出宿主 MCP 配置（宿主: qoder | trae | zcode | workbuddy）\n` +
      `  init-workspace [目录]                初始化带 mcp.json 与 Skill 的专属备考工作区\n` +
      `  help / --help / -h                   显示本帮助信息\n`
  );
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const cmd = rawArgs[0];

  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    printHelp();
    return;
  }

  const nodeChk = checkNodeVersion();
  if (!nodeChk.ok) {
    process.stderr.write(`[ruankao-buddy] ${nodeChk.message}\n`);
    process.exit(1);
  }

  // Default or --stdio -> MCP stdio server (strict stdout discipline!)
  if (!cmd || cmd === "--stdio" || cmd === "stdio") {
    redirectConsoleToStderr();
    await runStdioMode();
    return;
  }

  if (cmd === "serve") {
    const portStr = parseFlagValue(rawArgs, "--port");
    const preferredPort = portStr ? Number(portStr) : undefined;
    const paths = resolveRuankaoBuddyPaths();
    ensureRuankaoBuddyDirs(paths);
    const db = createRuankaoBuddyDb();
    const core = createEditionCore(db, { notesDir: paths.notesDir });
    const handle = await acquireOrReuseHttpServer(core, paths, { preferredPort, takeoverIntervalMs: 0 });
    process.stderr.write(
      `[软考搭子] HTTP 服务就绪: ${handle.getBaseUrl()} (${handle.isOwner() ? "当前进程监听" : "复用已运行实例"})\n` +
        `- Web 冒险者大厅: ${handle.getBaseUrl()}/\n` +
        `- MCP HTTP 端点:  ${handle.getBaseUrl()}/mcp\n`
    );
    if (!handle.isOwner()) {
      db.close();
      return;
    }
    const shutdown = async () => {
      await handle.stop();
      db.close();
      process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    return;
  }

  if (cmd === "doctor") {
    const report = await runDoctor();
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    return;
  }

  if (cmd === "import") {
    const target = rawArgs.find((a, idx) => idx > 0 && !a.startsWith("--"));
    if (!target) {
      process.stderr.write("用法: ruankao-buddy import <backup.json | markdown-dir> [--dry-run]\n");
      process.exit(1);
    }
    const dryRun = rawArgs.includes("--dry-run");
    const res = runImportCommand(target, { dryRun });
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    return;
  }

  if (cmd === "pdf-to-json") {
    const pdfPath = rawArgs.find((a, idx) => idx > 0 && !a.startsWith("--"));
    if (!pdfPath) {
      process.stderr.write("用法: ruankao-buddy pdf-to-json <file.pdf> [--out <output.json>] [--ai]\n");
      process.exit(1);
    }
    const outPath = parseFlagValue(rawArgs, "--out");
    const useAi = rawArgs.includes("--ai");
    const buf = fs.readFileSync(pdfPath);
    let llm;
    let db;
    if (useAi) {
      const paths = resolveRuankaoBuddyPaths();
      ensureRuankaoBuddyDirs(paths);
      db = createRuankaoBuddyDb();
      const core = createEditionCore(db, { notesDir: paths.notesDir });
      llm = core.llm;
    }
    try {
      const result = await convertPdfBufferToQuestions(buf, {
        filename: path.basename(pdfPath),
        useAi,
        llm,
        db: db?.sqlite
      });
      const jsonOutput = JSON.stringify(result.questions, null, 2) + "\n";
      if (outPath) {
        fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
        fs.writeFileSync(outPath, jsonOutput, "utf8");
        process.stdout.write(
          JSON.stringify(
            {
              output: path.resolve(outPath),
              mode: result.mode,
              totalPages: result.totalPages,
              count: result.questions.length,
              warnings: result.warnings
            },
            null,
            2
          ) + "\n"
        );
      } else {
        if (result.warnings.length > 0) {
          process.stderr.write(result.warnings.map((w) => `[warn] ${w}`).join("\n") + "\n");
        }
        process.stdout.write(jsonOutput);
      }
    } finally {
      db?.close();
    }
    return;
  }

  if (cmd === "print-config") {
    const host = (parseFlagValue(rawArgs, "--host") ?? "qoder").toLowerCase() as SupportedHost;
    if (!["qoder", "trae", "zcode", "workbuddy"].includes(host)) {
      process.stderr.write(`不支持的宿主 '${host}'，可选值: qoder | trae | zcode | workbuddy\n`);
      process.exit(1);
    }
    const httpMode = rawArgs.includes("--http");
    const useNpx = rawArgs.includes("--npx");
    const portStr = parseFlagValue(rawArgs, "--port");
    const out = buildHostConfig(host, {
      httpMode,
      useNpx,
      port: portStr ? Number(portStr) : undefined
    });
    if (out.warning) {
      process.stderr.write(`${out.warning}\n`);
    }
    process.stdout.write(JSON.stringify(out.config, null, 2) + "\n");
    return;
  }

  if (cmd === "init-workspace") {
    const dir = rawArgs[1] ?? "./RuankaoBuddy-Workspace";
    const res = initStudyWorkspace(dir);
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    return;
  }

  process.stderr.write(
    `未知命令 '${cmd}'。可用命令: [默认 stdio] | serve | doctor | import | print-config | init-workspace\n`
  );
  process.exit(1);
}

main().catch((err) => {
  process.stderr.write(`[ruankao-buddy] Fatal error: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
  process.exit(1);
});
