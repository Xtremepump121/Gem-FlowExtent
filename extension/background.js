importScripts("parser.js", "patch.js", "flow.js");

// Домены Gemini, которые идут через прокси (поддомены включаются автоматически).
const DEFAULT_DOMAINS = [
  "gemini.google.com",
  "bard.google.com",
  "aistudio.google.com",
  "makersuite.google.com",
  "alkalimakersuite-pa.clients6.google.com",
  "generativelanguage.googleapis.com",
  "robinfrontend-pa.googleapis.com",
  "proactivebackend-pa.googleapis.com",
  "assistant-s3-pa.googleapis.com",
  "geller-pa.googleapis.com",
  // Бэкенд чата Gemini и проверка от ботов: без них страница открывается,
  // но отправка сообщения падает с «Что-то пошло не так» (запросы шли с другого IP).
  "geminiweb-pa.clients6.google.com",
  "waa-pa.clients6.google.com",
  "signaler-pa.clients6.google.com",
  "push.clients6.google.com",
  "content-push.googleapis.com"
];
// Увеличивайте при добавлении доменов в DEFAULT_DOMAINS — новые домены
// добавятся и пользователям, у которых список уже сохранён.
const DOMAINS_REV = 2;

// Домены Flow — идут через прокси только если патч не сработал (или выключен).
const FLOW_DOMAINS = ["flow.google.com", "labs.google", "aisandbox-pa.googleapis.com"];

// Сервис определения IP — используется только при проверке соединения.
const TEST_IP_URL = "https://ipwho.is/";
const TEST_DOMAINS = ["ipwho.is", "ipinfo.io"]; // ipinfo.io — запасной, если ipwho.is ограничил запросы

const DEFAULTS = {
  enabled: false, // Gemini через прокси
  scheme: "PROXY", // PROXY (http), HTTPS, SOCKS5, SOCKS4
  host: "",
  port: "",
  username: "",
  password: "",
  backups: "", // запасные прокси, по одному в строке (любой формат)
  domains: DEFAULT_DOMAINS,
  geminiPatch: false, // патч Gemini (эксперимент)
  flowPatch: true, // патч Flow
  flowProxyFallback: true // Flow через прокси, если патч не сработал
};
const CONFIG_KEYS = Object.keys(DEFAULTS);

let testing = false;
let lastProxyError = null;

async function getConfig() {
  const cfg = await chrome.storage.local.get(DEFAULTS);
  return { ...DEFAULTS, ...cfg };
}

const proxyReady = (cfg) => !!(cfg.host && cfg.port);

// Основной прокси + запасные. Chrome сам переключается на следующий, если предыдущий не отвечает.
function proxyList(cfg) {
  const list = [];
  if (proxyReady(cfg)) {
    list.push({ scheme: cfg.scheme || "PROXY", host: cfg.host, port: String(cfg.port), username: cfg.username || "", password: cfg.password || "" });
  }
  for (const line of String(cfg.backups || "").split(/\n+/)) {
    const p = parseProxy(line);
    if (!p) continue;
    const item = { scheme: p.scheme || "PROXY", host: p.host, port: String(p.port), username: p.username, password: p.password };
    if (!list.some((x) => x.host === item.host && x.port === item.port)) list.push(item);
  }
  return list;
}
const proxyLabel = (p) => `${p.host}:${p.port}`;

// Флаг «Flow переключён на прокси» живёт до перезапуска браузера.
async function getFlowFallback() {
  const { flowFallback } = await chrome.storage.session.get("flowFallback");
  return flowFallback || null;
}

async function isFlowViaProxy() {
  const cfg = await getConfig();
  if (!proxyReady(cfg) || !cfg.flowProxyFallback) return false;
  if (!cfg.flowPatch) return true; // патч выключен — Flow сразу через прокси
  return !!(await getFlowFallback());
}

