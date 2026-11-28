// Разбирает строку прокси в любом формате:
//   ip:port:user:pass   user:pass:ip:port   user:pass@ip:port   ip:port@user:pass
//   http://user:pass@ip:port   socks5://ip:port   "ip port user pass"   ip:port
function parseProxy(input) {
  let s = String(input || "").trim();
  if (!s) return null;

  // Тип прокси из префикса (http://, socks5:// и т.п.)
  let scheme = null;
  const m = s.match(/^\s*(https?|socks5h?|socks4a?|socks)\s*:\/\//i);
  if (m) {
    const p = m[1].toLowerCase();
    scheme = p === "http" ? "PROXY" : p === "https" ? "HTTPS" : p.startsWith("socks4") ? "SOCKS4" : "SOCKS5";
    s = s.slice(m[0].length);
  }
  s = s.replace(/\/+$/, "");

  const tokens = s.split(/[\s:@;,|]+/).filter(Boolean);
  if (tokens.length < 2) return null;

  const isPort = (t) => /^\d{1,5}$/.test(t) && +t > 0 && +t <= 65535;
  const isIPv4 = (t) => /^(\d{1,3}\.){3}\d{1,3}$/.test(t) && t.split(".").every((n) => +n <= 255);
  const isHostname = (t) =>
    /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i.test(t) || t.toLowerCase() === "localhost";

  // Ищем хост: сначала IP, затем доменное имя. Предпочитаем тот, рядом с которым стоит порт.
  const candidates = [];
  tokens.forEach((t, i) => {
    if (isIPv4(t)) candidates.push({ i, rank: 0 });
    else if (isHostname(t)) candidates.push({ i, rank: 1 });
  });
  let host = -1, port = -1;
  for (const pass of [0, 1]) {
    for (const c of candidates.filter((c) => c.rank === pass)) {
      if (isPort(tokens[c.i + 1] || "")) { host = c.i; port = c.i + 1; break; }
      if (isPort(tokens[c.i - 1] || "")) { host = c.i; port = c.i - 1; break; }
    }
    if (host >= 0) break;
  }
  if (host < 0) return null;

  const rest = tokens.filter((_, i) => i !== host && i !== port);
  return {
    scheme,
    host: tokens[host],
    port: tokens[port],
    username: rest[0] || "",
    password: rest.slice(1).join(":")
  };
}

if (typeof module !== "undefined") module.exports = { parseProxy };
