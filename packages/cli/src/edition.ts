import { createRuankaoBuddyCore, type CreateCoreOptions, type RuankaoBuddyCore } from "@ruankao-buddy/core";
import type { RuankaoBuddyDb } from "@ruankao-buddy/db";
import {
  createMcpHttpFetchHandler,
  getMcpManifestInfo,
  getOrCreateMcpToken,
  redirectConsoleToStderr,
  startMcpStdioServer
} from "@ruankao-buddy/mcp-lite";
import { createRuankaoBuddyApp, type CreateServerAppOptions } from "@ruankao-buddy/server";

export type EditionCore = RuankaoBuddyCore;

export function createEditionCore(db: RuankaoBuddyDb, options: CreateCoreOptions = {}): EditionCore {
  return createRuankaoBuddyCore(db, options);
}

export function createEditionApp(core: EditionCore, options: CreateServerAppOptions = {}) {
  return createRuankaoBuddyApp(core, options);
}

export {
  createMcpHttpFetchHandler,
  getMcpManifestInfo,
  getOrCreateMcpToken,
  redirectConsoleToStderr,
  startMcpStdioServer
};
