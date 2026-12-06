/* ============================================================
   pages-community.js - Community Edition UI Stubs & Char-Limit Tool
   ============================================================ */

(function () {
  var cachedCapabilities = null;
  var DEFAULT_UPGRADE_URL = "https://tian-zhen-yin.github.io/ruankao-buddy/#pro-upgrade";

  async function loadCapabilities() {
    if (cachedCapabilities) return cachedCapabilities;
    try {
      var res = await fetch("/api/capabilities");
      if (res.ok) {
        cachedCapabilities = await res.json();
        return cachedCapabilities;
      }
    } catch (_) {
      // fallback to default community capabilities
    }
    cachedCapabilities = {
      edition: "community",
      upgradeUrl: DEFAULT_UPGRADE_URL,
      features: {
        essayCharCheck: true,
        essayWorkspace: false,
        essayGrading: false,
        caseDrills: false,
        elasticPlan: false,
        agentMcpPro: false
      }
    };
    return cachedCapabilities;
  }

  var PRO_FEATURE_META = {
    elasticPlan: {
      badge: "Pro 完整版模块",
      title: "反内卷弹性周计划",
      summary: "根据每日可用时长与备考阶段动态排期；加班断档一键无痛重排，每周赠送 2 张休息护盾，不让连胜心态崩盘。",
      highlights: [
        "按冲刺期 / 稳步期自动计算每日最低基线",
        "加班漏学不惩罚，一键重排剩余任务",
        "每周 2 张休息护盾，保护连胜与节奏"
      ]
    },
    essayWorkspace: {
      badge: "Pro 完整版模块",
      title: "个人项目事实卡 + 四维硬伤封顶批改",
      summary: "通过三轨访谈把你的真实项目沉淀为唯一事实卡，写作时自动核对跨题数字口径一致性，并按机考阅卷规则给出四维分档与硬伤封顶评分。",
      highlights: [
        "三轨访谈 15 分钟生成你的唯一项目事实卡",
        "跨摘要/正文数字口径自动核对，避免自相矛盾",
        "四维分档 + 硬伤封顶批改 + 版本化草稿对比"
      ]
    },
    caseDrills: {
      badge: "Pro 完整版模块",
      title: "案例演练轨迹与深水陷阱判定",
      summary: "记录每道案例大题的逐小问得分与错因标签，自动识别你的稳拿题与深水陷阱，提升下午场四选二选题胜率。",
      highlights: [
        "分专题均分统计与稳拿 / 陷阱状态自动标定",
        "四选二选题准确率追踪与 Top 错因聚类",
        "与 SM-2 记忆熔炉和周计划自动联动复习"
      ]
    }
  };

  function renderProPreviewCard(featureKey, upgradeUrl) {
    var meta = PRO_FEATURE_META[featureKey] || PRO_FEATURE_META.elasticPlan;
    var url = upgradeUrl || (cachedCapabilities && cachedCapabilities.upgradeUrl) || DEFAULT_UPGRADE_URL;
    var listHtml = meta.highlights
      .map(function (item) {
        return '<li style="margin:4px 0;color:var(--text-2)">' + item + "</li>";
      })
      .join("");
    return (
      '<div class="content-card" style="border:1px dashed var(--primary-4);background:var(--bg-surface-high)">' +
        '<div class="content-card-body" style="padding:20px">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:10px">' +
            '<span style="display:inline-block;padding:3px 10px;border-radius:999px;background:var(--primary-1,#dbeafe);color:var(--primary-7,#1d4ed8);font-size:12px;font-weight:700">' + meta.badge + "</span>" +
            '<a class="ui-btn ui-btn-primary" href="' + url + '" target="_blank" rel="noopener noreferrer">了解 Pro 完整版 →</a>' +
          "</div>" +
          '<h3 style="margin:0 0 8px;font-size:17px;font-weight:700;color:var(--text-1)">' + meta.title + "</h3>" +
          '<p style="margin:0 0 12px;font-size:14px;line-height:1.7;color:var(--text-2)">' + meta.summary + "</p>" +
          '<ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.7">' + listHtml + "</ul>" +
        "</div>" +
      "</div>"
    );
  }

  async function renderElasticPlan(c) {
    var caps = await loadCapabilities();
    c.innerHTML =
      renderHubHeader(
        "今日学习 · 计划中心",
        "开源社区版可使用传统 AI 计划；升级 Pro 解锁反内卷弹性周计划与休息护盾",
        [
          { page: "dashboard", label: "学习概览" },
          { page: "plan", label: "弹性周计划 (Pro)" },
          { page: "ai-plan", label: "传统 AI 计划" }
        ],
        "plan",
        '<button type="button" class="ui-btn" onclick="navigate(\'ai-plan\')">前往传统 AI 计划</button>'
      ) +
      renderProPreviewCard("elasticPlan", caps.upgradeUrl);
  }

  async function renderEssayLibrary(c) {
    var caps = await loadCapabilities();
    c.innerHTML =
      renderHubHeader(
        "论文备考 · 机考字数校验与事实卡库",
        "社区版提供免费机考 300/2500 字符硬限校验；个人项目事实卡与四维批改归属 Pro 完整版",
        [
          { page: "essay-insight", label: "论文考频与范文" },
          { page: "essay-library", label: "字数校验与事实卡" }
        ],
        "essay-library"
      ) +
      '<div class="stack">' +
        '<div class="content-card">' +
          '<div class="content-card-header"><h2 class="content-card-title">📏 机考论文字符数硬限检测（免费纯函数工具）</h2><span class="text-muted">摘要 ≤ 300 字 · 正文 ≤ 2500 字</span></div>' +
          '<div class="content-card-body">' +
            '<div style="display:grid;gap:12px">' +
              '<div>' +
                '<label style="display:block;font-weight:600;margin-bottom:6px;font-size:13px">摘要文本（硬限 300 字符）</label>' +
                '<textarea id="ce-abstract-input" rows="4" style="width:100%;padding:10px;border:1px solid var(--border-2);border-radius:8px;background:var(--bg-surface);color:var(--text-1);font-size:14px" placeholder="粘贴你的论文摘要..."></textarea>' +
              "</div>" +
              '<div>' +
                '<label style="display:block;font-weight:600;margin-bottom:6px;font-size:13px">正文文本（硬限 2500 字符）</label>' +
                '<textarea id="ce-body-input" rows="8" style="width:100%;padding:10px;border:1px solid var(--border-2);border-radius:8px;background:var(--bg-surface);color:var(--text-1);font-size:14px" placeholder="粘贴你的论文正文..."></textarea>' +
              "</div>" +
              '<div style="display:flex;align-items:center;gap:12px">' +
                '<button type="button" class="ui-btn ui-btn-primary" onclick="runCommunityCharCheck()">立即检测字符数硬限</button>' +
                '<span class="text-muted" style="font-size:12px">本地确定性统计，无需配置大模型 API Key</span>' +
              "</div>" +
              '<div id="ce-char-check-result"></div>' +
            "</div>" +
          "</div>" +
        "</div>" +
        renderProPreviewCard("essayWorkspace", caps.upgradeUrl) +
      "</div>";
  }

  async function runCommunityCharCheck() {
    var absEl = document.getElementById("ce-abstract-input");
    var bodyEl = document.getElementById("ce-body-input");
    var outEl = document.getElementById("ce-char-check-result");
    if (!outEl) return;
    try {
      var res = await fetch("/api/tools/char-limit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          abstractText: absEl ? absEl.value : "",
          bodyText: bodyEl ? bodyEl.value : ""
        })
      });
      var data = await res.json();
      var okAll = data.abstractOk && data.bodyOk;
      var warnHtml =
        data.warnings && data.warnings.length
          ? '<ul style="margin:8px 0 0;padding-left:18px;font-size:13px;color:var(--danger-6,#dc2626)">' +
            data.warnings.map(function (w) { return "<li>" + w + "</li>"; }).join("") +
            "</ul>"
          : '<div style="margin-top:6px;font-size:13px;color:var(--success-6,#16a34a)">✅ 字符数符合机考硬限要求</div>';
      outEl.innerHTML =
        '<div style="padding:12px 14px;border-radius:8px;background:var(--bg-surface-high);border:1px solid ' +
        (okAll ? "var(--success-4,#86efac)" : "var(--danger-4,#fca5a5)") +
        '">' +
          '<div style="font-weight:700;font-size:14px">摘要：' + data.abstractChars + " / " + data.abstractLimit +
          " 字 · 正文：" + data.bodyChars + " / " + data.bodyLimit + " 字 · 段落数：" + data.paragraphCount + "</div>" +
          warnHtml +
        "</div>";
    } catch (e) {
      outEl.innerHTML = '<div style="color:var(--danger-6)">检测失败：' + (e && e.message ? e.message : String(e)) + "</div>";
    }
  }

  async function loadCaseDrillStats() {
    var box = document.getElementById("case-drill-stats");
    if (!box) return;
    var caps = await loadCapabilities();
    box.innerHTML = renderProPreviewCard("caseDrills", caps.upgradeUrl);
  }

  window.loadCapabilities = loadCapabilities;
  window.renderProPreviewCard = renderProPreviewCard;
  window.renderElasticPlan = renderElasticPlan;
  window.renderEssayLibrary = renderEssayLibrary;
  window.runCommunityCharCheck = runCommunityCharCheck;
  window.loadCaseDrillStats = loadCaseDrillStats;
})();
