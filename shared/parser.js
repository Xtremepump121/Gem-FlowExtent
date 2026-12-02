// Разбирает строку прокси в любом формате:
//   ip:port:user:pass   user:pass:ip:port   user:pass@ip:port   ip:port@user:pass
//   http://user:pass@ip:port   socks5://ip:port   "ip port user pass"   ip:port
//   несколько строк с подписями: «IP: … Порт: … Логин: … Пароль: …»
// Мусор при копировании (невидимые символы, кавычки, «：», неразрывные пробелы) убирается.
// Пароль сохраняется как есть, даже если в нём есть «:» или «@».

const VPN_KEY_RE = /^\s*(vless|vmess|trojan|ss|ssr|hysteria2?|hy2|tuic|wireguard|wg):\/\//i;

function parseProxy(input) {
  const text = cleanProxyText(input);
  if (!text) return null;
  if (VPN_KEY_RE.test(text)) return null;

  const labeled = parseLabeled(text);
  if (labeled) return labeled;

  // Несколько прокси построчно — берём первую строку, которая распознаётся.
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    const p = parseLine(line);
    if (p) return p;
  }
  return lines.length > 1 ? parseLine(lines.join(" ")) : null;
}

// Это VPN-ключ (vless://, vmess:// …), а не прокси?
function isVpnKey(input) {
  return VPN_KEY_RE.test(cleanProxyText(input));
}

