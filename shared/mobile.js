// Общая логика страниц настройки для iPhone и Android.
// Требует shared/parser.js (parseProxy). Разметка страницы — см. ios/index.html, android/index.html.

// Домены — те же, что в extension/background.js (Gemini + Flow).
const PROXY_DOMAINS = [
  "gemini.google.com", "bard.google.com", "aistudio.google.com", "makersuite.google.com",
  "alkalimakersuite-pa.clients6.google.com", "generativelanguage.googleapis.com",
  "robinfrontend-pa.googleapis.com", "proactivebackend-pa.googleapis.com",
  "assistant-s3-pa.googleapis.com", "geller-pa.googleapis.com",
  "geminiweb-pa.clients6.google.com", "waa-pa.clients6.google.com", "signaler-pa.clients6.google.com",
  "push.clients6.google.com", "content-push.googleapis.com",
  "flow.google.com", "labs.google", "aisandbox-pa.googleapis.com"
];
// Сервис IP тоже пускаем через прокси — по нему работает «Проверить соединение».
const TEST_IP_URL = "https://ipwho.is/";
const TEST_DOMAINS = ["ipwho.is", "ipinfo.io"]; // ipinfo.io — запасной, если ipwho.is ограничил запросы
const ALL_DOMAINS = [...PROXY_DOMAINS, ...TEST_DOMAINS];
// «Весь Google»: приложения Gemini и Google, вход в аккаунт, Play-сервисы ходят на десятки адресов Google.
// Пускаем их все одним маршрутом, чтобы Google везде видел одну страну. YouTube (googlevideo, youtube.com) не трогаем.
const GOOGLE_DOMAINS = [
  "google.com", "googleapis.com", "gstatic.com", "googleusercontent.com", "ggpht.com",
  "gvt1.com", "gvt2.com", "gvt3.com", "google", "withgoogle.com", "googleadservices.com",
  "google-analytics.com", "googletagmanager.com", "app-measurement.com", "firebaseio.com",
  "crashlytics.com", "recaptcha.net", "goo.gl", "g.co"
];
// Домены для маршрута через прокси/VPN с учётом галочки «Весь Google».
const routeDomains = (c) => (c.allGoogle ? [...GOOGLE_DOMAINS, ...TEST_DOMAINS] : ALL_DOMAINS);

// Страны, где Gemini недоступен: если проверка показывает такую — трафик идёт не через прокси
// (или сам прокси в неподходящей стране).
const BLOCKED_COUNTRIES = { RU: 1, BY: 1, CN: 1, IR: 1, KP: 1, SY: 1, CU: 1, HK: 1, MO: 1 };

const FIELDS = ["scheme", "host", "port", "username", "password"];
const STORE_KEY = "gfa-mobile-proxy";
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const flag = (cc) => (/^[A-Z]{2}$/.test(cc || "") ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "");

function setMsg(el, cls, text) { el.className = "hint " + cls; el.textContent = text; }

// ---------- VPN-ключи (vless / vmess / trojan / ss / hysteria2) → outbound sing-box ----------

function b64decode(str) {
  let t = String(str).trim().replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  while (t.length % 4) t += "=";
  const bin = atob(t);
  return new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)));
}

function keyTls(q, host, defaultOn) {
  const security = (q.get("security") || (defaultOn ? "tls" : "none")).toLowerCase();
  if (security === "none" || security === "") return undefined;
  const tls = { enabled: true, server_name: q.get("sni") || q.get("peer") || q.get("host") || host };
  if (/^(1|true)$/i.test(q.get("allowInsecure") || q.get("insecure") || "")) tls.insecure = true;
  if (q.get("alpn")) tls.alpn = q.get("alpn").split(",").filter(Boolean);
  const fp = q.get("fp");
  if (fp || security === "reality") tls.utls = { enabled: true, fingerprint: fp || "chrome" };
  if (security === "reality") tls.reality = { enabled: true, public_key: q.get("pbk") || "", short_id: q.get("sid") || "" };
  return tls;
}

