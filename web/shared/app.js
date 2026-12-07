/* ============================================================
   app.js - SPA Shell: Routing, Navigation, API, UI & Lazy Loaders
   ============================================================ */

const API = "/api";

function getDefaultExamDate() {
  const saved = localStorage.getItem("ruankao_buddy_exam_date");
  if (saved && /^\d{4}-\d{2}-\d{2}$/.test(saved)) return saved;
  const now = new Date();
  const y = now.getFullYear();
  const candidates = [`${y}-05-24`, `${y}-11-08`, `${y + 1}-05-24`];
  const today = new Date(y, now.getMonth(), now.getDate());
  for (const c of candidates) {
    const [cy, cm, cd] = c.split("-").map(Number);
    if (new Date(cy, cm - 1, cd) >= today) return c;
  }
  return `${y + 1}-05-24`;
}

/* 本地时区的整日差：避免 new Date("YYYY-MM-DD") 按 UTC 解析导致跨日 ±1 偏差 */
function daysUntilLocal(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ""));
  if (!m) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Math.round((target - today) / 86400000);
}

const state = {
  page: "dashboard",
  hp: 100, maxHp: 100,
  exp: 0, maxExp: 100,
  level: 1,
  coin: 0,
  streak: 0,
  examDate: getDefaultExamDate(),
  domains: [],
  territories: [],
  gameState: null
};

/* ── On-demand script loader (echarts, mermaid) ── */
const _loadedScripts = {};
function ensureScript(src, globalName) {
  if (globalName && window[globalName]) return Promise.resolve(window[globalName]);
  if (_loadedScripts[src]) return _loadedScripts[src];
  _loadedScripts[src] = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve(globalName ? window[globalName] : true);
    s.onerror = () => {
      delete _loadedScripts[src];
      reject(new Error("Failed to load " + src));
    };
    document.head.appendChild(s);
  });
  return _loadedScripts[src];
}

function ensureEcharts() {
  return ensureScript("assets/echarts.min.js", "echarts");
}

function ensureMermaid() {
  return ensureScript("https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js", "mermaid");
}

function getCssVar(name, fallback) {
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback || "";
}

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === "function") {
    try { window.lucide.createIcons(); } catch (e) {}
  }
}

function iconHtml(name, size, extraStyle) {
  const sz = size || 16;
  const st = "width:" + sz + "px;height:" + sz + "px;display:inline-block;vertical-align:-3px;flex-shrink:0;" + (extraStyle || "");
  return '<i data-lucide="' + name + '" aria-hidden="true" style="' + st + '"></i>';
}

/* ── In-page Toast & Modal helpers (replace native alert/confirm/prompt) ── */
function showToast(message, type) {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const item = document.createElement("div");
  item.className = "toast-item" + (type ? " toast-" + type : "");
  item.setAttribute("role", type === "error" ? "alert" : "status");
  item.textContent = String(message);
  container.appendChild(item);
  setTimeout(() => {
    item.style.opacity = "0";
    item.style.transition = "opacity 200ms ease";
    setTimeout(() => item.remove(), 220);
  }, 3200);
}

function closeModal() {
  const el = document.getElementById("app-modal");
  if (!el) return;
  el.hidden = true;
  el.innerHTML = "";
}

