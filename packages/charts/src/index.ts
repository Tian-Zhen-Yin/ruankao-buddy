export type ViewType = "kp-graph" | "kp-card" | "freq-heatmap" | "battle-report";

export interface KpGraphNodeInput {
  id: number;
  name: string;
  parentId: number | null;
  isParent: boolean;
  freq: string;
  questionCount: number;
  mastery?: number;
}

export interface KpGraphEdgeInput {
  src: number;
  dst: number;
  kind: string;
  weight: number;
  note?: string;
}

export interface FreqHeatmapDomainInput {
  domainId: number;
  name: string;
  count: number;
  frequency: number;
  yearlyBreakdown: Record<string, number>;
}

export interface KpCardInput {
  id: number;
  name: string;
  freq: string;
  questionCount: number;
  essence: string | null;
  years: string[];
  children: Array<{ id: number; name: string; freq: string; questionCount: number }>;
  related: Array<{ id: number; name: string; weight: number; note?: string }>;
  questions: Array<{ id: number; type: string | null; subject: string; examYear: string | null; stem: string }>;
}

export function renderHeatCell(ratio: number): string {
  if (ratio >= 0.75) return "🟥";
  if (ratio >= 0.5) return "🟧";
  if (ratio >= 0.25) return "🟨";
  if (ratio > 0) return "🟩";
  return "⬜";
}

/**
 * Shared ECharts option builder for Knowledge Point Force Graph.
 */
export function buildKpGraphOption(params: {
  nodes: KpGraphNodeInput[];
  edges: KpGraphEdgeInput[];
  focusId?: number | null;
}) {
  const focused = params.focusId != null;
  let visibleNodes = params.nodes;
  if (focused) {
    const focusSet = new Set<number>([params.focusId!]);
    for (const n of params.nodes) {
      if (n.parentId === params.focusId) focusSet.add(n.id);
    }
    for (const e of params.edges) {
      if (focusSet.has(e.src)) focusSet.add(e.dst);
      if (focusSet.has(e.dst)) focusSet.add(e.src);
    }
    visibleNodes = params.nodes.filter((n) => focusSet.has(n.id));
  }

  const inSet = new Set(visibleNodes.map((n) => n.id));
  const denseGraph = !focused && visibleNodes.length > 35;
  const eNodes = visibleNodes.map((n) => {
    const color = n.isParent
      ? "#3b82f6"
      : n.mastery !== undefined
        ? n.mastery < 50
          ? "#ef4444"
          : n.mastery < 80
            ? "#f59e0b"
            : "#22c55e"
        : n.freq === "高频"
          ? "#ef4444"
          : n.freq === "中频"
            ? "#f59e0b"
            : "#64748b";
    return {
      id: String(n.id),
      name: n.name,
      symbolSize: n.isParent
        ? denseGraph ? 24 : 30
        : denseGraph
          ? Math.max(9, Math.min(20, 8 + n.questionCount * 1.6))
          : Math.max(14, Math.min(28, 12 + n.questionCount * 3)),
      itemStyle: { color },
      label: {
        show: !denseGraph || n.isParent || n.questionCount >= 12,
        fontSize: n.isParent ? 12 : 10,
        color: n.isParent ? "#f8fafc" : "#cbd5e1"
      }
    };
  });

  const eLinks: Array<Record<string, unknown>> = [];
  for (const n of visibleNodes) {
    if (n.parentId !== null && inSet.has(n.parentId)) {
      eLinks.push({
        source: String(n.parentId),
        target: String(n.id),
        kind: "h",
        weight: 1,
        lineStyle: { color: "#cbd5e1", width: 1.5, type: "solid" }
      });
    }
  }
  for (const e of params.edges) {
    if (inSet.has(e.src) && inSet.has(e.dst)) {
      eLinks.push({
        source: String(e.src),
        target: String(e.dst),
        kind: e.kind,
        weight: e.weight,
        note: e.note,
        lineStyle: {
          color: e.kind === "semantic" ? "#6366f1" : "#94a3b8",
          width: Math.min(4, 1 + e.weight * 0.6),
          type: e.kind === "semantic" ? "dashed" : "solid"
        }
      });
    }
  }

  return {
    tooltip: { trigger: "item" },
    series: [
      {
        type: "graph",
        layout: "force",
        roam: true,
        draggable: true,
        data: eNodes,
        links: eLinks,
        force: {
          repulsion: focused ? 280 : eLinks.length > 900 ? 180 : 220,
          edgeLength: focused ? [90, 200] : [70, 160],
          gravity: focused ? 0.08 : 0.09,
          friction: 0.25
        },
        label: { position: "right", color: "#cbd5e1" },
        labelLayout: { hideOverlap: true },
        emphasis: {
          focus: "adjacency",
          label: { show: true, color: "#f8fafc", fontWeight: "bold", fontSize: 12 },
          itemStyle: { shadowBlur: 12, shadowColor: "rgba(59,130,246,.6)" }
        },
        scaleLimit: { min: 0.4, max: 4 }
      }
    ]
  };
}

