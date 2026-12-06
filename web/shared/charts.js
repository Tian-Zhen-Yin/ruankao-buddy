/* ============================================================
   charts.js - Shared ECharts option helpers (synced with @ruankao-buddy/charts)
   ============================================================ */
window.RuankaoBuddyCharts = {
  buildKpGraphForceSeries: function (eNodes, eLinks, focused) {
    return {
      type: "graph",
      layout: "force",
      roam: true,
      draggable: true,
      data: eNodes,
      links: eLinks,
      force: {
        repulsion: focused ? 260 : eLinks.length > 900 ? 90 : 110,
        edgeLength: focused ? [90, 200] : [45, 130],
        gravity: focused ? 0.08 : 0.14,
        friction: 0.25
      },
      label: { position: "right", color: "#94a3b8" },
      emphasis: { focus: "adjacency", itemStyle: { shadowBlur: 12, shadowColor: "rgba(59,130,246,.6)" } },
      scaleLimit: { min: 0.4, max: 4 }
    };
  },
  buildEssayHeatmapSeries: function (heatData) {
    return {
      type: "heatmap",
      data: heatData,
      markArea: {
        silent: true,
        itemStyle: { color: "rgba(59,130,246,0.05)" },
        label: { show: true, position: "insideTop", color: "#3b82f6", fontSize: 12, formatter: "机考时期" },
        data: [[{ xAxis: 10.5 }, { xAxis: 15.5 }]]
      },
      markLine: {
        silent: true,
        symbol: "none",
        lineStyle: { color: "#ef4444", type: "dashed", width: 1.5 },
        label: { show: true, formatter: "2024.05 机考", fontSize: 12, color: "#ef4444", distance: 4 },
        data: [{ xAxis: 10.5 }]
      }
    };
  }
};