function showModal(opts) {
  const el = document.getElementById("app-modal");
  if (!el) return;
  const title = opts.title || "提示";
  const confirmText = opts.confirmText || "确定";
  const cancelText = opts.cancelText === null ? null : (opts.cancelText || "取消");
  const danger = !!opts.danger;
  const maxWidth = opts.maxWidth || "440px";

  el.innerHTML =
    '<div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="modal-title-text" style="max-width:' + maxWidth + '">' +
      '<div class="modal-header">' +
        '<span id="modal-title-text">' + title + '</span>' +
        '<button type="button" class="ui-btn ui-btn-sm" style="border:none;padding:4px 8px;min-height:32px" aria-label="关闭" id="modal-close-x">✕</button>' +
      '</div>' +
      '<div class="modal-body" id="modal-body-slot">' + (opts.bodyHtml || "") + '</div>' +
      '<div class="modal-footer">' +
        (cancelText ? '<button type="button" class="ui-btn" id="modal-cancel-btn">' + cancelText + '</button>' : '') +
        (opts.extraFooterHtml || '') +
        '<button type="button" class="ui-btn ' + (danger ? 'ui-btn-danger-outline' : 'ui-btn-primary') + '" id="modal-confirm-btn">' + confirmText + '</button>' +
      '</div>' +
    '</div>';
  el.hidden = false;

  const finish = async (confirmed) => {
    if (confirmed && typeof opts.onConfirm === "function") {
      const keepOpen = await opts.onConfirm(el);
      if (keepOpen === false) return;
    } else if (!confirmed && typeof opts.onCancel === "function") {
      opts.onCancel();
    }
    closeModal();
  };

  document.getElementById("modal-close-x").onclick = () => finish(false);
  const cancelBtn = document.getElementById("modal-cancel-btn");
  if (cancelBtn) cancelBtn.onclick = () => finish(false);
  document.getElementById("modal-confirm-btn").onclick = () => finish(true);
  el.onclick = (e) => { if (e.target === el) finish(false); };

  if (typeof opts.onOpen === "function") {
    opts.onOpen(el);
  } else {
    const firstInput = el.querySelector("input:not([disabled]), textarea:not([disabled]), select:not([disabled])");
    if (firstInput) firstInput.focus();
    else document.getElementById("modal-confirm-btn").focus();
  }
}

function showConfirm(message, opts) {
  return new Promise((resolve) => {
    const o = opts || {};
    const safeMsg = String(message).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
    showModal({
      title: o.title || "请确认",
      bodyHtml: "<p>" + safeMsg + "</p>",
      confirmText: o.confirmText || "确定",
      cancelText: o.cancelText || "取消",
      danger: !!o.danger,
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false)
    });
  });
}

/* ── Mobile Drawer Nav ── */
function toggleMobileNav() {
  const nav = document.getElementById("app-sidenav");
  const backdrop = document.getElementById("sidenav-backdrop");
  const btn = document.getElementById("nav-toggle-btn");
  if (!nav) return;
  const isOpen = nav.classList.toggle("open");
  if (backdrop) backdrop.classList.toggle("open", isOpen);
  if (btn) btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
}

function closeMobileNav() {
  const nav = document.getElementById("app-sidenav");
  const backdrop = document.getElementById("sidenav-backdrop");
  const btn = document.getElementById("nav-toggle-btn");
  if (nav) nav.classList.remove("open");
  if (backdrop) backdrop.classList.remove("open");
  if (btn) btn.setAttribute("aria-expanded", "false");
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeMobileNav();
    const modal = document.getElementById("app-modal");
    if (modal && !modal.hidden) closeModal();
  }
});

/* ── API Helpers ── */
function makeApiError(status, errBody, fallbackMsg) {
  const msg = (errBody && (errBody.message || errBody.error)) || fallbackMsg || String(status);
  const error = new Error(typeof msg === "string" ? msg : JSON.stringify(msg).substring(0, 200));
  error.status = status;
  if (errBody && errBody.code) error.code = errBody.code;
  if (errBody && errBody.reason) error.reason = errBody.reason;
  return error;
}

async function apiGet(path) {
  const res = await fetch(API + path);
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw makeApiError(res.status, err, String(res.status));
  }
  const json = await res.json();
  return json.data ?? json;
}

async function apiPost(path, body) {
  const res = await fetch(API + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    let errBody = null;
    let fallback = String(res.status);
    try { errBody = await res.json(); } catch(e) { try { fallback = await res.text(); } catch(e2) {} }
    throw makeApiError(res.status, errBody, fallback);
  }
  return res.json();
}

async function apiPut(path, body) {
  const res = await fetch(API + path, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body || {})
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw makeApiError(res.status, err, String(res.status));
  }
  const json = await res.json();
  return json.data ?? json;
}

async function apiDelete(path) {
  const res = await fetch(API + path, { method: "DELETE" });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw makeApiError(res.status, err, String(res.status));
  }
  return res.json();
}

/* ── Web AI Status & Host Agent Handoff (P0) ── */
let _webAiStatusCache = null;

function invalidateWebAiStatus() {
  _webAiStatusCache = null;
}

