import { createRuankaoBuddyCore } from "@ruankao-buddy/core";
import { createRuankaoBuddyDb } from "@ruankao-buddy/db";
import { describe, expect, it } from "vitest";
import { createRuankaoBuddyApp } from "../src/index.js";

describe("Community Server — /api/capabilities & /api/tools/char-limit", () => {
  it("returns community capabilities by default and evaluates char limits", async () => {
    const db = createRuankaoBuddyDb({ dbPath: ":memory:" });
    const core = createRuankaoBuddyCore(db);
    const app = createRuankaoBuddyApp(core);

    try {
      const capRes = await app.request("/api/capabilities");
      expect(capRes.status).toBe(200);
      const cap = (await capRes.json()) as {
        edition: string;
        questionBank: { tier: string; questionCount: number };
        features: Record<string, boolean>;
        upgradeUrl: string;
      };
      expect(cap.edition).toBe("community");
      expect(cap.questionBank.tier).toBe("starter");
      expect(cap.questionBank.questionCount).toBeGreaterThan(0);
      expect(cap.features.essayCharCheck).toBe(true);
      expect(cap.features.essayWorkspace).toBe(false);
      expect(cap.features.elasticPlan).toBe(false);
      expect(cap.features.caseDrills).toBe(false);
      expect(cap.upgradeUrl).toContain("tian-zhen-yin.github.io/ruankao-buddy");

      const checkRes = await app.request("/api/tools/char-limit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          abstractText: "一".repeat(305),
          bodyText: "二".repeat(2000)
        })
      });
      expect(checkRes.status).toBe(200);
      const check = (await checkRes.json()) as {
        abstractChars: number;
        abstractOk: boolean;
        abstractOverflow: number;
        bodyOk: boolean;
      };
      expect(check.abstractChars).toBe(305);
      expect(check.abstractOk).toBe(false);
      expect(check.abstractOverflow).toBe(5);
      expect(check.bodyOk).toBe(true);
    } finally {
      db.close();
    }
  });
});
