<div align="center">

# Gemini & Flow Access

**Gemini и Google Flow через ваш прокси или VPN — на компьютере, iPhone и Android.**
Через прокси идут только Gemini и Flow, всё остальное открывается как обычно.

[![Сайт настройки](https://img.shields.io/badge/📱_Сайт_настройки-открыть-1a73e8?style=for-the-badge)](https://xtremepump121.github.io/Gem-FlowExtent/)
[![Скачать расширение](https://img.shields.io/badge/💻_Расширение_Chrome-скачать-188038?style=for-the-badge)](https://xtremepump121.github.io/Gem-FlowExtent/download/Gemini-Flow-Access-Chrome.zip)
[![Telegram](https://img.shields.io/badge/Telegram-@neyraldrop-229ed9?style=for-the-badge&logo=telegram)](https://t.me/neyraldrop)

![Версия](https://img.shields.io/badge/версия-2.5.0-5f6368)
![Chrome](https://img.shields.io/badge/Chrome-108%2B-5f6368?logo=googlechrome&logoColor=white)
![iOS](https://img.shields.io/badge/iOS-Shadowrocket%20%7C%20sing--box-5f6368?logo=apple)
![Android](https://img.shields.io/badge/Android-sing--box-5f6368?logo=android&logoColor=white)

</div>

---

## Что умеет

| | Компьютер (Chrome) | iPhone / iPad | Android |
|---|:---:|:---:|:---:|
| Gemini и Flow через прокси, остальное напрямую | ✅ | ✅ | ✅ |
| Прокси любого формата (`ip:port:login:pass`, `socks5://…` и т.п.) | ✅ | ✅ | ✅ |
| VPN-ключи (vless, vmess, trojan, ss, hysteria2) | ✅ через VPN-клиент | ✅ | ✅ |
| Прокси и VPN вместе | ✅ | ✅ | ✅ |
| Запасные прокси (автопереключение) | ✅ | — | — |
| Проверка соединения: IP, страна, **какую страну видит Gemini** | ✅ | ✅ IP, страна, провайдер | ✅ IP, страна, провайдер |
| Показ реального соединения, когда ничего не включено | ✅ | ✅ | ✅ |
| Проверка VPN: утечка IPv6, «Google считает сервер российским» | ✅ | — | — |
| Патч Flow без прокси | ✅ | ✅ Userscripts | ✅ Firefox |
| Патч экрана «Gemini не поддерживается в вашей стране» | ✅ | ✅ Userscripts | ✅ Firefox |

## Быстрый старт

### 💻 Компьютер — расширение для Chrome

1. [**Скачайте только расширение**](https://xtremepump121.github.io/Gem-FlowExtent/download/Gemini-Flow-Access-Chrome.zip) (архив 27 КБ) и распакуйте его — появится папка **`Gemini-Flow-Access`**.
   Положите её в постоянное место, например в «Документы».
2. Откройте `chrome://extensions` → включите **«Режим разработчика»** → **«Загрузить распакованное расширение»** → выберите папку **`Gemini-Flow-Access`**.
3. Нажмите на значок расширения:
   - **есть прокси** — вставьте его в поле и включите **«Gemini через прокси»**;
   - **есть VPN-программа** (Hiddify, v2rayN, Clash, NekoRay) — нажмите **«Найти VPN-клиент на компьютере»**;
   - **VPN на весь компьютер** — просто нажмите **«Проверить соединение»**.
4. **«Проверить соединение»** → должно быть «Gemini видит страну: … ✓».

Подходит для Chrome, Яндекс Браузера, Edge, Opera, Brave. Подробно — [extension/README.md](extension/README.md).

### 📱 iPhone и 🤖 Android

Откройте на телефоне **[xtremepump121.github.io/Gem-FlowExtent](https://xtremepump121.github.io/Gem-FlowExtent/)** и следуйте шагам.

**Flow без прокси:** первый раздел страницы — поставьте патч Flow (Userscripts на iPhone, Firefox + Violentmonkey на Android) и нажмите «Открыть Flow». Подробно для iPhone: [ios/FLOW.md](ios/FLOW.md).

**Gemini:**
1. Вставьте **прокси** и/или **VPN-ключ**.
2. Скачайте готовый конфиг и откройте его в **Shadowrocket** или **sing-box** (бесплатный).
3. Нажмите **«Проверить соединение»**.

Подробно, со ссылками на приложения и настройкой профилей — [iPhone](ios/SETUP.md) и [Android](android/SETUP.md). VPN-ключ: где взять и как настроить — [VPN-KEY.md](VPN-KEY.md).

## Как это выглядит

<table>
<tr>
<td align="center" width="33%"><img src="docs/screenshots/extension-popup.png" width="260"><br><sub>Расширение для Chrome</sub></td>
<td align="center" width="33%"><img src="docs/screenshots/ios-setup.png" width="260"><br><sub>Настройка на iPhone</sub></td>
<td align="center" width="33%"><img src="docs/screenshots/android-setup.png" width="260"><br><sub>Настройка на Android</sub></td>
</tr>
</table>

## Частые проблемы

| Проблема | Решение |
|---|---|
| Gemini открывается, но пишет «Что-то пошло не так» | Обновите расширение до 2.2+ и выключите «Патч Gemini». Откройте «Диагностика Gemini» в расширении |
| «Gemini пока не поддерживается в вашей стране» | Не включён «Gemini через прокси», или Google считает прокси/VPN российским — смотрите строку «Gemini видит страну» в проверке |
| С VPN Gemini работает не на всех серверах | Нажмите «Проверить соединение» без прокси: расширение покажет утечку IPv6 или что Google не принимает сервер |
| Проверка показывает ваш город | Перезапустите Chrome, выключите VPN-расширения в Chrome (прокси может контролировать только одно расширение) |
| SOCKS5 с логином и паролем не работает | Chrome это не поддерживает — используйте тот же прокси как HTTP |
| Ответ модели идёт очень долго | Медленный прокси — попробуйте другой или добавьте запасные |

Важно: Google определяет страну по своим данным, и она может отличаться от той, что пишет продавец прокси.
Решает именно строка **«Gemini видит страну»** в проверке.

## Как это работает

- **Компьютер.** Расширение настраивает Chrome так, что только домены Gemini и Flow идут через прокси (PAC-скрипт),
  остальные сайты — напрямую. Патч Flow на лету правит код страницы Flow, снимая региональную проверку; если патч
  не сработал, Flow автоматически переключается на прокси.
- **Телефоны.** Chrome на iOS и Android не поддерживает расширения, поэтому страница настройки собирает конфиг для
  приложения-прокси (Shadowrocket или sing-box) с правилами только для доменов Gemini и Flow. Всё считается прямо в
  браузере — прокси и ключи никуда не отправляются.

## Структура

```
extension/   расширение для Chrome (компьютер) — исходники
download/    готовый архив расширения для скачивания (собирается tools/build.sh)
tools/       сборка архивов
ios/         страница настройки для iPhone и iPad
android/     страница настройки для Android
shared/      общий код страниц телефонов: разбор прокси и ключей, конфиги, проверка, патч Gemini
docs/        скриншоты
VPN-KEY.md   где взять VPN-ключ и как его настроить на всех устройствах
index.html   стартовая страница сайта (выбор устройства)
```

## Для разработчика

<details>
<summary>Публикация сайта, обновление, домены</summary>

- **Сайт для телефонов** — GitHub Pages: Settings → Pages → Deploy from a branch → `main` / `(root)`.
- **Список доменов** через прокси: `extension/background.js` (`DEFAULT_DOMAINS`, при изменении увеличьте `DOMAINS_REV`)
  и `shared/mobile.js` (`PROXY_DOMAINS`) — меняйте оба.
- `extension/parser.js` и `shared/parser.js` — одинаковые копии (расширению нужен файл внутри своей папки).
- После изменений в `extension/` или страницах телефонов выполните `sh tools/build.sh` — он пересоберёт
  `download/Gemini-Flow-Access-Chrome.zip` и `phone-site.zip` и проверит, что копии `parser.js` совпадают.
- Обновление расширения у пользователя: заменить файлы папки `extension` и нажать ⟳ на `chrome://extensions` —
  настройки сохраняются.

</details>

## История версий

| Версия | Что нового |
|---|---|
| **2.6.2** | Конфиг sing-box: QUIC/UDP и IPv6 до Gemini больше не уходят в прокси, который их не передаёт (страница грузилась рывками или не грузилась); DNS только IPv4; раздел «sing-box включён, но сбоит» в инструкциях |
| **2.6.1** | Расширение скачивается отдельным архивом (27 КБ) без остального проекта; инструкция по установке внутри архива |
| **2.6** | Инструкция по VPN-ключам ([VPN-KEY.md](VPN-KEY.md)); поле ключа принимает список ключей и подписку в base64; Прокси вставляется в любом виде: с подписями «IP / Порт / Логин / Пароль», с мусором из Telegram, пароли с «:» и «@»; VPN-ключ из поля прокси переносится сам; кнопка «Открыть Gemini»; подробные инструкции со ссылками на приложения ([iPhone](ios/SETUP.md), [Android](android/SETUP.md)); sing-box для iPhone — официальный sing-box MT |
| **2.5** | Патч Flow без прокси на iPhone и Android (кнопка «Открыть Flow»); проверка на телефонах показывает реальное соединение, провайдера и куда идёт Gemini; запасной сервис IP |
| **2.4** | Прокси и VPN вместе; запасные прокси; поиск VPN-клиента на компьютере; проверка VPN (IPv6, страна по Google); VPN-ключи на телефонах; меньше лишних «ошибок» в Chrome |
| **2.3** | Проверка показывает страну, которую видит Gemini; исправлена проверка, уходившая мимо прокси; предупреждение о VPN-расширениях |
| **2.2** | Исправлено «Что-то пошло не так» в чате Gemini; диагностика Gemini; страницы настройки для iPhone и Android |
| **2.1** | Gemini через прокси, патч Gemini, патч Flow с переключением на прокси |

---

<div align="center">
<sub>Проект не связан с Google. Используйте на свой страх и риск и соблюдайте правила сервисов.<br>
Вопросы и новости — <a href="https://t.me/neyraldrop">Telegram @neyraldrop</a></sub>
</div>