async function getWebAiStatus(forceRefresh) {
  if (_webAiStatusCache && !forceRefresh) return _webAiStatusCache;
  try {
    const data = await apiGet("/llm/settings");
    const configs = (data && Array.isArray(data.configs)) ? data.configs : [];
    const active = configs.find((c) => c.id === data.activeId && c.enabled) || configs.find((c) => c.active && c.enabled);
    if (!active) {
      _webAiStatusCache = { configured: false, provider: "NONE", reason: "NOT_CONFIGURED" };
    } else if (active.provider === "MOCK") {
      _webAiStatusCache = { configured: false, provider: "MOCK", reason: "MOCK_MODE" };
    } else {
      const needsKey = active.provider !== "OPENAI_COMPAT";
      const hasEndpoint = Boolean(active.baseUrl && String(active.baseUrl).trim() && active.model && String(active.model).trim());
      if (!hasEndpoint) {
        _webAiStatusCache = { configured: false, provider: active.provider, reason: "CONFIG_INCOMPLETE" };
      } else if (needsKey && !active.hasApiKey) {
        _webAiStatusCache = { configured: false, provider: active.provider, reason: "MISSING_API_KEY" };
      } else {
        _webAiStatusCache = { configured: true, provider: active.provider, reason: "READY" };
      }
    }
  } catch (e) {
    _webAiStatusCache = { configured: false, provider: "UNKNOWN", reason: "CHECK_FAILED" };
  }
  return _webAiStatusCache;
}

function isLlmUnavailableError(err) {
  if (!err) return false;
  if (err.code === "LLM_UNAVAILABLE" || err.status === 503) return true;
  const msg = String(err.message || "");
  return msg.indexOf("LLM_UNAVAILABLE") >= 0 || msg.indexOf("未配置 API Key") >= 0 || msg.indexOf("未配置 Base URL") >= 0;
}

function _escapeAttr(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function copyAgentPromptFromBtn(btn) {
  const text = btn && btn.getAttribute ? btn.getAttribute("data-prompt") : String(btn || "");
  if (!text) return;
  let copied = false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch (e) {}
  }
  if (!copied) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      copied = document.execCommand("copy");
      document.body.removeChild(ta);
    } catch (e) {}
  }
  if (copied) {
    showToast("指令已复制，直接粘贴到左侧 AI 对话框发送即可", "success");
    if (btn && btn.tagName === "BUTTON") {
      const orig = btn.textContent;
      btn.textContent = "✓ 已复制指令";
      setTimeout(() => { btn.textContent = orig; }, 1800);
    }
  } else {
    showToast("自动复制失败，请手动选中上方指令复制", "error");
  }
}

function renderAgentHandoffCard(opts) {
  const o = opts || {};
  const title = o.title || "推荐在左侧 AI 对话中完成";
  const prompt = o.prompt || "";
  const compact = !!o.compact;
  const errorNote = o.errorNote ? '<div style="font-size:12px;color:var(--warning-6,#b45309);margin-top:6px">网页独立模型状态：' + _escapeAttr(o.errorNote) + '</div>' : '';
  const pad = compact ? "14px 16px" : "20px 22px";
  const secondaryBtns =
    '<button type="button" class="ui-btn ui-btn-sm" onclick="navigate(\'llm-settings\')">⚙️ 配置网页独立 AI（可选）</button>' +
    (o.fallbackLabel && o.fallbackOnclick
      ? '<button type="button" class="ui-btn ui-btn-sm" onclick="' + _escapeAttr(o.fallbackOnclick) + '">' + _escapeAttr(o.fallbackLabel) + '</button>'
      : '') +
    (o.retryOnclick
      ? '<button type="button" class="ui-btn ui-btn-sm" onclick="' + _escapeAttr(o.retryOnclick) + '">重试</button>'
      : '');

  return (
    '<div style="padding:' + pad + ';background:var(--primary-1,#eef4ff);border:1px solid var(--primary-3,#bfdbfe);border-radius:10px;text-align:left">' +
      '<div style="display:flex;align-items:center;gap:8px;font-weight:700;font-size:' + (compact ? '14px' : '15px') + ';color:var(--text-1)">' +
        '<span>💬</span><span>' + _escapeAttr(title) + '</span>' +
      '</div>' +
      '<p style="margin:6px 0 10px;font-size:13px;line-height:1.6;color:var(--text-2)">' +
        '当前网页未配置独立大模型 Key。如果你正在 WorkBuddy 等 AI 宿主中使用「软考搭子」，<strong>无需额外配置 API Key</strong>，直接把下方指令发给左侧 AI 助手即可：' +
      '</p>' +
      '<div style="padding:10px 12px;background:var(--bg-card,#fff);border:1px dashed var(--primary-4,#93c5fd);border-radius:8px;font-size:13px;line-height:1.6;color:var(--text-1);user-select:all;word-break:break-word">' +
        _escapeAttr(prompt) +
      '</div>' +
      errorNote +
      '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;align-items:center">' +
        '<button type="button" class="ui-btn ui-btn-primary ui-btn-sm" data-prompt="' + _escapeAttr(prompt) + '" onclick="copyAgentPromptFromBtn(this)">📋 复制指令去对话问</button>' +
        secondaryBtns +
      '</div>' +
    '</div>'
  );
}