// Вызывается из flow.js, когда патч не сработал.
async function onFlowFailure(tabId, reason) {
  const cfg = await getConfig();
  if (!cfg.flowProxyFallback) return;
  if (!proxyReady(cfg)) {
    await setStatus(tabId, "ERR", `${reason} Прокси не настроен — укажите его в расширении.`);
    return;
  }
  if (await getFlowFallback()) return; // уже на прокси — не зацикливаемся
  addLog("warn", `Patch failed, switching Flow to proxy: ${reason}`);
  await chrome.storage.session.set({ flowFallback: { reason, at: Date.now() } });
  await applyConfig();
  await setStatus(tabId, "PRX", reason);
  try {
    await chrome.tabs.update(tabId, { url: FLOW_HOME });
  } catch {}
}

function buildPac(proxies, domainsList) {
  const target = proxies.map((p) => `${p.scheme} ${p.host}:${p.port}`).join("; ");
  const list = domainsList.map((d) => String(d).trim().toLowerCase()).filter(Boolean);
  return `
    var DOMAINS = ${JSON.stringify(list)};
    function FindProxyForURL(url, host) {
      host = host.toLowerCase();
      for (var i = 0; i < DOMAINS.length; i++) {
        var d = DOMAINS[i];
        if (host === d || dnsDomainIs(host, "." + d)) return ${JSON.stringify(target)};
      }
      return "DIRECT";
    }`;
}

async function activeProxyDomains(cfg) {
  const list = [];
  if (cfg.enabled) list.push(...cfg.domains);
  if (await isFlowViaProxy()) list.push(...FLOW_DOMAINS);
  return list;
}

// proxies — массив прокси (proxyList) или cfg целиком.
async function setPac(proxies, domainsList) {
  if (!Array.isArray(proxies)) proxies = proxyList(proxies);
  currentPacProxies = proxies;
  await chrome.proxy.settings.set({
    value: { mode: "pac_script", pacScript: { data: buildPac(proxies, domainsList) } },
    scope: "regular"
  });
}
let currentPacProxies = [];

// Патч Gemini подключается как скрипт страницы только когда включён.
const GEMINI_SCRIPT_ID = "gemini-patch";
async function syncGeminiPatch(cfg) {
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [GEMINI_SCRIPT_ID] });
  if (cfg.geminiPatch && !existing.length) {
    await chrome.scripting.registerContentScripts([{
      id: GEMINI_SCRIPT_ID,
      matches: ["https://gemini.google.com/*"],
      js: ["gemini-patch.js"],
      runAt: "document_start",
      world: "MAIN",
      allFrames: false
    }]);
  } else if (!cfg.geminiPatch && existing.length) {
    await chrome.scripting.unregisterContentScripts({ ids: [GEMINI_SCRIPT_ID] });
  }
}

async function applyConfig() {
  if (testing) return;
  const cfg = await getConfig();
  try { await syncGeminiPatch(cfg); } catch (e) { console.log("Gemini patch sync failed", e); }
  const domains = proxyReady(cfg) ? await activeProxyDomains(cfg) : [];
  activeDomains = domains.map((d) => String(d).trim().toLowerCase()).filter(Boolean);
  if (domains.length) await setPac(cfg, domains);
  else await chrome.proxy.settings.clear({ scope: "regular" });
  await refreshGlobalBadge();
}

async function refreshGlobalBadge() {
  const cfg = await getConfig();
  const geminiOn = cfg.enabled && proxyReady(cfg);
  const flowProxy = await isFlowViaProxy();
  const any = geminiOn || cfg.geminiPatch || cfg.flowPatch || flowProxy;
  const title = [
    "Gemini & Flow Access",
    `Gemini: ${geminiOn ? "через прокси" : "напрямую"}${cfg.geminiPatch ? " + патч" : ""}`,
    `Flow: ${flowProxy ? "через прокси" : cfg.flowPatch ? "патч" : "выключено"}`
  ].join("\n");
  await chrome.action.setBadgeBackgroundColor({ color: any ? "#1a73e8" : "#5f6368" });
  await chrome.action.setBadgeText({ text: any ? "ON" : "OFF" });
  await chrome.action.setTitle({ title });
}

async function timedFetch(url, ms = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  const start = performance.now();
  try {
    const res = await fetch(url, { cache: "no-store", signal: ctrl.signal, credentials: "omit" });
    return { res, ms: Math.round(performance.now() - start) };
  } finally {
    clearTimeout(t);
  }
}

