import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createRuankaoBuddyCore } from "@ruankao-buddy/core";
import { createRuankaoBuddyDb } from "@ruankao-buddy/db";
import { describe, expect, it } from "vitest";
import { MCP_LITE_TOOL_NAMES, createRuankaoBuddyMcpServer, getMcpManifestInfo } from "../src/index.js";

describe("Community Edition — Lite MCP (4 tools)", () => {
  it("exposes exactly 4 community tools and executes quiz + knowledge + char-limit checks", async () => {
    const db = createRuankaoBuddyDb({ dbPath: ":memory:" });
    const core = createRuankaoBuddyCore(db);
    const server = createRuankaoBuddyMcpServer(core);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "mcp-lite-test", version: "1.0.0" });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const manifest = getMcpManifestInfo();
      expect(manifest.edition).toBe("community");
      expect(manifest.toolCount).toBe(4);
      expect(manifest.tools).toEqual([...MCP_LITE_TOOL_NAMES]);

      const listed = await client.listTools();
      expect(listed.tools.map((t) => t.name).sort()).toEqual([...MCP_LITE_TOOL_NAMES].sort());

      const quizRes = await client.callTool({
        name: "ruankao_buddy_create_quiz",
        arguments: { mode: "weak", count: 2 }
      });
      expect(quizRes.isError).not.toBe(true);
      const quizData = quizRes.structuredContent as { sessionId: string; count: number; questions: Array<{ id: number }> };
      expect(quizData.count).toBeGreaterThan(0);

      const submitRes = await client.callTool({
        name: "ruankao_buddy_submit_answer",
        arguments: { questionId: quizData.questions[0]!.id, answer: "A", sessionId: quizData.sessionId }
      });
      expect(submitRes.isError).not.toBe(true);

      const kpRes = await client.callTool({
        name: "ruankao_buddy_search_knowledge",
        arguments: { query: "架构", limit: 3 }
      });
      expect(kpRes.isError).not.toBe(true);

      const charRes = await client.callTool({
        name: "ruankao_buddy_check_char_limit",
        arguments: {
          abstractText: "本文以某大型集团平台架构演进为例，讨论高可用架构设计与实践。",
          bodyText: "一、项目背景\n项目背景介绍。\n\n二、架构设计\n采用分层与解耦策略。"
        }
      });
      expect(charRes.isError).not.toBe(true);
      const charData = charRes.structuredContent as { abstractOk: boolean; bodyOk: boolean; abstractLimit: number };
      expect(charData.abstractOk).toBe(true);
      expect(charData.bodyOk).toBe(true);
      expect(charData.abstractLimit).toBe(300);
    } finally {
      await client.close();
      await server.close();
      db.close();
    }
  });
});