function keyTransport(q) {
  const type = (q.get("type") || "tcp").toLowerCase();
  const host = q.get("host") || "";
  const path = q.get("path") || "/";
  if (type === "tcp" || type === "raw") {
    if ((q.get("headerType") || "") === "http") throw new Error("TCP с HTTP-маскировкой sing-box не поддерживает");
    return undefined;
  }
  if (type === "ws") return { type: "ws", path, ...(host ? { headers: { Host: host } } : {}) };
  if (type === "grpc") return { type: "grpc", service_name: q.get("serviceName") || q.get("path") || "" };
  if (type === "http" || type === "h2") return { type: "http", path, ...(host ? { host: host.split(",") } : {}) };
  if (type === "httpupgrade") return { type: "httpupgrade", path, ...(host ? { host } : {}) };
  throw new Error(`транспорт «${type}» не поддерживается sing-box — попросите у продавца ключ с другим транспортом (tcp/ws/grpc)`);
}

// Возвращает { outbound, name } или бросает Error с понятным текстом.
// Достаём ключ из вставленного текста: убираем невидимые символы и кавычки; из списка ключей
// (или содержимого подписки в base64) берём первый.
function pickVpnKey(raw) {
  let s = String(raw || "").replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, "").trim()
    .replace(/^["'`«“]+|["'`»”]+$/g, "").trim();
  if (!s.includes("://") && /^[A-Za-z0-9+/=_\-\s]{16,}$/.test(s)) {
    try { const d = b64decode(s); if (d.includes("://")) s = d.trim(); } catch {}
  }
  const keys = s.split(/\s+/).filter((t) => /^[a-z0-9]+:\/\//i.test(t) && !/^https?:/i.test(t));
  return keys.length > 1 ? keys[0] : s;
}

function parseVpnKey(raw) {
  const link = pickVpnKey(raw);
  if (/^https?:\/\//i.test(link)) throw new Error("Это ссылка-подписка. Откройте её в браузере или в приложении VPN и скопируйте сам ключ (vless://…, trojan://… и т.п.)");
  const scheme = (link.match(/^([a-z0-9]+):\/\//i) || [])[1];
  if (!scheme) throw new Error("Не похоже на VPN-ключ: он начинается с vless://, vmess://, trojan://, ss:// или hysteria2://");
  const kind = scheme.toLowerCase();
  const name = decodeURIComponent((link.split("#")[1] || "").trim()) || kind;

  if (kind === "vmess") {
    const j = JSON.parse(b64decode(link.slice(8).split("#")[0]));
    const q = new URLSearchParams({ type: j.net || "tcp", host: j.host || "", path: j.path || "/", serviceName: j.path || "",
      security: j.tls === "tls" ? "tls" : "none", sni: j.sni || "", fp: j.fp || "", alpn: j.alp || "" });
    const ob = { type: "vmess", server: j.add, server_port: Number(j.port), uuid: j.id, alter_id: Number(j.aid || 0), security: j.scy || "auto" };
    const tls = keyTls(q, j.add, false); if (tls) ob.tls = tls;
    const tr = keyTransport(q); if (tr) ob.transport = tr;
    return { outbound: ob, name: j.ps || name };
  }

  if (kind === "ss") {
    let body = link.slice(5).split("#")[0];
    let query = "";
    if (body.includes("?")) [body, query] = [body.slice(0, body.indexOf("?")), body.slice(body.indexOf("?") + 1)];
    body = body.replace(/\/$/, "");
    if (new URLSearchParams(query).get("plugin")) throw new Error("ss-ключи с plugin не поддерживаются");
    let userinfo, hostport;
    if (body.includes("@")) {
      [userinfo, hostport] = [body.slice(0, body.lastIndexOf("@")), body.slice(body.lastIndexOf("@") + 1)];
      userinfo = decodeURIComponent(userinfo);
      if (!userinfo.includes(":")) userinfo = b64decode(userinfo);
    } else {
      const dec = b64decode(body);
      [userinfo, hostport] = [dec.slice(0, dec.lastIndexOf("@")), dec.slice(dec.lastIndexOf("@") + 1)];
    }
    const i = userinfo.indexOf(":");
    const m = hostport.match(/^\[?([^\]]+)\]?:(\d+)$/);
    if (i < 0 || !m) throw new Error("Не удалось разобрать ss-ключ");
    return { outbound: { type: "shadowsocks", server: m[1], server_port: Number(m[2]), method: userinfo.slice(0, i), password: userinfo.slice(i + 1) }, name };
  }

  // vless / trojan / hysteria2 — обычный URL вида scheme://secret@host:port?params#name
  const u = new URL(link.replace(/^[a-z0-9]+:/i, "http:"));
  const q = u.searchParams;
  const server = u.hostname.replace(/^\[|\]$/g, "");
  const port = Number(u.port || 443);
  const secret = decodeURIComponent(u.username + (u.password ? ":" + u.password : ""));
  if (kind === "vless") {
    const ob = { type: "vless", server, server_port: port, uuid: secret };
    if (q.get("flow")) ob.flow = q.get("flow");
    const tls = keyTls(q, server, false); if (tls) ob.tls = tls;
    const tr = keyTransport(q); if (tr) ob.transport = tr;
    return { outbound: ob, name };
  }
  if (kind === "trojan") {
    const ob = { type: "trojan", server, server_port: port, password: secret, tls: keyTls(q, server, true) };
    const tr = keyTransport(q); if (tr) ob.transport = tr;
    return { outbound: ob, name };
  }
  if (kind === "hysteria2" || kind === "hy2") {
    const tls = { enabled: true, server_name: q.get("sni") || server };
    if (/^(1|true)$/i.test(q.get("insecure") || "")) tls.insecure = true;
    const ob = { type: "hysteria2", server, server_port: port, password: secret, tls };
    if (q.get("obfs")) ob.obfs = { type: q.get("obfs"), password: q.get("obfs-password") || "" };
    return { outbound: ob, name };
  }
  throw new Error(`Ключи ${kind}:// пока не поддерживаются. Подходят vless, vmess, trojan, ss, hysteria2`);
}

// Текущий VPN-ключ из формы: null (не указан), { ok, outbound, name } или { ok: false, error }.
function currentKey(c) {
  if (!c.vpnKey) return null;
  try {
    return { ok: true, ...parseVpnKey(c.vpnKey) };
  } catch (e) {
    return { ok: false, error: e.message || String(e) };
  }
}

// ---------- Генераторы конфигов ----------

const FORMATS = {
  // Shadowrocket (iOS). Запятая — разделитель, поэтому логин/пароль с запятой не поддерживаются.
  shadowrocket: {
    file: "gemini-flow.conf",
    type: "text/plain",
    validate: (c) => (/,/.test(c.username + c.password) ? "Логин или пароль содержит запятую — Shadowrocket её не поддерживает" : ""),
    build(c) {
      const hasProxy = ready(c);
      // «PROXY» в Shadowrocket — сервер, выбранный на главном экране (ваш VPN-ключ).
      const geminiPolicy = hasProxy ? "GeminiProxy" : "PROXY";
      // Остальное — через сервер Shadowrocket, только если указан VPN-ключ и выбрано «Через VPN-ключ».
      const key = currentKey(c);
      const finalPolicy = key && key.ok && c.rest === "vpn" ? "PROXY" : "DIRECT";
      const lines = [
        "# Gemini & Flow Access — конфиг для Shadowrocket",
        `# ${c.allGoogle ? "Весь Google (Gemini, Flow, приложения Google)" : "Gemini и Flow"}: ${hasProxy ? "через прокси GeminiProxy" : "через сервер, выбранный в Shadowrocket"}.`,
        `# Остальной трафик: ${finalPolicy === "PROXY" ? "через сервер, выбранный в Shadowrocket" : "напрямую"}.`,
        "[General]",
        "bypass-system = true",
        "skip-proxy = 192.168.0.0/16, 10.0.0.0/8, 172.16.0.0/12, 127.0.0.1, localhost, *.local",
        "dns-server = system",
        "ipv6 = false",
        ""
      ];
      if (hasProxy) {
        const type = { PROXY: "http", HTTPS: "https", SOCKS5: "socks5" }[c.scheme] || "http";
        const parts = [type, c.host, c.port];
        if (c.username) parts.push(c.username, c.password);
        lines.push("[Proxy]", "GeminiProxy = " + parts.join(","), "");
      }
      lines.push("[Rule]");
      // HTTP/SOCKS-прокси не передают UDP: QUIC (UDP 443) отклоняем, приложения и браузер сразу перейдут на TCP.
      if (hasProxy) lines.push("AND,((PROTOCOL,UDP),(DST-PORT,443)),REJECT-NO-DROP");
      lines.push(...routeDomains(c).map((d) => `DOMAIN-SUFFIX,${d},${geminiPolicy}`), `FINAL,${finalPolicy}`, "");
      return lines.join("\n");
    }
  },

  // sing-box (Android и iOS, бесплатно). Формат sing-box 1.12+.
  singbox: {
    file: "gemini-flow.json",
    type: "application/json",
    validate: (c) => {
      const k = currentKey(c);
      if (k && !k.ok) return k.error;
      if (!ready(c) && !k) return "Укажите прокси или VPN-ключ";
      return "";
    },
    build(c) {
      const hasProxy = ready(c);
      const key = currentKey(c);
      const vpn = key && key.ok ? { tag: "vpn", ...key.outbound } : null;
      const outbounds = [];
      if (hasProxy) {
        const proxy = { tag: "proxy", server: c.host, server_port: Number(c.port) };
        if (c.scheme === "SOCKS5") Object.assign(proxy, { type: "socks", version: "5" });
        else proxy.type = "http";
        if (c.scheme === "HTTPS") proxy.tls = { enabled: true, server_name: c.host };
        if (c.username) Object.assign(proxy, { username: c.username, password: c.password });
        // Прокси заблокирован у провайдера? Тогда подключаемся к нему через VPN.
        if (vpn && c.viaVpn) proxy.detour = "vpn";
        outbounds.push(proxy);
      }
      if (vpn) outbounds.push(vpn);
      outbounds.push({ type: "direct", tag: "direct" });
      const geminiOut = hasProxy ? "proxy" : "vpn";
      const finalOut = vpn && c.rest === "vpn" ? "vpn" : "direct";
      const conf = {
        log: { level: "warn" },
        // Только IPv4-адреса: прокси и многие VPN-серверы не умеют IPv6, а IPv6 мимо туннеля выдаёт реальную страну.
        dns: { servers: [{ type: "local", tag: "local" }], final: "local", strategy: "ipv4_only" },
        inbounds: [{
          type: "tun",
          tag: "tun-in",
          address: ["172.19.0.1/30", "fdfe:dcba:9876::1/126"],
          auto_route: true,
          strict_route: true
        }],
        outbounds,
        route: {
          rules: [
            // HTTP/SOCKS-прокси не передают UDP. Браузеры открывают Google по QUIC (UDP 443) — отклоняем его сразу,
            // до определения сайта, чтобы браузер без задержки перешёл на обычный TCP. Иначе Gemini грузится рывками.
            ...(geminiOut === "proxy" ? [{ network: "udp", port: 443, action: "reject" }] : []),
            { action: "sniff" },
            { protocol: "dns", action: "hijack-dns" },
            // IPv6 до Gemini не пускаем: браузер сразу переключится на IPv4.
            { domain_suffix: routeDomains(c), ip_version: 6, action: "reject" },
            { domain_suffix: routeDomains(c), outbound: geminiOut }
          ],
          final: finalOut,
          default_domain_resolver: "local",
          auto_detect_interface: true
        }
      };
      return JSON.stringify(conf, null, 2) + "\n";
    }
  }
};

// ---------- Форма ----------

const EXTRA = ["vpnKey", "rest", "viaVpn", "allGoogle"]; // поля VPN-ключа (есть не на всех страницах)

function current() {
  const c = {};
  FIELDS.forEach((f) => (c[f] = $(f).value.trim()));
  c.vpnKey = $("vpnKey") ? $("vpnKey").value.trim() : "";
  c.rest = $("rest") ? $("rest").value : "direct";
  c.viaVpn = $("viaVpn") ? $("viaVpn").checked : false;
  c.allGoogle = $("allGoogle") ? $("allGoogle").checked : false;
  return c;
}
const ready = (c) => !!(c.host && /^\d{1,5}$/.test(c.port));

function refresh() {
  const c = current();
  const ok = ready(c);
  const key = currentKey(c);
  const any = ok || !!key;
  if ($("keyStatus")) {
    if (!key) setMsg($("keyStatus"), "", "");
    else if (key.ok) setMsg($("keyStatus"), "ok", `✓ ${key.outbound.type} · ${key.outbound.server}:${key.outbound.server_port} · ${key.name}`);
    else setMsg($("keyStatus"), "bad", key.error);
  }
  if ($("viaVpnRow")) $("viaVpnRow").hidden = !(ok && key && key.ok);
  if ($("restRow")) $("restRow").hidden = !key;
  document.querySelectorAll("[data-download]").forEach((btn) => {
    const fmt = FORMATS[btn.dataset.download];
    const err = any ? fmt.validate(c) : "";
    btn.disabled = !any || !!err;
    const st = document.querySelector(`[data-status="${btn.dataset.download}"]`);
    if (st) setMsg(st, err ? "bad" : "", err);
  });
  document.querySelectorAll("[data-preview]").forEach((pre) => {
    const fmt = FORMATS[pre.dataset.preview];
    pre.textContent = any && !fmt.validate(c) ? fmt.build(c) : "Сначала вставьте прокси или VPN-ключ";
  });
  renderWifi(c, ok);
  const usable = (ok || (key && key.ok));
  if ($("nextStep")) $("nextStep").hidden = !usable;
  if ($("needInput")) $("needInput").hidden = !!usable;
  try { localStorage.setItem(STORE_KEY, JSON.stringify(c)); } catch {}
}

function renderWifi(c, ok) {
  const wifi = $("wifi");
  if (!wifi) return;
  const authOk = wifi.dataset.auth === "yes";
  let msg = "";
  if (!ok) msg = "Сначала вставьте прокси";
  else if (c.scheme !== "PROXY") msg = "Этот способ работает только с HTTP-прокси";
  else if (c.username && !authOk) msg = "Этот способ не поддерживает прокси с логином и паролем";
  if (msg) {
    wifi.innerHTML = `<span class="muted">${esc(msg)}</span>`;
    return;
  }
  const rows = [["Сервер", c.host], ["Порт", c.port]];
  if (c.username) rows.push(["Аутентификация", "вкл"], ["Пользователь", c.username], ["Пароль", c.password]);
  wifi.replaceChildren(...rows.flatMap(([k, v]) => {
    const a = document.createElement("span"); a.className = "muted"; a.textContent = k;
    const b = document.createElement("b"); b.textContent = v;
    return [a, b];
  }));
}

// parser.js мог остаться в кэше телефона старым — подстраховываемся.
const looksLikeKey = (t) => (typeof isVpnKey === "function" ? isVpnKey(t)
  : /^\s*(vless|vmess|trojan|ss|ssr|hysteria2?|hy2|tuic):\/\//i.test(String(t || "").replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")));

function onQuick() {
  const st = $("quickStatus");
  const raw = $("quick").value.trim();
  if (!raw) { setMsg(st, "", ""); return; }
  // Вставили VPN-ключ в поле прокси — переносим в поле ключа.
  if (looksLikeKey(raw) && $("vpnKey")) {
    $("vpnKey").value = raw;
    $("quick").value = "";
    setMsg(st, "ok", "Это VPN-ключ — перенесли его в поле «VPN-ключ» ниже");
    refresh();
    return;
  }
  const p = parseProxy(raw);
  if (!p) {
    setMsg(st, "bad", /^https?:\/\/[^\s]*\//i.test(raw)
      ? "Это ссылка, а не прокси. Нужны адрес и порт, например 1.2.3.4:8080:login:pass"
      : "Не удалось распознать. Нужны адрес и порт, например 1.2.3.4:8080:login:pass — или заполните поля ниже");
    if ($("manual")) $("manual").open = true;
    return;
  }
  $("host").value = p.host;
  $("port").value = p.port;
  $("username").value = p.username;
  $("password").value = p.password;
  $("scheme").value = p.scheme === "SOCKS4" ? "SOCKS5" : (p.scheme || "PROXY");
  setMsg(st, "ok", `✓ ${p.host}:${p.port}` + (p.username ? ` · логин ${p.username}` : "") + (p.password ? " · пароль есть" : ""));
  refresh();
}

// ---------- Скачать / поделиться ----------

async function download(name) {
  const fmt = FORMATS[name];
  const st = document.querySelector(`[data-status="${name}"]`);
  const file = new File([fmt.build(current())], fmt.file, { type: fmt.type });
  // На iPhone меню «Поделиться» сразу предлагает приложение-прокси. На Android просто сохраняем в «Загрузки»:
  // там меню «Поделиться» не умеет сохранять файл, а sing-box импортирует его из «Загрузок».
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  if (isIOS && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      if (st) setMsg(st, "ok", "Готово — откройте файл в приложении");
      return;
    } catch (e) {
      if (e && e.name === "AbortError") return;
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  if (st) setMsg(st, "ok", `Файл ${fmt.file} сохранён в «Загрузки»`);
}

// ---------- Проверка соединения ----------

async function timedFetch(url, opts = {}, ms = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  const start = performance.now();
  try {
    const res = await fetch(url, { cache: "no-store", credentials: "omit", signal: ctrl.signal, ...opts });
    return { res, ms: Math.round(performance.now() - start) };
  } finally {
    clearTimeout(t);
  }
}

// IP через маршрут Gemini (ipwho.is есть в правилах конфига) и через маршрут остального трафика
// (api.ipify.org в правилах нет). Если они совпадают и страна заблокирована — ничего не включено,
// и мы показываем реальное соединение.
const OTHER_IP_URL = "https://api.ipify.org/?format=json";
const IPV6_URL = "https://api6.ipify.org/?format=json";

const regionName = (cc) => {
  try { return new Intl.DisplayNames(["ru"], { type: "region" }).of(cc); } catch { return cc; }
};

// Данные об IP (свой — если ip не указан): сначала ipwho.is, при ошибке/лимите — ipinfo.io.
async function ipLookup(ip, ms = 12000) {
  const t0 = performance.now();
  try {
    const { res } = await timedFetch(`https://ipwho.is/${ip || ""}?_=${Date.now()}`, {}, ms);
    const j = await res.json();
    if (j.success === false) throw new Error(j.message || "ipwho.is error");
    return { ip: j.ip || ip, country: j.country, cc: j.country_code, city: j.city,
      isp: (j.connection && (j.connection.isp || j.connection.org)) || "", ms: Math.round(performance.now() - t0) };
  } catch (e) {
    if (e && e.name === "AbortError") throw e; // таймаут — прокси не отвечает, второй сервис не поможет
    const { res } = await timedFetch(`https://ipinfo.io/${ip ? ip + "/" : ""}json?_=${Date.now()}`, {}, ms);
    const j = await res.json();
    if (!j.ip) throw new Error("ipinfo.io error");
    return { ip: j.ip, country: j.country ? regionName(j.country) : "", cc: j.country, city: j.city,
      isp: (j.org || "").replace(/^AS\d+\s*/, ""), ms: Math.round(performance.now() - t0) };
  }
}

async function ipDetails(ip) {
  try {
    return await ipLookup(ip, 8000);
  } catch {
    return { ip };
  }
}

function connLine(label, x, extra = "") {
  if (!x) return "";
  const place = [x.country, x.city].filter(Boolean).map(esc).join(", ");
  return `<br><b>${label}:</b> ${esc(x.ip)}${extra}` +
    (place ? `<br><span class="muted">&nbsp;&nbsp;${flag(x.cc)} ${place}${x.isp ? " · " + esc(x.isp) : ""}</span>` : "");
}

async function runTest() {
  const out = $("testResult");
  const btn = $("test");
  const c = current();
  const app = btn.dataset.app || "приложение-прокси";
  btn.disabled = true;
  btn.textContent = "Проверяю…";
  out.className = "result muted";
  out.textContent = "Проверяю ваше соединение…";
  try {
    // 1. Маршрут Gemini
    let gem;
    try {
      gem = await ipLookup();
    } catch (e) {
      out.className = "result bad";
      out.textContent = e && e.name === "AbortError"
        ? `✗ Таймаут 12 секунд: прокси или VPN не отвечает. Проверьте данные и заново импортируйте конфиг в ${app}.`
        : `✗ Нет соединения: прокси или VPN не отвечает, либо неверный логин/пароль. Проверьте данные и заново импортируйте конфиг в ${app}.`;
      return;
    }

    // 2. Маршрут остального трафика и IPv6 (параллельно), 3. доступность Gemini
    const [other, v6, geminiOk] = await Promise.all([
      timedFetch(OTHER_IP_URL + "&_=" + Date.now(), {}, 8000).then((r) => r.res.json()).then((j) => j.ip).catch(() => null),
      timedFetch(IPV6_URL + "&_=" + Date.now(), {}, 4000).then((r) => r.res.json()).then((j) => j.ip).catch(() => null),
      // no-cors: содержимое не прочитать, но видно, что сайт открывается.
      timedFetch("https://gemini.google.com/app?_=" + Date.now(), { mode: "no-cors" }).then((r) => r.ms).catch(() => null)
    ]);
    const otherInfo = other && other !== gem.ip ? await ipDetails(other) : null;
    const v6Info = v6 ? await ipDetails(v6) : null;

    const gemBlocked = !!BLOCKED_COUNTRIES[gem.cc];
    const sameRoute = !other || other === gem.ip;
    let verdict, cls, details;
    if (sameRoute && gemBlocked) {
      cls = "bad";
      verdict = `Ничего не включено — это ваше реальное соединение. Gemini в этой стране не работает: включите ${esc(app)} и выберите конфиг gemini-flow.`;
      details = connLine("Ваш IP", gem);
    } else if (sameRoute) {
      cls = "ok";
      verdict = "✓ Gemini и остальной трафик идут через одно подключение, страна подходит для Gemini." +
        `<br><span class="muted">Если это ваш обычный интернет без VPN — значит, ${esc(app)} не включён. ` +
        "Google иногда определяет страну иначе, чем сервис IP: если Gemini всё равно пишет «не поддерживается», нужен другой сервер.</span>";
      details = connLine("Подключение", gem, ` · ${gem.ms} мс`);
    } else {
      cls = gemBlocked ? "bad" : "ok";
      verdict = gemBlocked
        ? "✗ Gemini идёт через подключение в стране, где он не работает. Нужен прокси или VPN другой страны."
        : "✓ Работает: Gemini идёт через прокси/VPN, остальной трафик — отдельно." +
          "<br><span class=\"muted\">Если Gemini всё равно пишет «не поддерживается» — Google считает этот прокси другой страной, нужен другой.</span>";
      details = connLine("Gemini идёт через", gem, ` · ${gem.ms} мс`) +
        connLine(c.rest === "vpn" && c.vpnKey ? "Остальной трафик (VPN)" : "Остальной трафик (ваше реальное соединение)", otherInfo);
    }
    if (v6Info) {
      // Утечка важна, только когда весь трафик идёт через один VPN: тогда Chrome/Safari может
      // ходить к Google по IPv6 мимо туннеля. В режиме «Gemini через прокси» IPv6 Gemini не касается.
      const leak = sameRoute && !gemBlocked && BLOCKED_COUNTRIES[v6Info.cc];
      details += connLine("IPv6", v6Info) + (leak
        ? `<br><span class="bad">&nbsp;&nbsp;IPv6 идёт напрямую — если Gemini не работает, выключите IPv6 или включите в приложении «блокировать IPv6»</span>` : "");
    }
    details += geminiOk != null ? `<br>Gemini: открывается (${geminiOk} мс)` : `<br><span class="bad">Gemini: не открывается</span>`;
    out.className = "result " + cls;
    out.innerHTML = `${verdict}<span style="color:var(--fg)">${details}</span>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Проверить соединение";
  }
}

// ---------- Запуск ----------

function selectTab(name) {
  document.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
  document.querySelectorAll("[data-panel]").forEach((p) => (p.hidden = p.dataset.panel !== name));
  const btn = $("test");
  const tab = document.querySelector(`[data-tab="${name}"]`);
  if (btn && tab) btn.dataset.app = tab.textContent.trim();
}

function initSetup() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
    if (saved) {
      FIELDS.forEach((f) => saved[f] != null && ($(f).value = saved[f]));
      if ($("vpnKey") && saved.vpnKey) $("vpnKey").value = saved.vpnKey;
      if ($("rest") && saved.rest) $("rest").value = saved.rest;
      if ($("viaVpn")) $("viaVpn").checked = !!saved.viaVpn;
      if ($("allGoogle") && saved.allGoogle != null) $("allGoogle").checked = !!saved.allGoogle;
    }
  } catch {}
  if (!$("scheme").value) $("scheme").value = "PROXY";

  ["input", "change"].forEach((ev) => $("quick").addEventListener(ev, onQuick));
  // Прокси вставили в поле ключа — переносим в поле прокси.
  if ($("vpnKey")) $("vpnKey").addEventListener("input", () => {
    const v = $("vpnKey").value.trim();
    if (v && !v.includes("://") && !/^[A-Za-z0-9+/=_-]{40,}$/.test(v) && parseProxy(v)) {
      $("vpnKey").value = "";
      $("quick").value = v;
      onQuick();
      setMsg($("keyStatus"), "ok", "Это прокси, а не ключ — перенесли в поле «Прокси для Gemini» выше");
    }
  });
  if ($("pasteQuick")) $("pasteQuick").addEventListener("click", async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (!t || !t.trim()) throw new Error("empty");
      $("quick").value = t.trim();
      onQuick();
    } catch {
      $("quick").focus();
      setMsg($("quickStatus"), "warn", "Не удалось прочитать буфер. Нажмите и удерживайте поле выше → «Вставить».");
    }
  });
  $("quick").addEventListener("paste", () => setTimeout(onQuick, 0));
  if ($("host").value && $("port").value) {
    setMsg($("quickStatus"), "ok", `Сохранён: ${$("host").value}:${$("port").value}` + ($("username").value ? ` · логин ${$("username").value}` : "") + ". Чтобы заменить, вставьте новый.");
  }
  FIELDS.forEach((f) => $(f).addEventListener("input", refresh));
  $("scheme").addEventListener("change", refresh);
  EXTRA.forEach((f) => $(f) && $(f).addEventListener(f === "vpnKey" ? "input" : "change", refresh));
  document.querySelectorAll("[data-download]").forEach((b) => b.addEventListener("click", () => download(b.dataset.download)));
  document.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => selectTab(b.dataset.tab)));
  const first = document.querySelector("[data-tab]");
  if (first) selectTab(first.dataset.tab);
  $("test").addEventListener("click", runTest);
  refresh();
}

initSetup();