function explainError(e) {
  const pe = lastProxyError || "";
  if (/ERR_PROXY_CONNECTION_FAILED|ERR_CONNECTION_REFUSED/.test(pe)) return "Прокси не отвечает: проверьте IP и порт";
  if (/ERR_TUNNEL_CONNECTION_FAILED/.test(pe)) return "Прокси отклонил соединение (возможно, неверный логин/пароль или тип)";
  if (/AUTH/.test(pe)) return "Неверный логин или пароль прокси";
  if (/ERR_SOCKS/.test(pe)) return "Ошибка SOCKS: проверьте тип прокси";
  if (e && e.name === "AbortError") return "Таймаут: прокси не ответил за 12 секунд";
  return "Не удалось подключиться" + (pe ? ` (${pe})` : "");
}

// Сервис для обычного IP (без прокси) — чтобы заметить, если проверка прошла мимо прокси.
const DIRECT_IP_URL = "https://api.ipify.org/?format=json";
const GEMINI_COUNTRY_RE = /vXmutd":"%\.@\.\\"([A-Z]{2})\\"/;
const BLOCKED_COUNTRIES = ["RU", "BY", "CN", "IR", "KP", "SY", "CU", "HK", "MO"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const noCache = (url) => url + (url.includes("?") ? "&" : "?") + "_=" + Date.now();

// Кто управляет прокси в Chrome: мы или другое расширение (например, VPN).
async function proxyControl() {
  try {
    return (await chrome.proxy.settings.get({ incognito: false })).levelOfControl;
  } catch {
    return "unknown";
  }
}
const OTHER_CONTROL_ERROR = "Прокси в Chrome сейчас управляет другое расширение (например, VPN). " +
  "Отключите его на странице chrome://extensions — иначе Gemini идёт не через этот прокси.";

async function fetchJson(url, ms) {
  const { res, ms: took } = await timedFetch(noCache(url), ms);
  return { status: res.status, ms: took, json: res.status === 407 ? null : await res.json() };
}

const regionName = (cc) => {
  try { return new Intl.DisplayNames(["ru"], { type: "region" }).of(cc); } catch { return cc; }
};

// Данные об IP (свой — если ip не указан): ipwho.is, при ошибке или лимите — ipinfo.io.
// Возвращает { status: 407 } если прокси требует пароль.
async function ipLookup(ip, ms) {
  try {
    const r = await fetchJson(`https://ipwho.is/${ip || ""}`, ms);
    if (r.status === 407) return { status: 407 };
    if (!r.json || r.json.success === false) throw new Error((r.json && r.json.message) || "ipwho.is error");
    return { ip: r.json.ip || ip, country: r.json.country, countryCode: r.json.country_code, city: r.json.city, ms: r.ms };
  } catch (e) {
    if (e && e.name === "AbortError") throw e;
    const r = await fetchJson(`https://ipinfo.io/${ip ? ip + "/" : ""}json`, ms);
    if (r.status === 407) return { status: 407 };
    if (!r.json || !r.json.ip) throw e;
    return { ip: r.json.ip, country: r.json.country ? regionName(r.json.country) : "", countryCode: r.json.country, city: r.json.city, ms: r.ms };
  }
}

async function getDirectIp() {
  try {
    return (await fetchJson(DIRECT_IP_URL, 6000)).json.ip || null;
  } catch {
    return null;
  }
}

async function geminiCountry() {
  try {
    const { res, ms } = await timedFetch(noCache("https://gemini.google.com/app"));
    const m = (await res.text()).match(GEMINI_COUNTRY_RE);
    const country = m ? m[1] : null;
    return { status: res.status, ms, country, blocked: country ? BLOCKED_COUNTRIES.includes(country) : false };
  } catch (e) {
    return { error: explainError(e) };
  }
}

// Проверка одного прокси: пускаем через него сервис IP и Gemini, смотрим IP и страну, которую видит Gemini.
// Chrome применяет новые настройки прокси не мгновенно: если запрос ушёл напрямую (виден обычный IP),
// ждём и пробуем ещё раз.
async function checkOneProxy(proxy, direct, withGemini) {
  lastProxyError = null;
  authAttempts.clear();
  await setPac([proxy], withGemini ? [...DEFAULT_DOMAINS, ...TEST_DOMAINS] : TEST_DOMAINS);
  let info;
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt) await sleep(700);
    try {
      const r = await ipLookup(null, withGemini ? 12000 : 4000);
      if (r.status === 407) return { ok: false, error: "Неверный логин или пароль прокси (407)" };
      info = r;
    } catch (e) {
      return { ok: false, error: explainError(e) };
    }
    if (!direct || info.ip !== direct) break;
  }
  if (direct && info.ip === direct) {
    return {
      ok: false,
      bypass: true,
      error: `Проверка прошла мимо прокси: виден ваш обычный IP ${direct}` +
        (info.city ? ` (${info.city})` : "") + ". Перезапустите Chrome и проверьте, нет ли другого расширения-VPN."
    };
  }
  const result = { ok: true, ...info };
  if (withGemini) result.gemini = await geminiCountry();
  return result;
}

