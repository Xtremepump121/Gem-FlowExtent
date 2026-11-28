// ==UserScript==
// @name         Gemini Patch (iOS)
// @description  Убирает экран «Gemini не поддерживается в вашей стране». Для приложения Userscripts в Safari.
// @version      2.1.0
// @match        https://gemini.google.com/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// ==/UserScript==

// Та же логика, что в gemini-patch.js расширения:
// Gemini получает страну в window.WIZ_global_data.vXmutd и по ней решает,
// показывать ли экран блокировки. Подменяем страну на поддерживаемую (Нидерланды).
(() => {
  const KEY = "vXmutd";
  const SUPPORTED = '%.@."NL","ZZ","UasZ0A\\u003d\\u003d"]';
  const BLOCKED_RE = /^%\.@\."([A-Z]{2})"/;
  // Подменяем только страны, где Gemini недоступен. Если страница уже видит
  // поддерживаемую страну (например, через прокси), ничего не трогаем —
  // иначе подмена ломает отправку сообщений («Что-то пошло не так»).
  const BLOCKED = ["RU", "BY", "CN", "IR", "KP", "SY", "CU", "HK", "MO"];
  let stored;

  function patch(data) {
    try {
      if (data && typeof data[KEY] === "string") {
        const m = data[KEY].match(BLOCKED_RE);
        if (m && BLOCKED.includes(m[1])) {
          console.log(`[GeminiPatch] country ${m[1]} -> NL`);
          data[KEY] = SUPPORTED;
        }
      }
    } catch (e) {
      console.warn("[GeminiPatch] failed", e);
    }
    return data;
  }

  try {
    if (window.WIZ_global_data) stored = patch(window.WIZ_global_data);
    Object.defineProperty(window, "WIZ_global_data", {
      configurable: true,
      enumerable: true,
      get() { return stored; },
      set(v) { stored = patch(v); }
    });
  } catch (e) {
    console.warn("[GeminiPatch] cannot hook WIZ_global_data", e);
  }
})();