/**
 * Shared ECharts option builder for Exam Frequency Heatmap.
 */
export function buildFreqHeatmapOption(domains: FreqHeatmapDomainInput[]) {
  const yearSet = new Set<string>();
  for (const d of domains) {
    for (const y of Object.keys(d.yearlyBreakdown)) {
      yearSet.add(y);
    }
  }
  const years = Array.from(yearSet).sort();
  if (years.length === 0) years.push("2025");

  const yLabels = domains.map((d) => d.name);
  let maxVal = 1;
  const heatData: Array<[number, number, number]> = [];
  domains.forEach((d, yi) => {
    years.forEach((yr, xi) => {
      const v = d.yearlyBreakdown[yr] ?? 0;
      if (v > maxVal) maxVal = v;
      heatData.push([xi, yi, v]);
    });
  });

  return {
    tooltip: { position: "top" },
    grid: { left: 110, right: 24, top: 28, bottom: 48 },
    xAxis: { type: "category", data: years, splitArea: { show: true } },
    yAxis: { type: "category", data: yLabels, inverse: true, splitArea: { show: true } },
    visualMap: {
      min: 0,
      max: maxVal,
      calculable: true,
      orient: "horizontal",
      left: "center",
      bottom: 4,
      inRange: { color: ["#f1f5f9", "#fde68a", "#fb923c", "#ef4444"] }
    },
    series: [
      {
        name: "考频题量",
        type: "heatmap",
        data: heatData,
        label: { show: true }
      }
    ]
  };
}

/**
 * L4 Text Fallback: Mermaid flowchart for kp-graph (capped at <= 30 nodes).
 */