function safeImageUrl(url) {
  if (!url) return "";
  const u = String(url).trim();
  if (!u) return "";
  if (/^(https?:\/\/|\/uploads\/|data:image\/)/i.test(u)) return u;
  return "";
}

function renderQuestionImageHtml(url) {
  const safe = safeImageUrl(url);
  if (!safe) return "";
  return '<div class="quiz-stem-image" style="margin:0 0 12px 0;text-align:center">' +
         '<img src="' + safe + '" alt="题目配图" loading="lazy" ' +
         'style="max-width:100%;max-height:360px;border-radius:8px;border:1px solid var(--border-2);background:var(--bg-surface-low);object-fit:contain" ' +
         'onerror="this.parentNode.style.display=\'none\'"></div>';
}

const NAV_PARENT_MAP = {
  "dashboard": "dashboard",
  "plan": "dashboard",
  "ai-plan": "dashboard",
  "quiz": "quiz",
  "memory": "memory",
  "simulation": "simulation",
  "mcq-insight": "mcq-insight",
  "case-study": "case-study",
  "case-mindmap": "case-study",
  "case-drills": "case-study",
  "essay-insight": "essay-insight",
  "memory-palace": "essay-insight",
  "essay-library": "essay-insight",
  "past-exams": "past-exams",
  "kp-graph": "past-exams",
  "diagnosis": "diagnosis",
  "data": "diagnosis",
  "settings": "settings",
  "llm-settings": "settings",
  "bank": "settings"
};

function navigate(page) {
  const target = page === "settings" ? "llm-settings" : page;
  state.page = target;
  window.location.hash = target;
  closeMobileNav();
  renderNav();
  renderPage();
}

function renderNav() {
  const parentKey = NAV_PARENT_MAP[state.page] || "dashboard";
  document.querySelectorAll(".sidenav-item").forEach(el => {
    const isActive = el.dataset.page === parentKey;
    el.classList.toggle("active", isActive);
    if (isActive) el.setAttribute("aria-current", "page");
    else el.removeAttribute("aria-current");
  });
}

function updateHUD() {
  const hp = document.getElementById("hud-hp");
  const exp = document.getElementById("hud-exp");
  const coin = document.getElementById("hud-coin");
  const level = document.getElementById("hud-level");
  if (hp) hp.textContent = state.hp + "/" + state.maxHp;
  if (exp) exp.textContent = state.exp + "/" + state.maxExp;
  if (coin) coin.textContent = state.coin;
  if (level) level.textContent = "Lv." + state.level;
}

function updateBottomBar() {
  const days = document.getElementById("bottombar-days");
  const streak = document.getElementById("bottombar-streak");
  const btn = document.getElementById("bottombar-exam-btn");
  if (days) {
    const d = daysUntilLocal(state.examDate);
    days.textContent = d == null || d < 0 ? 0 : d;
    if (btn) btn.title = "目标考试日期：" + state.examDate + "（点击自定义）";
  }
  if (streak) streak.textContent = state.streak;
}