function cleanProxyText(input) {
  return String(input || "")
    .replace(/[​-‍⁠﻿­]/g, "")   // невидимые символы из Telegram и заметок
    .replace(/[   　]/g, " ")          // неразрывные пробелы
    .replace(/[：꞉∶]/g, ":")                              // «двоеточия» из других алфавитов
    .replace(/[＠]/g, "@")
    .replace(/\r/g, "\n")
    .replace(/^[\s"'`«»“”„<\[(]+|[\s"'`«»“”„>\])]+$/g, "")
    .trim();
}

const isPort = (t) => /^\d{1,5}$/.test(t) && +t > 0 && +t <= 65535;
const isIPv4 = (t) => /^(\d{1,3}\.){3}\d{1,3}$/.test(t) && t.split(".").every((n) => +n <= 255);
const isHostname = (t) =>
  /^(?=.{1,253}$)([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?\.)+([a-z]{2,}|xn--[a-z0-9-]{2,})$/i.test(t) ||
  t.toLowerCase() === "localhost";
const isHost = (t) => isIPv4(t) || isHostname(t);

function schemeOf(word) {
  const p = String(word || "").toLowerCase();
  if (p === "http") return "PROXY";
  if (p === "https") return "HTTPS";
  if (p.startsWith("socks4")) return "SOCKS4";
  if (p.startsWith("socks")) return "SOCKS5";
  return null;
}

// «IP: 1.2.3.4  Порт: 8000  Логин: user  Пароль: pass» — в одну строку или в несколько.
function parseLabeled(text) {
  const LABELS = {
    host: "ip|ip-?адрес|ip address|host|hostname|хост|сервер|server|адрес|address",
    port: "port|порт",
    user: "login|логин|user|username|user name|пользователь|имя пользователя",
    pass: "password|pass|pwd|пароль",
    type: "type|тип|protocol|протокол"
  };
  // Длинные подписи — первыми, чтобы «IP-адрес» не прочитался как «IP» со значением «-адрес».
  const all = Object.values(LABELS).join("|").split("|").sort((a, b) => b.length - a.length).join("|");
  const re = new RegExp(`(?:^|[\\s,;|])(${all})\\s*(?:[:=\\-—–]\\s*|\\s+)(\\S+)`, "gi");
  const found = {};
  let m;
  while ((m = re.exec(text))) {
    const label = m[1].toLowerCase();
    const key = Object.keys(LABELS).find((k) => new RegExp(`^(${LABELS[k]})$`, "i").test(label));
    if (key && !(key in found)) found[key] = m[2].replace(/[,;]$/, "");
  }
  if (!found.host) return null;
  let host = found.host.replace(/^[a-z0-9]+:\/\//i, "");
  let port = found.port || "";
  const hp = host.match(/^(.+):(\d{1,5})$/);
  if (hp) { host = hp[1]; port = port || hp[2]; }
  if (!isHost(host) || !isPort(port)) return null;
  const typeWord = (found.type || "").match(/socks5h?|socks4a?|socks|https?/i);
  const prefix = text.match(/^(https?|socks5h?|socks4a?|socks)\s*:\/\//i);
  return {
    scheme: schemeOf(typeWord ? typeWord[0] : prefix ? prefix[1] : ""),
    host,
    port,
    username: found.user || "",
    password: found.pass || ""
  };
}

function parseLine(line) {
  let s = line.trim();
  let scheme = null;
  const m = s.match(/^(https?|socks5h?|socks4a?|socks)\s*(?::\/\/|\s+)/i);
  if (m) {
    scheme = schemeOf(m[1]);
    s = s.slice(m[0].length);
  }
  s = s.replace(/\/+$/, "");
  if (!s) return null;

  const done = (host, port, username, password) => ({ scheme, host, port, username: username || "", password: password || "" });

  // user:pass@host:port или host:port@user:pass — «@» и «:» в пароле сохраняются.
  if (!/\s/.test(s) && s.includes("@")) {
    const at = s.lastIndexOf("@");
    const right = s.slice(at + 1), left = s.slice(0, at);
    let hp = right.match(/^(.+):(\d{1,5})$/);
    if (hp && isHost(hp[1]) && isPort(hp[2])) {
      const i = left.indexOf(":");
      return i < 0 ? done(hp[1], hp[2], left, "") : done(hp[1], hp[2], left.slice(0, i), left.slice(i + 1));
    }
    const first = s.indexOf("@");
    hp = s.slice(0, first).match(/^(.+):(\d{1,5})$/);
    if (hp && isHost(hp[1]) && isPort(hp[2])) {
      const cred = s.slice(first + 1);
      const i = cred.indexOf(":");
      return i < 0 ? done(hp[1], hp[2], cred, "") : done(hp[1], hp[2], cred.slice(0, i), cred.slice(i + 1));
    }
  }

  // host:port:user:pass или user:pass:host:port — части разделены только двоеточием.
  if (!/\s/.test(s)) {
    const parts = s.split(":");
    const hi = findHostPort(parts);
    if (hi) {
      const [h, p] = hi;
      if (h === 0) return done(parts[0], parts[1], parts[2], parts.slice(3).join(":"));
      if (p === parts.length - 1) return done(parts[h], parts[p], parts[0], parts.slice(1, h).join(":"));
      const rest = parts.filter((_, i) => i !== h && i !== p);
      return done(parts[h], parts[p], rest[0], rest.slice(1).join(":"));
    }
  }

  // Остальное: «ip port user pass», «ip;port;user;pass» и т.п.
  const tokens = s.split(/[\s:@;,|]+/).filter(Boolean);
  const hi = findHostPort(tokens);
  if (!hi) return null;
  const rest = tokens.filter((_, i) => i !== hi[0] && i !== hi[1]);
  return done(tokens[hi[0]], tokens[hi[1]], rest[0], rest.slice(1).join(":"));
}

// Ищем хост и соседний с ним порт: сначала IP, затем доменное имя.
function findHostPort(tokens) {
  for (const test of [isIPv4, isHostname]) {
    for (let i = 0; i < tokens.length; i++) {
      if (!test(tokens[i])) continue;
      if (isPort(tokens[i + 1] || "")) return [i, i + 1];
      if (isPort(tokens[i - 1] || "")) return [i, i - 1];
    }
  }
  return null;
}

if (typeof module !== "undefined") module.exports = { parseProxy, isVpnKey };
