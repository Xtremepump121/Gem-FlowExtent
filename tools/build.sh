#!/bin/sh
# Собирает архивы для скачивания. Запуск из корня проекта: sh tools/build.sh
#   download/Gemini-Flow-Access-Chrome.zip — только расширение (папка Gemini-Flow-Access внутри)
#   phone-site.zip                         — страницы для телефонов (для своего хостинга)
set -e
cd "$(dirname "$0")/.."
cmp -s shared/parser.js extension/parser.js || { echo "shared/parser.js и extension/parser.js отличаются — скопируйте"; exit 1; }

TMP=$(mktemp -d)
DIR="$TMP/Gemini-Flow-Access"
mkdir "$DIR"
# Только файлы расширения: README.md заменяем коротким README.txt (открывается в любом блокноте).
for f in extension/*; do
  case "$f" in *.md) ;; *) cp "$f" "$DIR/" ;; esac
done
cp tools/extension-readme.txt "$DIR/README.txt"
mkdir -p download
rm -f download/Gemini-Flow-Access-Chrome.zip
(cd "$TMP" && zip -qrX "$OLDPWD/download/Gemini-Flow-Access-Chrome.zip" Gemini-Flow-Access)
rm -rf "$TMP"

rm -f phone-site.zip
zip -qrX phone-site.zip index.html ios android shared -x "*.md" -x "*.DS_Store"

echo "Готово:"; ls -l download/Gemini-Flow-Access-Chrome.zip phone-site.zip
