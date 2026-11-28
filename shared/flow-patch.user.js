// ==UserScript==
// @name         Gemini & Flow Access — патч Flow (без прокси)
// @namespace    https://github.com/Xtremepump121/Gem-FlowExtent
// @description  Снимает региональную проверку Google Flow прямо в странице. Для iPhone (Userscripts в Safari) и Android (Violentmonkey в Firefox).
// @version      2.5.1
// @homepageURL  https://github.com/Xtremepump121/Gem-FlowExtent
// @updateURL    https://xtremepump121.github.io/Gem-FlowExtent/shared/flow-patch.user.js
// @downloadURL  https://xtremepump121.github.io/Gem-FlowExtent/shared/flow-patch.user.js
// @match        https://flow.google.com/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// ==/UserScript==

// Та же логика, что патч Flow в расширении для компьютера (extension/patch.js + flow.js),
// только без отладчика: перехватываем главный скрипт Flow до выполнения, скачиваем его,
// заменяем проверку региона `_.xx(a, 31)` на `true` и выполняем исправленную копию.
(() => {
  const TAG = "[FlowPatch]";
  const BUNDLE_RE = /^https:\/\/www\.gstatic\.com\/.*AiSandboxAngularFrontend.*\/m=_b(?:[?#]|$)/;
  const REGION_RE = /_\.([a-zA-Z0-9_$]+)\(([a-zA-Z0-9_$]+),\s*31\)/g;
  const AGE_RE = /_\.([a-zA-Z0-9_$]+)\(([a-zA-Z0-9_$]+),\s*32\)/g;
  const BACK_KEY = "flowPatchReturnedHome";

  // Flow уже перенаправил на «страна не поддерживается» — возвращаемся на главную один раз,
  // там патч сработает до проверки.
  if (/\/unsupported-country\/?$/.test(location.pathname)) {
    if (!sessionStorage.getItem(BACK_KEY)) {
      sessionStorage.setItem(BACK_KEY, "1");
      location.replace("/");
    } else {
      console.warn(TAG, "Flow снова открыл unsupported-country — патч не помог, нужен прокси или VPN");
    }
    return;
  }

  function patchSource(src) {
    const region = [...src.matchAll(REGION_RE)];
    const age = [...src.matchAll(AGE_RE)];
    if (region.length !== 1 || age.length !== 1) {
      throw new Error(`сигнатура не найдена (31: ${region.length}, 32: ${age.length}) — Flow обновился`);
    }
    const [, fn, arg] = region[0];
    if (fn !== age[0][1] || arg !== age[0][2]) throw new Error("сигнатура изменилась — Flow обновился");
    return src.replace(new RegExp(`_\\.${fn.replace(/\$/g, "\\$")}\\(${arg.replace(/\$/g, "\\$")},\\s*31\\)`, "g"), "true");
  }

  // Страница требует Trusted Types: свой код выполняем через собственную политику.
  let policy = null;
  try {
    if (window.trustedTypes) policy = trustedTypes.createPolicy("flow-geo-patch", { createScript: (s) => s, createScriptURL: (u) => u });
  } catch (e) {
    console.warn(TAG, "Trusted Types policy:", e);
  }

  function runScript(code, nonce, after) {
    const s = document.createElement("script");
    if (nonce) s.nonce = nonce;
    s.textContent = policy ? policy.createScript(code) : code;
    after.parentNode.insertBefore(s, after.nextSibling);
  }

  async function handle(original) {
    const src = original.src;
    const nonce = original.nonce || original.getAttribute("nonce") || "";
    try {
      const res = await fetch(src, { credentials: "omit", cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const patched = patchSource(await res.text());
      runScript(patched, nonce, original);
      sessionStorage.removeItem(BACK_KEY);
      console.log(TAG, "✅ региональная проверка снята");
    } catch (e) {
      // Не получилось — запускаем оригинал, чтобы страница хотя бы работала как обычно.
      console.warn(TAG, "патч не сработал:", e.message || e);
      const s = document.createElement("script");
      if (nonce) s.nonce = nonce;
      s.src = policy ? policy.createScriptURL(src) : src;
      original.parentNode.insertBefore(s, original.nextSibling);
    }
  }

  let done = false;
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (done || node.tagName !== "SCRIPT" || !BUNDLE_RE.test(node.src || "")) continue;
        done = true;
        // Не даём браузеру выполнить оригинал.
        node.type = "javascript/blocked";
        node.addEventListener("beforescriptexecute", (e) => e.preventDefault(), { once: true });
        observer.disconnect();
        handle(node);
      }
    }
  });
  observer.observe(document.documentElement || document, { childList: true, subtree: true });
})();
