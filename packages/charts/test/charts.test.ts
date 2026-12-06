import {
  buildFreqHeatmapOption,
  buildKpGraphOption,
  renderEmbedViewHtml,
  renderFreqHeatmapMarkdown,
  renderKpCardMarkdown,
  renderKpGraphMermaid
} from "../src/index.ts";
import { describe, expect, it } from "vitest";

describe("Phase 4 — @ruankao-buddy/charts L2 & L4 Visualizations", () => {
  const sampleNodes = Array.from({ length: 40 }, (_, i) => ({
    id: 100 + i,
    name: `考点_${i}`,
    parentId: i === 0 ? null : 100,
    isParent: i === 0,
    freq: i % 2 === 0 ? "高频" : "中频",
    questionCount: i + 1
  }));
  const sampleEdges = [{ src: 101, dst: 102, kind: "semantic", weight: 3, note: "易混对比" }];

  it("caps L4 kp-graph Mermaid output at <= 30 nodes and builds valid ECharts force graph", () => {
    const mermaid = renderKpGraphMermaid({ nodes: sampleNodes, edges: sampleEdges });
    expect(mermaid).toContain("```mermaid");
    expect(mermaid).toContain("flowchart LR");
    const nodeDefs = mermaid.split("\n").filter((l) => /^\s*KP\d+\[/.test(l));
    expect(nodeDefs.length).toBeLessThanOrEqual(30);

    const opt = buildKpGraphOption({ nodes: sampleNodes, edges: sampleEdges, focusId: 100 });
    expect(opt.series[0]?.type).toBe("graph");
    expect(opt.series[0]?.data.length).toBe(40);
  });

  it("renders L4 Markdown card and color-block frequency heatmap + L2 HTML", () => {
    const cardMd = renderKpCardMarkdown({
      id: 302,
      name: "质量属性与 ATAM 评估",
      freq: "高频",
      questionCount: 2,
      essence: "敏感点单属性，权衡点多属性相互制约。",
      years: ["2024"],
      children: [],
      related: [{ id: 301, name: "软件架构风格", weight: 3, note: "架构风格决定权衡点" }],
      questions: [{ id: 27, type: "CASE", subject: "案例分析", examYear: "2023", stem: "航空订票系统 ATAM 评估" }]
    });
    expect(cardMd).toContain("质量属性与 ATAM 评估");
    expect(cardMd).toContain("敏感点单属性");

    const domains = [
      { domainId: 6, name: "架构设计", count: 12, frequency: 0.4, yearlyBreakdown: { "2024": 5, "2025": 7 } },
      { domainId: 3, name: "数据库技术", count: 3, frequency: 0.1, yearlyBreakdown: { "2024": 1, "2025": 2 } }
    ];
    const heatMd = renderFreqHeatmapMarkdown(domains);
    expect(heatMd).toContain("🟥");
    expect(heatMd).toContain("架构设计");

    const heatOpt = buildFreqHeatmapOption(domains);
    expect(heatOpt.series[0]?.type).toBe("heatmap");

    const html = renderEmbedViewHtml({
      view: "freq-heatmap",
      title: "考频热力图",
      echartOption: heatOpt as unknown as Record<string, unknown>
    });
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("/assets/echarts.min.js");
  });
});
