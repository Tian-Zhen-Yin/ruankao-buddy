/* ============================================================
   pages-community.js - Community Edition UI Extensions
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

  async function renderEssayLibrary(c) {
    c.innerHTML =
      renderHubHeader(
        "论文 · 字数硬限校验",
        "本地确定性统计摘要与正文字符数，对照软考机考硬限提前避坑",
        [
          { page: "essay-insight", label: "考频与回归洞察" },
          { page: "memory-palace", label: "记忆宫殿 · 空间背诵" },
          { page: "essay-library", label: "字数硬限校验" }
        ],
        "essay-library"
      ) +
      '<div class="stack">' +
        '<div class="content-card">' +
          '<div class="content-card-header"><h2 class="content-card-title">📏 机考论文字符数硬限检测</h2><span class="text-muted">摘要 ≤ 300 字 · 正文 ≤ 2500 字</span></div>' +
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
                '<span class="text-muted" style="font-size:12px">本地纯函数统计，无需配置大模型 API Key</span>' +
              "</div>" +
              '<div id="ce-char-check-result"></div>' +
            "</div>" +
          "</div>" +
        "</div>" +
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

  function loadCaseDrillStats() {
    var box = document.getElementById("case-drill-stats");
    if (!box) return;
    var card = box.closest ? box.closest(".content-card") : box.parentElement;
    if (card) card.style.display = "none";
  }

  function mountSubtleResourceLink() {
    var footer = document.querySelector(".sidenav-footer");
    if (!footer || document.getElementById("ce-resource-link")) return;
    loadCapabilities().then(function (caps) {
      if (document.getElementById("ce-resource-link")) return;
      var url = (caps && caps.upgradeUrl) || DEFAULT_UPGRADE_URL;
      var link = document.createElement("a");
      link.id = "ce-resource-link";
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.style.cssText =
        "display:block;margin-top:6px;padding:6px 10px;font-size:12px;color:var(--text-3);text-decoration:none;border-radius:6px;transition:color .15s";
      link.textContent = "完整备考资料包 ↗";
      link.onmouseenter = function () { link.style.color = "var(--primary-6)"; };
      link.onmouseleave = function () { link.style.color = "var(--text-3)"; };
      footer.appendChild(link);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountSubtleResourceLink);
  } else {
    mountSubtleResourceLink();
  }

  // Note: renderElasticPlan is intentionally omitted in Community Edition so the
  // "本周学习计划" tab directly opens the built-in free AI study plan view.
  window.loadCapabilities = loadCapabilities;
  window.renderEssayLibrary = renderEssayLibrary;
  window.runCommunityCharCheck = runCommunityCharCheck;
  window.loadCaseDrillStats = loadCaseDrillStats;
})();