export function renderKpGraphMermaid(params: {
  nodes: KpGraphNodeInput[];
  edges: KpGraphEdgeInput[];
  focusId?: number | null;
  maxNodes?: number;
}): string {
  const cap = Math.min(30, Math.max(1, params.maxNodes ?? 30));
  let selected = params.nodes;
  if (params.focusId != null) {
    const keep = new Set<number>([params.focusId]);
    for (const n of params.nodes) {
      if (n.parentId === params.focusId) keep.add(n.id);
    }
    for (const e of params.edges) {
      if (keep.has(e.src)) keep.add(e.dst);
      if (keep.has(e.dst)) keep.add(e.src);
    }
    selected = params.nodes.filter((n) => keep.has(n.id));
  }
  selected = selected.slice(0, cap);
  const idSet = new Set(selected.map((n) => n.id));

  const lines: string[] = ["```mermaid", "flowchart LR"];
  for (const n of selected) {
    const safeLabel = `${n.name} (${n.freq}${n.isParent ? "" : `·${n.questionCount}题`})`.replace(/"/g, "'");
    lines.push(`  KP${n.id}["${safeLabel}"]`);
  }
  for (const n of selected) {
    if (n.parentId !== null && idSet.has(n.parentId)) {
      lines.push(`  KP${n.parentId} --> KP${n.id}`);
    }
  }
  for (const e of params.edges) {
    if (idSet.has(e.src) && idSet.has(e.dst)) {
      lines.push(`  KP${e.src} -.->|"${(e.note ?? e.kind).slice(0, 14).replace(/"/g, "'")}"| KP${e.dst}`);
    }
  }
  lines.push("```");
  return lines.join("\n");
}

/**
 * L4 Text Fallback: Markdown card for kp-card.
 */
export function renderKpCardMarkdown(card: KpCardInput): string {
  const lines: string[] = [
    `### 📌 考点卡片：${card.name}（${card.freq} · 关联 ${card.questionCount} 题）`,
    "",
    card.essence ? `> **核心精髓**：${card.essence}` : "> 暂无精讲摘要"
  ];
  if (card.children.length > 0) {
    lines.push("", "**下属子考点**：");
    for (const ch of card.children) {
      lines.push(`- \`#${ch.id}\` ${ch.name}（${ch.freq}，${ch.questionCount} 题）`);
    }
  }
  if (card.related.length > 0) {
    lines.push("", "**关联/易混考点**：");
    for (const rel of card.related) {
      lines.push(`- \`#${rel.id}\` **${rel.name}**${rel.note ? ` —— ${rel.note}` : ""}`);
    }
  }
  if (card.questions.length > 0) {
    lines.push("", "**代表题目**：");
    for (const q of card.questions.slice(0, 5)) {
      const preview = q.stem.replace(/\s+/g, " ").slice(0, 70);
      lines.push(`- [Q${q.id} · ${q.examYear ?? "精选"}] ${preview}${q.stem.length > 70 ? "…" : ""}`);
    }
  }
  return lines.join("\n");
}

/**
 * L4 Text Fallback: Markdown color-block heatmap table for freq-heatmap.
 */
export function renderFreqHeatmapMarkdown(domains: FreqHeatmapDomainInput[]): string {
  if (domains.length === 0) return "暂无题库考频数据。";
  const yearsSet = new Set<string>();
  let maxCount = 1;
  for (const d of domains) {
    if (d.count > maxCount) maxCount = d.count;
    for (const y of Object.keys(d.yearlyBreakdown)) yearsSet.add(y);
  }
  const years = Array.from(yearsSet).sort();
  const cols = ["知识域", "总题量", "占比", ...years, "热力"];
  const lines: string[] = [
    `### 🔥 考频热力分布表`,
    "",
    `| ${cols.join(" | ")} |`,
    `| ${cols.map(() => "---").join(" | ")} |`
  ];

  for (const d of domains) {
    const pct = `${(d.frequency * 100).toFixed(1)}%`;
    const yrCells = years.map((y) => String(d.yearlyBreakdown[y] ?? 0));
    const heat = renderHeatCell(d.count / maxCount);
    lines.push(`| ${d.name} | ${d.count} | ${pct} | ${yrCells.join(" | ")} | ${heat} |`);
  }
  return lines.join("\n");
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * L2 Standalone / Embed HTML renderer for `/embed/:view`.
 */
export function renderEmbedViewHtml(params: {
  view: ViewType;
  title: string;
  echartOption?: Record<string, unknown>;
  cardHtml?: string;
  promptHint?: string;
  inlineEchartsScript?: string;
  webHallUrl?: string;
}): string {
  const optionJson = params.echartOption ? JSON.stringify(params.echartOption) : "null";
  const promptText = params.promptHint ?? `针对「${params.title}」出 3 道练习题`;
  const hallUrl = params.webHallUrl ?? "/";
  const echartsLoader = params.inlineEchartsScript
    ? `<script>${params.inlineEchartsScript}</script>`
    : `<script src="/assets/echarts.min.js"></script>`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(params.title)} - 软考搭子 View</title>
  ${echartsLoader}
  <style>
    :root { color-scheme: light dark; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #e2e8f0; display: flex; flex-direction: column; min-height: 100vh; }
    header { padding: 12px 18px; border-bottom: 1px solid #1e293b; display: flex; align-items: center; justify-content: space-between; gap: 12px; background: #1e293b; flex-wrap: wrap; }
    header h1 { font-size: 16px; margin: 0; font-weight: 600; }
    .actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    button, a.btn { padding: 6px 12px; border-radius: 6px; border: 1px solid #3b82f6; background: #1d4ed8; color: #fff; font-size: 12.5px; cursor: pointer; text-decoration: none; }
    a.btn.secondary { background: transparent; color: #93c5fd; }
    #chart { flex: 1; min-height: 520px; width: 100%; }
    .card-wrap { max-width: 900px; width: calc(100% - 32px); margin: 20px auto; padding: 20px; background: #1e293b; border-radius: 12px; border: 1px solid #334155; line-height: 1.75; box-sizing: border-box; }
    .toast { position: fixed; bottom: 16px; right: 16px; padding: 8px 14px; background: #22c55e; color: #052e16; border-radius: 8px; font-size: 13px; display: none; font-weight: 600; z-index: 50; }
  </style>
</head>
<body>
  <header>
    <h1>⚔️ 软考搭子 · ${escapeHtml(params.title)}</h1>
    <div class="actions">
      <button id="copy-prompt" data-prompt="${escapeHtml(promptText)}">📋 复制追问提示词</button>
      <a class="btn secondary" href="${escapeHtml(hallUrl)}" target="_blank">🎮 打开游戏主大厅</a>
    </div>
  </header>
  ${
    params.echartOption && !params.cardHtml
      ? '<div id="chart"></div>'
      : `<div class="card-wrap">${params.cardHtml ?? ""}${params.echartOption ? '<div id="chart" style="min-height:360px;margin-top:16px"></div>' : ""}</div>`
  }
  <div class="toast" id="toast">已复制提示词，可粘贴回 Agent 对话框！</div>
  <script>
    const option = ${optionJson};
    const copyBtn = document.getElementById("copy-prompt");
    const toast = document.getElementById("toast");
    function showCopied(text) {
      navigator.clipboard?.writeText(text);
      toast.textContent = "已复制：" + text;
      toast.style.display = "block";
      setTimeout(() => { toast.style.display = "none"; }, 2200);
    }
    copyBtn?.addEventListener("click", () => showCopied(copyBtn.dataset.prompt || ""));
    if (option && window.echarts && document.getElementById("chart")) {
      const chart = window.echarts.init(document.getElementById("chart"));
      chart.setOption(option);
      chart.on("click", (p) => {
        const name = p?.data?.name || p?.name;
        if (name) {
          const text = "针对「" + name + "」出 3 道题并讲解易混点";
          copyBtn.dataset.prompt = text;
          copyBtn.textContent = "📋 出题：" + name;
        }
      });
      window.addEventListener("resize", () => chart.resize());
    }
  </script>
</body>
</html>`;
}

export interface BattleReportInput {
  hudLine: string;
  countdownDays: number;
  level: number;
  title: string;
  exp: number;
  nextExp: number;
  gold: number;
  loginStreak: number;
  totalAnswered: number;
  overallAccuracyPct: number;
  dueReviewsCount: number;
  recentWrongCount: number;
  fiveElements: {
    metal: number;
    wood: number;
    water: number;
    fire: number;
    earth: number;
  };
  topWeakDomains: Array<{ name: string; masteryPct: number; frequencyPct: number }>;
  webHallBaseUrl: string;
}

export function buildBattleReportRadarOption(fe: BattleReportInput["fiveElements"]) {
  return {
    tooltip: {},
    radar: {
      indicator: [
        { name: "金·精准", max: 1 },
        { name: "木·成长", max: 1 },
        { name: "水·流畅", max: 1 },
        { name: "火·热情", max: 1 },
        { name: "土·稳固", max: 1 }
      ],
      axisName: { color: "#93c5fd", fontSize: 12 },
      splitArea: { areaStyle: { color: ["rgba(30,41,59,0.5)", "rgba(15,23,42,0.5)"] } }
    },
    series: [
      {
        type: "radar",
        data: [
          {
            value: [fe.metal, fe.wood, fe.water, fe.fire, fe.earth],
            name: "五行战力",
            areaStyle: { color: "rgba(59,130,246,0.35)" },
            lineStyle: { color: "#60a5fa", width: 2 }
          }
        ]
      }
    ]
  };
}

export function renderBattleReportHtmlFragment(input: BattleReportInput): string {
  const pct = input.nextExp > 0 ? Math.min(100, Math.round((input.exp / input.nextExp) * 100)) : 0;
  const base = input.webHallBaseUrl.replace(/\/+$/, "");
  const weakRows = input.topWeakDomains
    .map(
      (d) =>
        `<div style="display:flex;justify-content:space-between;padding:8px 12px;background:#0f172a;border-radius:8px;margin:6px 0;border-left:3px solid #ef4444">` +
        `<span>🎯 <strong>${escapeHtml(d.name)}</strong></span>` +
        `<span style="color:#94a3b8">掌握度 <strong style="color:#f87171">${d.masteryPct}%</strong> · 考频 ${d.frequencyPct}%</span></div>`
    )
    .join("");

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:14px">
      <div>
        <div style="font-size:20px;font-weight:700;color:#f8fafc">Lv.${input.level} · ${escapeHtml(input.title)}</div>
        <div style="font-size:13px;color:#94a3b8">距软考开考还有 <strong style="color:#fbbf24">${input.countdownDays}</strong> 天 · 连续打卡 ${input.loginStreak} 天 · 🪙 ${input.gold}</div>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <a class="btn" href="${escapeHtml(base)}/#quiz" target="_blank">⚔️ 去大厅闯关刷题</a>
        <a class="btn secondary" href="${escapeHtml(base)}/#memory" target="_blank">🔥 记忆熔炉 (${input.dueReviewsCount})</a>
        <a class="btn secondary" href="${escapeHtml(base)}/#kp-graph" target="_blank">🕸️ 全景知识图谱</a>
      </div>
    </div>
    <div style="background:#0f172a;border-radius:999px;height:12px;overflow:hidden;margin-bottom:16px;border:1px solid #334155">
      <div style="background:linear-gradient(90deg,#3b82f6,#22c55e);width:${pct}%;height:100%"></div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:16px">
      <div style="background:#0f172a;padding:12px;border-radius:10px;text-align:center"><div style="color:#94a3b8;font-size:12px">累计作答</div><div style="font-size:22px;font-weight:700">${input.totalAnswered}</div></div>
      <div style="background:#0f172a;padding:12px;border-radius:10px;text-align:center"><div style="color:#94a3b8;font-size:12px">总正确率</div><div style="font-size:22px;font-weight:700;color:#4ade80">${input.overallAccuracyPct}%</div></div>
      <div style="background:#0f172a;padding:12px;border-radius:10px;text-align:center"><div style="color:#94a3b8;font-size:12px">今日待复习卡</div><div style="font-size:22px;font-weight:700;color:#fb923c">${input.dueReviewsCount}</div></div>
      <div style="background:#0f172a;padding:12px;border-radius:10px;text-align:center"><div style="color:#94a3b8;font-size:12px">待复盘错题</div><div style="font-size:22px;font-weight:700;color:#f87171">${input.recentWrongCount}</div></div>
    </div>
    <h3 style="margin:12px 0 6px;font-size:14px;color:#cbd5e1">优先突破 Top 3 知识域</h3>
    ${weakRows || '<p style="color:#94a3b8">暂无薄弱域数据，快去来一局闪电战吧！</p>'}
  `;
}

export function renderBattleReportMarkdown(input: BattleReportInput): string {
  const lines = [
    `### ⚔️ 冒险者今日战报`,
    `> ${input.hudLine}`,
    "",
    `- **统计**：累计 ${input.totalAnswered} 题（正确率 ${input.overallAccuracyPct}%）| 待复习记忆卡 **${input.dueReviewsCount}** 张 | 待复盘错题 **${input.recentWrongCount}** 道`,
    `- **优先突破**：${input.topWeakDomains.map((d) => `${d.name}(掌握${d.masteryPct}%)`).join("、") || "暂无"}`,
    `- **沉浸式游戏主屏直达**：[⚔️ 刷题战斗](${input.webHallBaseUrl}/#quiz) · [🔥 记忆熔炉](${input.webHallBaseUrl}/#memory) · [🕸️ 知识图谱](${input.webHallBaseUrl}/#kp-graph)`
  ];
  return lines.join("\n");
}

export function renderKpCardHtmlFragment(card: KpCardInput): string {
  const childrenHtml =
    card.children.length > 0
      ? `<h3>子考点（${card.children.length}）</h3><ul>` +
        card.children.map((c) => `<li>#${c.id} <strong>${escapeHtml(c.name)}</strong>（${escapeHtml(c.freq)} · ${c.questionCount} 题）</li>`).join("") +
        `</ul>`
      : "";
  const relHtml =
    card.related.length > 0
      ? `<h3>关联与易混考点</h3><ul>` +
        card.related
          .map((r) => `<li>#${r.id} <strong>${escapeHtml(r.name)}</strong>${r.note ? " —— " + escapeHtml(r.note) : ""}</li>`)
          .join("") +
        `</ul>`
      : "";
  const qHtml =
    card.questions.length > 0
      ? `<h3>关联题目（${card.questions.length}）</h3><ul>` +
        card.questions
          .slice(0, 8)
          .map((q) => `<li>[${escapeHtml(q.examYear ?? "精选")} · ${escapeHtml(q.subject)}] ${escapeHtml(q.stem.slice(0, 120))}</li>`)
          .join("") +
        `</ul>`
      : "";
  return `
    <h2>${escapeHtml(card.name)} <small style="color:#93c5fd">(${escapeHtml(card.freq)} · ${card.questionCount} 题)</small></h2>
    <p style="background:#0f172a;padding:12px 16px;border-left:4px solid #3b82f6;border-radius:6px">${escapeHtml(card.essence ?? "暂无精讲摘要")}</p>
    ${childrenHtml}
    ${relHtml}
    ${qHtml}
  `;
}