function editExamDate() {
  showModal({
    title: "设置目标考试日期",
    bodyHtml:
      '<label for="exam-date-input" style="display:block;font-size:14px;color:var(--text-2);margin-bottom:8px">请选择你的目标软考日期：</label>' +
      '<input id="exam-date-input" type="date" value="' + state.examDate + '" style="width:100%;padding:10px 12px;border:1px solid var(--border-2);border-radius:8px;font-size:14px;color:var(--text-1);background:var(--bg-card)">',
    confirmText: "保存日期",
    onConfirm: async () => {
      const val = (document.getElementById("exam-date-input")?.value || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(val) || isNaN(new Date(val).getTime())) {
        showToast("请选择有效的日期", "error");
        return false;
      }
      state.examDate = val;
      localStorage.setItem("ruankao_buddy_exam_date", val);
      updateBottomBar();
      /* 同步弹性计划档案（saveProfile 为合入语义，仅更新考期，不动时间模式/底子），保证计划横幅与底栏口径一致 */
      try {
        await apiPost("/plan/elastic/profile", { examDate: val });
      } catch (e) {
        showToast("考期已保存，但学习计划档案同步失败，弹性计划可能仍用旧考期", "error");
      }
      showToast("目标考试日期已更新为 " + val, "success");
    }
  });
}

function applyGameState(gameState, overrideHp) {
  if (!gameState) return;
  if (typeof overrideHp === "number") {
    state.hp = overrideHp;
  } else if (gameState.hp != null) {
    state.hp = gameState.hp;
  }
  state.maxHp = gameState.maxHp ?? 100;
  state.exp = gameState.exp ?? 0;
  state.maxExp = gameState.nextExp ?? gameState.maxExp ?? 100;
  state.level = gameState.level ?? 1;
  state.coin = gameState.gold ?? gameState.coin ?? 0;
  state.streak = gameState.loginStreak ?? gameState.streak ?? 0;
}

async function syncGameHUD(overrideHp) {
  if (typeof overrideHp === "number") {
    state.hp = overrideHp;
    updateHUD();
  }
  try {
    const gameState = await apiGet("/game/state");
    applyGameState(gameState, overrideHp);
    updateHUD();
    updateBottomBar();
  } catch (_) {}
}

async function init() {
  try {
    const [domains, territories, gameState, appConfig] = await Promise.all([
      apiGet("/domains").catch(() => []),
      apiGet("/territories").catch(() => []),
      apiGet("/game/state").catch(() => null),
      apiGet("/config").catch(() => null)
    ]);
    state.domains = Array.isArray(domains) ? domains : [];
    state.territories = Array.isArray(territories) ? territories : [];
    if (!localStorage.getItem("ruankao_buddy_exam_date") && appConfig && appConfig.examDate) {
      state.examDate = appConfig.examDate;
    }
    applyGameState(gameState);
  } catch (e) {
    console.warn("Backend unavailable, using defaults");
  }

  const rawHash = window.location.hash.slice(1) || "dashboard";
  state.page = rawHash === "settings" ? "llm-settings" : rawHash;
  updateHUD();
  updateBottomBar();
  renderNav();
  refreshIcons();
  renderPage();
}

window.addEventListener("hashchange", () => {
  const rawHash = window.location.hash.slice(1) || "dashboard";
  const page = rawHash === "settings" ? "llm-settings" : rawHash;
  if (page !== state.page) {
    state.page = page;
    closeMobileNav();
    renderNav();
    renderPage();
  }
});

window.addEventListener("DOMContentLoaded", init);
window.navigate = navigate;
window.editExamDate = editExamDate;
window.toggleMobileNav = toggleMobileNav;
window.closeMobileNav = closeMobileNav;
window.ensureEcharts = ensureEcharts;
window.ensureMermaid = ensureMermaid;
window.getCssVar = getCssVar;
window.refreshIcons = refreshIcons;
window.iconHtml = iconHtml;
window.showToast = showToast;
window.showModal = showModal;
window.showConfirm = showConfirm;
window.closeModal = closeModal;
window.apiGet = apiGet;
window.apiPost = apiPost;
window.apiPut = apiPut;
window.apiDelete = apiDelete;
window.state = state;
