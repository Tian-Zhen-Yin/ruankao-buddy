import { describe, expect, it } from "vitest";
import { openSqliteDatabase, resolveRuankaoBuddyHome } from "../src/index.ts";

describe("@ruankao-buddy/db", () => {
  it("resolves custom RUANKAO_BUDDY_HOME", () => {
    const home = resolveRuankaoBuddyHome({ RUANKAO_BUDDY_HOME: "/tmp/custom-ruankao-buddy" });
    expect(home).toBe("/tmp/custom-ruankao-buddy");
  });

  it("opens in-memory node:sqlite and executes queries", () => {
    const db = openSqliteDatabase(":memory:");
    db.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL);");
    db.prepare("INSERT INTO items (name) VALUES (?)").run("ATAM");
    const row = db.prepare("SELECT name FROM items WHERE id = 1").get() as { name: string };
    expect(row.name).toBe("ATAM");
    db.close();
  });
});
