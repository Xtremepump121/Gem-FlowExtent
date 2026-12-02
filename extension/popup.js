const $ = (id) => document.getElementById(id);
const FIELDS = ["scheme", "host", "port", "username", "password"];
const TOGGLES = ["enabled", "geminiPatch", "flowPatch", "flowProxyFallback"];

const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const flag = (cc) => (/^[A-Z]{2}$/.test(cc || "") ? String.fromCodePoint(...[...cc].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "");

function setMsg(el, cls, text) {
  el.className = el.className.split(" ")[0] + " " + cls;
  el.textContent = text;
}

async function load() {
  const cfg = await chrome.storage.local.get(null);
  $("enabled").checked = !!cfg.enabled;
  $("geminiPatch").checked = !!cfg.geminiPatch;
  $("flowPatch").checked = cfg.flowPatch !== false;
  $("flowProxyFallback").checked = cfg.flowProxyFallback !== false;
  FIELDS.forEach((f) => ($(f).value = cfg[f] ?? ""));
  if (!$("scheme").value) $("scheme").value = "PROXY";
  $("domains").value = (cfg.domains || []).join("\n");
  $("backups").value = cfg.backups || "";
  if (cfg.backups) $("backupsBox").open = true;
  await showFlowState();
  await showDiag();
  await showControl();
}

// Предупреждение, если прокси в Chrome перехватило другое расширение (например, VPN).
async function showControl() {
  let r;
  try {
    r = await chrome.runtime.sendMessage({ type: "proxyControl" });
  } catch {
    return;
  }
  if (r && (r.level === "controlled_by_other_extensions" || r.level === "not_controllable")) {
    setMsg($("status"), "bad", "⚠ Прокси в Chrome управляет другое расширение (например, VPN) — отключите его, иначе Gemini идёт не через этот прокси.");
  }
}

async function save() {
  const data = {};
  TOGGLES.forEach((t) => (data[t] = $(t).checked));
  FIELDS.forEach((f) => (data[f] = $(f).value.trim()));
  const domains = $("domains").value.split(/\s+/).filter(Boolean);
  if (domains.length) data.domains = domains;
  data.backups = $("backups").value.trim();
  const st = $("status");
  if (/^SOCKS/.test(data.scheme) && data.username) {
    setMsg(st, "bad", "Chrome не поддерживает SOCKS-прокси с логином и паролем. Выберите HTTP (у большинства продавцов тот же прокси есть и как HTTP)");
    return;
  }
  if (data.enabled && (!data.host || !data.port)) {
    setMsg(st, "bad", "Для Gemini через прокси укажите хост и порт");
    return;
  }
  await chrome.storage.local.set(data);
  setMsg(st, "ok", "Сохранено");
  setTimeout(showFlowState, 300);
}

async function showFlowState() {
  const el = $("flowState");
  let s;
  try {
    s = await chrome.runtime.sendMessage({ type: "flowState" });
  } catch {
    return;
  }
  if (!s) return;
  $("resetFlow").hidden = !s.fallback;
  if (s.viaProxy) {
    setMsg(el, "warn", s.fallback ? `Flow идёт через прокси: патч не сработал (${s.fallback.reason})` : "Flow идёт через прокси");
  } else if ($("flowPatch").checked) {
    setMsg(el, s.lastError ? "bad" : "muted", s.lastError ? `Последняя ошибка патча: ${s.lastError}` : "Flow: работает патч");
  } else {
    setMsg(el, "muted", "Flow: выключено");
  }
}

async function showDiag() {
  let d;
  try {
    d = await chrome.runtime.sendMessage({ type: "geminiDiag" });
  } catch {
    return;
  }
  if (!d) return;
  const out = $("diag");
  const direct = Object.keys(d.direct || {});
  const errors = d.errors || [];
  const parts = [];
  if (!d.proxyOn) parts.push('<span class="muted">Прокси для Gemini выключен.</span>');
  if (direct.length) {
    parts.push('<span class="bad">Мимо прокси идут адреса Gemini — из-за этого бывает «Что-то пошло не так»:</span><br>' +
      direct.map((h) => `• ${esc(h)}`).join("<br>"));
  }
  if (errors.length) {
    parts.push("Последние ошибки:<br>" + errors.slice(-6).reverse().map((e) =>
      `• ${esc(e.host)}${esc(e.path)} — ${esc(e.error)}${e.proxied ? "" : " <span class=\"bad\">(напрямую)</span>"}`).join("<br>"));
  }
  if (d.proxyOn && !direct.length && !errors.length) {
    parts.push('<span class="ok">Проблем не найдено.</span> <span class="muted">Если чат не работает — отправьте сообщение в Gemini и откройте этот раздел снова.</span>');
  }
  out.className = "test";
  out.innerHTML = parts.join("<br><br>");
  $("diagAdd").hidden = !direct.length;
  $("diagAdd").dataset.hosts = direct.join(" ");
  if (direct.length) {
    $("diagBox").open = true;
    $("diagSummary").innerHTML = 'Диагностика Gemini <span class="bad">⚠</span>';
  }
}

async function diagAdd() {
  const hosts = ($("diagAdd").dataset.hosts || "").split(" ").filter(Boolean);
  const list = $("domains").value.split(/\s+/).filter(Boolean);
  hosts.forEach((h) => list.includes(h) || list.push(h));
  $("domains").value = list.join("\n");
  await save();
  await chrome.runtime.sendMessage({ type: "clearGeminiDiag" });
  await showDiag();
  setMsg($("diag"), "ok", "Добавлено. Перезагрузите вкладку Gemini и попробуйте снова.");
}

function onQuick() {
  const st = $("quickStatus");
  const raw = $("quick").value.trim();
  if (!raw) { st.textContent = ""; return; }
  if (isVpnKey(raw)) {
    setMsg(st, "bad", "Это VPN-ключ, а не прокси. Откройте его в VPN-клиенте (Hiddify, v2rayN, Happ), запустите и нажмите «Найти VPN-клиент на компьютере».");
    return;
  }
  const p = parseProxy(raw);
  if (!p) {
    setMsg(st, "bad", "Не удалось распознать. Нужны адрес и порт, например 1.2.3.4:8080:login:pass — или заполните поля ниже");
    return;
  }
  $("host").value = p.host;
  $("port").value = p.port;
  $("username").value = p.username;
  $("password").value = p.password;
  if (p.scheme) $("scheme").value = p.scheme;
  setMsg(st, "ok", `✓ ${p.host}:${p.port}` + (p.username ? ` · логин ${p.username}` : "") + " — сохранено");
  save();
}

function geminiLine(g) {
  if (!g) return "";
  if (g.error) return `<br><span class="bad">Gemini: ${esc(g.error)}</span>`;
  if (g.status >= 400) return `<br><span class="bad">Gemini: ответ ${g.status}</span>`;
  let html = `<br>Gemini: открывается (${g.ms} мс)`;
  if (g.country) {
    html += g.blocked
      ? `<br><span class="bad">Gemini видит страну ${flag(g.country)} ${esc(g.country)} — там он не работает</span>`
      : `<br>Gemini видит страну: ${flag(g.country)} <b>${esc(g.country)}</b> ✓`;
  }
  return html;
}

function proxyResultHtml(r) {
  if (!r.ok) return `<span class="bad">✗ ${esc(r.error || "Ошибка проверки")}</span>`;
  return `<span class="ok">✓ Прокси работает</span> · ${r.ms} мс<br>IP: <b>${esc(r.ip)}</b><br>` +
    `Страна: ${flag(r.countryCode)} ${esc(r.country)}${r.city ? ", " + esc(r.city) : ""}` + geminiLine(r.gemini);
}

async function runVpnCheck(out) {
  setMsg(out, "muted", "Прокси не указан — проверяю, работает ли Gemini через ваш VPN…");
  const r = await chrome.runtime.sendMessage({ type: "vpnCheck" });
  const v4 = r.v4 ? `IPv4: <b>${esc(r.v4)}</b> ${flag(r.v4info && r.v4info.countryCode)} ${esc((r.v4info && r.v4info.country) || "")}` : "IPv4: не определён";
  const v6 = r.v6 ? `<br>IPv6: <b>${esc(r.v6)}</b> ${flag(r.v6info && r.v6info.countryCode)} ${esc((r.v6info && r.v6info.country) || "")}` : "<br>IPv6: нет (утечки нет)";
  out.className = "test";
  out.innerHTML = `<span class="${r.verdict.ok ? "ok" : "bad"}">${r.verdict.ok ? "✓" : "✗"} ${esc(r.verdict.text)}</span><br>` +
    v4 + v6 + geminiLine(r.gemini);
}

async function runTest() {
  const out = $("testResult");
  const btn = $("test");
  await save();
  btn.disabled = true;
  btn.textContent = "Проверяю…";
  try {
    if (!$("host").value.trim() || !$("port").value.trim()) {
      await runVpnCheck(out);
      return;
    }
    setMsg(out, "muted", "Подключаюсь через прокси…");
    const r = await chrome.runtime.sendMessage({ type: "test" });
    if (!r) throw new Error("нет ответа");
    let html = proxyResultHtml(r);
    if (r.ok && r.directIp && !r.local) html += `<br><span class="muted">Ваш IP без прокси: ${esc(r.directIp)}</span>`;
    (r.backups || []).forEach((b, i) => {
      html += `<br><br><b>Запасной ${i + 1}</b> (${esc(b.label)}):<br>` + proxyResultHtml(b);
    });
    if (r.ok && !r.geminiEnabled) {
      html += `<br><span class="bad">⚠ Переключатель «Gemini через прокси» выключен — сейчас Gemini идёт напрямую, с вашего IP. Включите его вверху.</span>`;
    }
    out.className = "test";
    out.innerHTML = html;
  } catch (e) {
    setMsg(out, "bad", "✗ " + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Проверить соединение";
  }
}

async function findLocal() {
  const st = $("findStatus");
  const btn = $("findLocal");
  btn.disabled = true;
  btn.textContent = "Ищу…";
  setMsg(st, "muted", "Проверяю порты Hiddify, v2rayN, Clash, NekoRay…");
  try {
    let r;
    try {
      r = await chrome.runtime.sendMessage({ type: "findLocal" });
    } catch (e) {
      r = { ok: false, error: e.message };
    }
    if (!r || !r.ok) {
      setMsg(st, "bad", (r && r.error) || "Не найден");
      return;
    }
    $("scheme").value = r.scheme;
    $("host").value = r.host;
    $("port").value = r.port;
    $("username").value = "";
    $("password").value = "";
    $("enabled").checked = true;
    await save();
    setMsg(st, "ok", `✓ Найден ${r.app} (127.0.0.1:${r.port}) · выход: ${flag(r.countryCode)} ${r.country}. Gemini теперь идёт через него.`);
  } finally {
    btn.disabled = false;
    btn.textContent = "Найти VPN-клиент на компьютере";
  }
}

$("save").addEventListener("click", save);
$("findLocal").addEventListener("click", findLocal);
$("diagAdd").addEventListener("click", diagAdd);
$("diagClear").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "clearGeminiDiag" });
  $("diagSummary").textContent = "Диагностика Gemini";
  await showDiag();
});
TOGGLES.forEach((t) => $(t).addEventListener("change", save));
["input", "change"].forEach((ev) => $("quick").addEventListener(ev, onQuick));
$("quick").addEventListener("paste", () => setTimeout(onQuick, 0));
$("test").addEventListener("click", runTest);
$("openGemini").addEventListener("click", () => chrome.tabs.create({ url: "https://gemini.google.com/app" }));
$("openFlow").addEventListener("click", () => chrome.runtime.sendMessage({ type: "openFlow" }).catch(() => {}));
$("resetFlow").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "resetFlowFallback" });
  await chrome.runtime.sendMessage({ type: "openFlow" });
  setTimeout(showFlowState, 300);
});
$("tg").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: "https://t.me/neyraldrop" });
});
load();
