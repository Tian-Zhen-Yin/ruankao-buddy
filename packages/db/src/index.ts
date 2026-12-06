import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync as DatabaseSyncType, SQLInputValue } from "node:sqlite";
import { drizzle, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";

const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
import { backupSqliteDatabase, migrateDatabase, SCHEMA_VERSION } from "./migrate.js";
import * as schema from "./schema.js";
import { seedStarterPack, STARTER_SEED_VERSION } from "./seed.js";

export { schema, SCHEMA_VERSION, STARTER_SEED_VERSION, backupSqliteDatabase, migrateDatabase, seedStarterPack };

export interface RuankaoBuddyPaths {
  homeDir: string;
  dbPath: string;
  uploadsDir: string;
  backupsDir: string;
  logsDir: string;
  notesDir: string;
  runtimeJsonPath: string;
  tokenPath: string;
}

export function resolveRuankaoBuddyHome(env: NodeJS.ProcessEnv = process.env): string {
  const custom = env.RUANKAO_BUDDY_HOME?.trim();
  if (custom) {
    return path.resolve(custom);
  }
  return path.join(os.homedir(), ".ruankao-buddy");
}

export function resolveRuankaoBuddyPaths(env: NodeJS.ProcessEnv = process.env): RuankaoBuddyPaths {
  const homeDir = resolveRuankaoBuddyHome(env);
  return {
    homeDir,
    dbPath: path.join(homeDir, "ruankao-buddy.db"),
    uploadsDir: path.join(homeDir, "uploads"),
    backupsDir: path.join(homeDir, "backups"),
    logsDir: path.join(homeDir, "logs"),
    notesDir: path.join(homeDir, "notes"),
    runtimeJsonPath: path.join(homeDir, "runtime.json"),
    tokenPath: path.join(homeDir, "token")
  };
}

export function ensureRuankaoBuddyDirs(paths: RuankaoBuddyPaths): void {
  for (const dir of [paths.homeDir, paths.uploadsDir, paths.backupsDir, paths.logsDir, paths.notesDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function openSqliteDatabase(dbPath: string): DatabaseSyncType {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
  }
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA foreign_keys = ON;");
  return db;
}

export function createDrizzleProxy(sqlite: DatabaseSyncType): SqliteRemoteDatabase<typeof schema> {
  return drizzle(
    async (sql, params, method) => {
      const stmt = sqlite.prepare(sql);
      const boundParams = (params ?? []) as SQLInputValue[];
      if (method === "run") {
        stmt.run(...boundParams);
        return { rows: [] };
      }
      if (method === "get") {
        stmt.setReturnArrays(true);
        const row = stmt.get(...boundParams) as unknown as unknown[] | undefined;
        return { rows: row ?? [] };
      }
      stmt.setReturnArrays(true);
      const rows = stmt.all(...boundParams) as unknown as unknown[][];
      return { rows };
    },
    { schema }
  );
}

export interface RuankaoBuddyDb {
  sqlite: DatabaseSyncType;
  orm: SqliteRemoteDatabase<typeof schema>;
  dbPath: string;
  backupsDir?: string;
  backup: (reason?: string) => string | null;
  close: () => void;
}

export interface CreateDbOptions {
  dbPath?: string;
  backupsDir?: string;
  seed?: boolean;
  env?: NodeJS.ProcessEnv;
}

export function createRuankaoBuddyDb(options: CreateDbOptions = {}): RuankaoBuddyDb {
  const env = options.env ?? process.env;
  const defaultPaths = resolveRuankaoBuddyPaths(env);
  const dbPath = options.dbPath ?? defaultPaths.dbPath;
  const backupsDir = options.backupsDir ?? (dbPath === ":memory:" ? undefined : defaultPaths.backupsDir);
  if (dbPath !== ":memory:") {
    ensureRuankaoBuddyDirs(defaultPaths);
  }
  const sqlite = openSqliteDatabase(dbPath);
  migrateDatabase(sqlite, dbPath, backupsDir);
  if (options.seed !== false) {
    seedStarterPack(sqlite, env);
  }
  const orm = createDrizzleProxy(sqlite);
  return {
    sqlite,
    orm,
    dbPath,
    backupsDir,
    backup: (reason = "manual") => (backupsDir ? backupSqliteDatabase(sqlite, dbPath, backupsDir, reason) : null),
    close: () => sqlite.close()
  };
}

export function withBusyRetry<T>(fn: () => T, maxRetries = 3): T {
  let attempt = 0;
  while (true) {
    try {
      return fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < maxRetries && (msg.includes("SQLITE_BUSY") || msg.includes("database is locked"))) {
        attempt++;
        continue;
      }
      throw err;
    }
  }
}