// Проверка всех прокси (основной + запасные).
async function testProxy() {
  const cfg = await getConfig();
  const proxies = proxyList(cfg);
  if (!proxies.length) return { ok: false, error: "Укажите хост и порт" };
  const control = await proxyControl();
  if (control === "controlled_by_other_extensions" || control === "not_controllable") {
    return { ok: false, error: OTHER_CONTROL_ERROR };
  }
  testing = true;
  try {
    const direct = await getDirectIp();
    const results = [];
    for (const p of proxies.slice(0, 6)) {
      // Локальный прокси VPN-клиента в режиме «весь трафик» выходит с того же IP, что и без прокси, — это не ошибка.
      const local = /^(127\.|localhost$|\[?::1)/.test(p.host);
      results.push({ label: proxyLabel(p), local, ...(await checkOneProxy(p, local ? null : direct, true)) });
    }
    return { ...results[0], directIp: direct, geminiEnabled: !!cfg.enabled, backups: results.slice(1) };
  } finally {
    testing = false;
    await applyConfig();
  }
}

// Поиск VPN-клиента на этом компьютере (Hiddify, v2rayN, Clash, NekoRay…):
// такие программы открывают локальный прокси, через который можно пустить только Gemini.
const LOCAL_CANDIDATES = [
  { scheme: "PROXY", port: "12334", app: "Hiddify" },
  { scheme: "SOCKS5", port: "10808", app: "v2rayN / Happ / NekoBox" },
  { scheme: "PROXY", port: "10809", app: "v2rayN (HTTP)" },
  { scheme: "PROXY", port: "7897", app: "Clash Verge" },
  { scheme: "PROXY", port: "7890", app: "Clash" },
  { scheme: "PROXY", port: "2080", app: "NekoRay" },
  { scheme: "PROXY", port: "2081", app: "NekoRay (HTTP)" },
  { scheme: "SOCKS5", port: "1080", app: "SOCKS 1080" },
  { scheme: "PROXY", port: "8118", app: "HTTP 8118" },
  { scheme: "PROXY", port: "8080", app: "HTTP 8080" }
];

async function findLocalProxy() {
  const control = await proxyControl();
  if (control === "controlled_by_other_extensions" || control === "not_controllable") {
    return { ok: false, error: OTHER_CONTROL_ERROR };
  }
  testing = true;
  try {
    const direct = await getDirectIp();
    for (const c of LOCAL_CANDIDATES) {
      const proxy = { scheme: c.scheme, host: "127.0.0.1", port: c.port, username: "", password: "" };
      const r = await checkOneProxy(proxy, null, false);
      if (r.ok) {
        // Тот же IP, что без прокси, значит VPN-клиент работает в режиме «весь трафик» (TUN) —
        // локальный прокси всё равно подходит.
        return { ok: true, ...proxy, app: c.app, ip: r.ip, country: r.country, countryCode: r.countryCode, sameAsDirect: r.ip === direct };
      }
    }
    return { ok: false, error: "VPN-клиент не найден. Запустите его (Hiddify, v2rayN, Clash, NekoRay) и повторите, или впишите адрес и порт его локального прокси вручную." };
  } finally {
    testing = false;
    await applyConfig();
  }
}

// Проверка без прокси (например, с включённым VPN): какую страну видит Gemini и нет ли утечки через IPv6.
async function vpnCheck() {
  const out = { mode: "vpn" };
  const lookup = async (ip) => {
    try {
      return await ipLookup(ip, 6000);
    } catch {
      return {};
    }
  };
  out.v4 = await getDirectIp();
  if (out.v4) Object.assign(out, { v4info: await lookup(out.v4) });
  try {
    const r = await fetchJson("https://api6.ipify.org/?format=json", 4000);
    out.v6 = r.json.ip;
    out.v6info = await lookup(out.v6);
  } catch {
    out.v6 = null;
  }
  out.gemini = await geminiCountry();
  out.control = await proxyControl();
  const gc = out.gemini.country;
  const v4cc = out.v4info && out.v4info.countryCode;
  const v6cc = out.v6info && out.v6info.countryCode;
  if (out.gemini.error) out.verdict = { ok: false, text: "Gemini не открывается: " + out.gemini.error };
  else if (gc && !out.gemini.blocked) out.verdict = { ok: true, text: `Gemini работает: видит страну ${gc}` };
  else if (out.v6 && BLOCKED_COUNTRIES.includes(v6cc) && v4cc && !BLOCKED_COUNTRIES.includes(v4cc)) {
    out.verdict = { ok: false, text: "Утечка через IPv6: VPN пропускает IPv6 напрямую, и Google видит ваш настоящий адрес. Выключите IPv6 в настройках VPN (или в системе) либо включите в VPN «блокировать IPv6»." };
  } else if (BLOCKED_COUNTRIES.includes(v4cc)) {
    out.verdict = { ok: false, text: "VPN не включён или не пропускает Chrome: виден ваш обычный адрес. Включите VPN или укажите прокси." };
  } else {
    out.verdict = { ok: false, text: `Сервер VPN в стране ${v4cc || "?"}, но Google считает его страной ${gc || "?"}. Выберите другой сервер VPN или укажите прокси только для Gemini.` };
  }
  return out;
}

// Авторизация на прокси (логин/пароль). Работает для HTTP/HTTPS прокси.
// Если прокси повторно просит пароль для того же запроса — пароль неверный, отменяем, чтобы не зациклиться.
const authAttempts = new Set();
chrome.webRequest.onAuthRequired.addListener(
  (details, callback) => {
    if (!details.isProxy) return callback({});
    if (authAttempts.has(details.requestId)) {
      lastProxyError = "AUTH_FAILED";
      return callback({ cancel: true });
    }
    authAttempts.add(details.requestId);
    getConfig().then((cfg) => {
      const ch = details.challenger || {};
      const all = [...currentPacProxies, ...proxyList(cfg)];
      const p = all.find((x) => x.host === ch.host && String(x.port) === String(ch.port)) ||
        { username: cfg.username, password: cfg.password };
      if (p.username) {
        callback({ authCredentials: { username: p.username, password: p.password } });
      } else {
        lastProxyError = "AUTH_REQUIRED";
        callback({ cancel: true });
      }
    });
  },
  { urls: ["<all_urls>"] },
  ["asyncBlocking"]
);
chrome.webRequest.onCompleted.addListener((d) => {
  authAttempts.delete(d.requestId);
  diagRecord(d, d.statusCode >= 400 ? `HTTP ${d.statusCode}` : null);
}, { urls: ["<all_urls>"] });
chrome.webRequest.onErrorOccurred.addListener((d) => {
  authAttempts.delete(d.requestId);
  diagRecord(d, d.error);
}, { urls: ["<all_urls>"] });

// ---------- Диагностика Gemini ----------
// Запоминаем, какие API-адреса Google страница Gemini вызывает мимо прокси и какие запросы падают.
// Если чат пишет «Что-то пошло не так», обычно виноват API-адрес, идущий напрямую с другого IP.
const GEMINI_ORIGIN = "https://gemini.google.com";
const DIAG_API_RE = /(\.clients6\.google\.com|\.googleapis\.com)$/;
const DIAG_IGNORE = new Set(["ogads-pa.clients6.google.com"]); // реклама в меню аккаунта
const DIAG_IGNORE_ERRORS = /ERR_ABORTED|ERR_BLOCKED_BY_CLIENT|ERR_CACHE_MISS/;
let activeDomains = [];
let diag = { direct: {}, errors: [] };
let diagLoaded = chrome.storage.session.get("geminiDiag").then((s) => { if (s.geminiDiag) diag = s.geminiDiag; });
let diagSaveTimer = null;

const hostInList = (host, list) => list.some((d) => host === d || host.endsWith("." + d));

function diagRecord(d, error) {
  if (d.initiator !== GEMINI_ORIGIN && !String(d.url).startsWith(GEMINI_ORIGIN + "/")) return;
  let host;
  try { host = new URL(d.url).hostname; } catch { return; }
  const proxied = hostInList(host, activeDomains);
  let changed = false;
  if (activeDomains.length && !proxied && DIAG_API_RE.test(host) && !DIAG_IGNORE.has(host)) {
    diag.direct[host] = (diag.direct[host] || 0) + 1;
    changed = true;
  }
  if (error && !DIAG_IGNORE_ERRORS.test(error)) {
    diag.errors.push({ at: Date.now(), host, path: new URL(d.url).pathname.slice(0, 80), error, proxied });
    diag.errors = diag.errors.slice(-15);
    changed = true;
  }
  if (changed && !diagSaveTimer) {
    diagSaveTimer = setTimeout(() => {
      diagSaveTimer = null;
      chrome.storage.session.set({ geminiDiag: diag }).catch(() => {});
    }, 500);
  }
}

globalThis.getGeminiDiag = async function () {
  await diagLoaded;
  return { ...diag, proxyOn: activeDomains.length > 0 };
};

async function clearGeminiDiag() {
  diag = { direct: {}, errors: [] };
  await chrome.storage.session.set({ geminiDiag: diag });
}

chrome.proxy.onProxyError.addListener((e) => {
  lastProxyError = e.error;
  // Ошибки прокси ожидаемы при проверке и поиске VPN-клиента (перебор пустых портов),
  // поэтому не пишем их как предупреждения — иначе они попадают в «Ошибки» на chrome://extensions.
  if (!testing) console.log("Proxy error:", e.error, e.details || "");
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const reply = (p) => p.then(sendResponse, (e) => sendResponse({ ok: false, error: String(e) }));
  switch (msg && msg.type) {
    case "proxyControl":
      reply(proxyControl().then((level) => ({ level })));
      return true;
    case "test":
      reply(testProxy());
      return true;
    case "vpnCheck":
      reply(vpnCheck());
      return true;
    case "findLocal":
      reply(findLocalProxy());
      return true;
    case "openFlow":
      reply(openFlow().then(() => ({ ok: true })));
      return true;
    case "geminiDiag":
      reply(getGeminiDiag());
      return true;
    case "clearGeminiDiag":
      reply(clearGeminiDiag().then(() => ({ ok: true })));
      return true;
    case "resetFlowFallback":
      reply(chrome.storage.session.remove("flowFallback").then(() => ({ ok: true })));
      return true;
    case "flowState":
      reply(
        Promise.all([getFlowFallback(), isFlowViaProxy(), chrome.storage.local.get(["lastError", "lastRunAt"])]).then(
          ([fallback, viaProxy, s]) => ({ fallback, viaProxy, lastError: s.lastError, lastRunAt: s.lastRunAt })
        )
      );
      return true;
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  const relevant =
    (area === "local" && Object.keys(changes).some((k) => CONFIG_KEYS.includes(k))) ||
    (area === "session" && "flowFallback" in changes);
  if (relevant) void applyConfig();
});

async function init() {
  const stored = await chrome.storage.local.get(null);
  const missing = Object.fromEntries(CONFIG_KEYS.filter((k) => !(k in stored)).map((k) => [k, DEFAULTS[k]]));
  if (Object.keys(missing).length) await chrome.storage.local.set(missing);
  if (stored.domainsRev !== DOMAINS_REV) {
    const current = Array.isArray(stored.domains) ? stored.domains : [];
    const merged = [...current, ...DEFAULT_DOMAINS.filter((d) => !current.includes(d))];
    await chrome.storage.local.set({ domains: merged, domainsRev: DOMAINS_REV });
  }
  await flowInit();
  await applyConfig();
}

chrome.runtime.onStartup.addListener(() => void init());
chrome.runtime.onInstalled.addListener(() => void init());
void init();
