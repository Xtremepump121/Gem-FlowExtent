// Модуль Flow Geo Skip (перенесён из отдельного расширения).
// Патчит фронтенд Flow на лету; если патч не сработал — вызывает globalThis.onFlowFailure,
// который в background.js переключает Flow на прокси.
// Ожидает от background.js: refreshGlobalBadge(), isFlowViaProxy(), onFlowFailure(tabId, reason).

const FLOW_HOME = "https://flow.google.com/";
const FLOW_HOST = "flow.google.com";
const FLOW_URL_PATTERN = /^https:\/\/flow\.google\.com\//;
const TARGET_HOST = "www.gstatic.com";
const TARGET_BUNDLE_MARKER = "AiSandboxAngularFrontend";
const TARGET_BUNDLE_SUFFIX = "/m=_b";
const CDP_VERSION = "1.3";
const INTERCEPT_TIMEOUT_MS = 20000;
const SUCCESS_BADGE_MS = 2500;
const UNSUPPORTED_REDIRECT_COOLDOWN_MS = 15000;

const sessions = new Map();
const lastUnsupportedRedirectAt = new Map();
let flowEnabled = true;

const logsHistory = [];
function addLog(level, message, data = null) {
  const time = new Date().toLocaleTimeString();
  logsHistory.push({ time, level, message, data });
  if (logsHistory.length > 100) logsHistory.shift();
  // Пишем через console.log: console.error/warn Chrome показывает на странице расширений
  // как «Ошибки», а это ожидаемые события (патч не сработал → Flow уходит на прокси).
  // Полный журнал — в storage (recentLogs) и в showLogs().
  const prefix = `[FlowGeoSkip ${time} ${level.toUpperCase()}]`;
  if (data !== null) console.log(prefix, message, data);
  else console.log(prefix, message);
  chrome.storage.local.set({ recentLogs: logsHistory }).catch(() => {});
}

globalThis.showLogs = async function () {
  const data = await chrome.storage.local.get(["recentLogs", "lastError", "lastPatchedUrl", "lastRunAt", "flowPatch"]);
  console.log("=== FlowGeoSkip Diagnostic State ===", data);
  console.table(data.recentLogs || []);
  return data;
};

const STATUS = {
  OFF: { text: "OFF", color: "#5f6368", title: "Flow: патч выключен." },
  ON: { text: "ON", color: "#1a73e8", title: "Flow: патч включён." },
  RUN: { text: "RUN", color: "#f9ab00", title: "Flow: подготовка патча…" },
  OK: { text: "OK", color: "#188038", title: "Flow: патч применён." },
  PRX: { text: "PRX", color: "#9334e6", title: "Flow: патч не сработал, открываю через прокси." },
  ERR: { text: "ERR", color: "#d93025", title: "Flow: ошибка." }
};

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

// Понятные причины частых сбоев отладчика.
function friendlyDebuggerError(msg) {
  if (/another debugger|already attached/i.test(msg)) {
    return "Вкладку Flow уже отлаживает другой инструмент: закройте DevTools (F12) или выключите расширения, которые управляют вкладками, и откройте Flow снова.";
  }
  if (/cannot access|cannot attach/i.test(msg)) return "Chrome не дал подключиться к вкладке Flow. Обновите вкладку и попробуйте снова.";
  if (/no tab with id/i.test(msg)) return "Вкладка Flow была закрыта.";
  return msg;
}

async function setStatus(tabId, statusName, detail) {
  if (!Number.isInteger(tabId)) return refreshGlobalBadge();
  const status = STATUS[statusName] || STATUS.ON;
  const title = detail ? `${status.title} ${detail}` : status.title;
  addLog(statusName === "ERR" ? "error" : "info", `Status [${statusName}] for tab ${tabId}${detail ? ` (${detail})` : ""}`);
  try {
    await Promise.all([
      chrome.action.setBadgeBackgroundColor({ tabId, color: status.color }),
      chrome.action.setBadgeText({ tabId, text: status.text }),
      chrome.action.setTitle({ tabId, title })
    ]);
  } catch {
    // Вкладка могла закрыться.
  }
}

function isFlowUrl(url) {
  return FLOW_URL_PATTERN.test(url || "");
}

function isUnsupportedCountryUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.hostname === FLOW_HOST && /\/(?:unsupported-country)\/?$/.test(parsed.pathname);
  } catch {
    return false;
  }
}

function redirectedRecently(tabId) {
  return Date.now() - (lastUnsupportedRedirectAt.get(tabId) || 0) < UNSUPPORTED_REDIRECT_COOLDOWN_MS;
}

function isTargetBundle(url) {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname === TARGET_HOST &&
      parsed.pathname.includes(TARGET_BUNDLE_MARKER) &&
      parsed.pathname.endsWith(TARGET_BUNDLE_SUFFIX)
    );
  } catch {
    return false;
  }
}

function decodeResponseBody(response) {
  if (!response.base64Encoded) return response.body;
  const binary = atob(response.body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function encodeBase64(text) {
  const bytes = new TextEncoder().encode(text);
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return { body: btoa(binary), byteLength: bytes.byteLength };
}

function buildResponseHeaders(headers, byteLength) {
  const replaced = new Set(["age", "cache-control", "content-encoding", "content-length", "content-md5", "etag", "transfer-encoding"]);
  const result = (headers || []).filter((h) => !replaced.has(h.name.toLowerCase()));
  result.push({ name: "Cache-Control", value: "no-store" });
  result.push({ name: "Content-Length", value: String(byteLength) });
  return result;
}

async function send(tabId, method, params) {
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

async function detach(tabId, finalStatus, detail) {
  addLog("info", `Detaching debugger from tab ${tabId}. Final status: ${finalStatus}`);
  const session = sessions.get(tabId);
  if (session?.timeoutId) clearTimeout(session.timeoutId);
  sessions.delete(tabId);

  try { await send(tabId, "Fetch.disable"); } catch {}
  try { await send(tabId, "Network.setCacheDisabled", { cacheDisabled: false }); } catch {}
  try { await chrome.debugger.detach({ tabId }); } catch {}

  await setStatus(tabId, finalStatus, detail);

  if (finalStatus === "OK" && flowEnabled) {
    setTimeout(() => {
      if (flowEnabled && !sessions.has(tabId)) void setStatus(tabId, "ON");
    }, SUCCESS_BADGE_MS);
  }
}

async function failSession(tabId, detail) {
  addLog("error", `Session failed on tab ${tabId}: ${detail}`);
  try {
    await chrome.storage.local.set({ lastError: detail, lastRunAt: new Date().toISOString() });
  } catch {}
  await detach(tabId, "ERR", detail);
  await onFlowFailure(tabId, detail);
}

async function completeSession(tabId, url) {
  const session = sessions.get(tabId);
  const shouldReturnHome = session?.returnHome === true;
  const redirectWasSuppressed = session?.redirectSuppressed === true;
  const suppressedMsg = "Flow повторно перенаправил на unsupported-country.";

  addLog(redirectWasSuppressed ? "warn" : "info",
    redirectWasSuppressed ? `Repeated unsupported-country redirect on tab ${tabId}` : `Session completed on tab ${tabId} for ${url}`);

  try {
    await chrome.storage.local.set({
      lastError: redirectWasSuppressed ? suppressedMsg : null,
      lastPatchedUrl: url,
      lastRunAt: new Date().toISOString()
    });
  } catch {}

  await detach(tabId, redirectWasSuppressed ? "ERR" : "OK", redirectWasSuppressed ? suppressedMsg : undefined);

  if (redirectWasSuppressed) {
    await onFlowFailure(tabId, suppressedMsg);
    return;
  }

  if (shouldReturnHome && flowEnabled) {
    lastUnsupportedRedirectAt.set(tabId, Date.now());
    addLog("info", `Navigating tab ${tabId} back to Flow home`);
    try { await chrome.tabs.update(tabId, { url: FLOW_HOME }); } catch {}
  }
}

async function continueOriginal(tabId, requestId) {
  try { await send(tabId, "Fetch.continueRequest", { requestId }); } catch {}
}

async function handlePausedResponse(source, params) {
  const tabId = source.tabId;
  const session = sessions.get(tabId);
  if (!session) return;

  const reqUrl = params.request?.url || "";
  if (!isTargetBundle(reqUrl)) {
    await continueOriginal(tabId, params.requestId);
    return;
  }
  if (session.handling) {
    await continueOriginal(tabId, params.requestId);
    return;
  }
  session.handling = true;
  addLog("info", `Target bundle detected. Status: ${params.responseStatusCode}, URL: ${reqUrl}`);

  let fulfilled = false;
  try {
    if (!params.responseStatusCode || params.responseStatusCode < 200 || params.responseStatusCode >= 300) {
      throw new Error(`Unexpected bundle response status: ${params.responseStatusCode || "unknown"}.`);
    }
    const response = await send(tabId, "Fetch.getResponseBody", { requestId: params.requestId });
    const patchResult = FlowPatch.patchSource(decodeResponseBody(response));
    if (!patchResult.ok) throw new Error(patchResult.error);

    const encoded = encodeBase64(patchResult.source);
    await send(tabId, "Fetch.fulfillRequest", {
      requestId: params.requestId,
      responseCode: params.responseStatusCode,
      responsePhrase: params.responseStatusText || "OK",
      responseHeaders: buildResponseHeaders(params.responseHeaders, encoded.byteLength),
      body: encoded.body
    });
    fulfilled = true;
    addLog("info", "Patched response delivered.");
    await completeSession(tabId, reqUrl);
  } catch (error) {
    if (!fulfilled) await continueOriginal(tabId, params.requestId);
    await failSession(tabId, errorMessage(error));
  }
}

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (method === "Fetch.requestPaused" && Number.isInteger(source.tabId)) void handlePausedResponse(source, params);
});

chrome.debugger.onDetach.addListener((source, reason) => {
  if (!Number.isInteger(source.tabId)) return;
  const session = sessions.get(source.tabId);
  if (!session) return;
  if (session.timeoutId) clearTimeout(session.timeoutId);
  sessions.delete(source.tabId);
  addLog("warn", `Debugger detached from tab ${source.tabId}: ${reason}`);
  void setStatus(source.tabId, flowEnabled ? "ERR" : "OFF", `Отладчик отключён: ${reason}.`);
});

async function startSession(tabId, navigationUrl) {
  if (!flowEnabled || !Number.isInteger(tabId) || sessions.has(tabId)) return;

  const targetUrl = isFlowUrl(navigationUrl) ? navigationUrl : FLOW_HOME;
  addLog("info", `Starting session for tab ${tabId} -> ${targetUrl}`);
  await setStatus(tabId, "RUN");

  try {
    await chrome.debugger.attach({ tabId }, CDP_VERSION);

    const timeoutId = setTimeout(() => {
      if (sessions.has(tabId)) void failSession(tabId, "Целевой файл не перехвачен за 20 секунд.");
    }, INTERCEPT_TIMEOUT_MS);

    sessions.set(tabId, { handling: false, timeoutId, returnHome: false, redirectSuppressed: false });

    try { await send(tabId, "Page.stopLoading"); } catch {}

    await send(tabId, "Page.enable");
    await send(tabId, "Network.enable");
    await send(tabId, "Network.setCacheDisabled", { cacheDisabled: true });
    await send(tabId, "Fetch.enable", {
      patterns: [{ urlPattern: "*://www.gstatic.com/*AiSandboxAngularFrontend*/m=_b", resourceType: "Script", requestStage: "Response" }]
    });
    await send(tabId, "Page.navigate", { url: targetUrl });
  } catch (error) {
    const detail = friendlyDebuggerError(errorMessage(error));
    addLog("error", `Failed to start session on tab ${tabId}: ${detail}`);
    if (sessions.has(tabId)) {
      await failSession(tabId, detail);
    } else {
      try { await chrome.debugger.detach({ tabId }); } catch {}
      await chrome.storage.local.set({ lastError: detail, lastRunAt: new Date().toISOString() });
      await setStatus(tabId, "ERR", detail);
      await onFlowFailure(tabId, detail);
    }
  }
}

// Открыть Flow (или переключиться на открытую вкладку) и перезагрузить её.
async function openFlow() {
  const existing = await chrome.tabs.query({ url: `${FLOW_HOME}*` });
  let tab = existing[0];
  if (tab && Number.isInteger(tab.id)) {
    await chrome.tabs.update(tab.id, { active: true });
    if (Number.isInteger(tab.windowId)) await chrome.windows.update(tab.windowId, { focused: true });
    if (flowEnabled && !(await isFlowViaProxy())) return startSession(tab.id, tab.url);
    return chrome.tabs.reload(tab.id);
  }
  tab = await chrome.tabs.create({ active: true, url: FLOW_HOME });
}

async function stopAllFlowSessions() {
  await Promise.all([...sessions.keys()].map((tabId) => detach(tabId, "OFF", "Патч выключен.")));
}

async function loadFlowEnabled() {
  const stored = await chrome.storage.local.get("flowPatch");
  flowEnabled = stored.flowPatch !== false;
  if (typeof stored.flowPatch !== "boolean") await chrome.storage.local.set({ flowPatch: true });
}

let flowReady = Promise.resolve();
function flowInit() {
  flowReady = loadFlowEnabled();
  return flowReady;
}

chrome.webNavigation.onBeforeNavigate.addListener(
  (details) => {
    if (details.frameId !== 0) return;

    const session = sessions.get(details.tabId);
    if (session) {
      if (isUnsupportedCountryUrl(details.url)) {
        if (redirectedRecently(details.tabId)) session.redirectSuppressed = true;
        else session.returnHome = true;
      }
      return;
    }

    void flowReady.then(async () => {
      // Flow уже идёт через прокси — патч не нужен.
      if (await isFlowViaProxy()) {
        if (isUnsupportedCountryUrl(details.url)) {
          return setStatus(details.tabId, "ERR", "Даже через прокси Flow недоступен: проверьте страну прокси.");
        }
        return setStatus(details.tabId, "PRX", "");
      }
      if (!flowEnabled) return undefined;

      if (isUnsupportedCountryUrl(details.url) && redirectedRecently(details.tabId)) {
        const msg = "Flow повторно перенаправил на unsupported-country.";
        await setStatus(details.tabId, "ERR", msg);
        return onFlowFailure(details.tabId, msg);
      }
      return startSession(details.tabId, isUnsupportedCountryUrl(details.url) ? FLOW_HOME : details.url);
    });
  },
  { url: [{ schemes: ["https"], hostEquals: FLOW_HOST }] }
);

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local" || !changes.flowPatch) return;
  flowEnabled = changes.flowPatch.newValue !== false;
  if (!flowEnabled) void stopAllFlowSessions();
});
