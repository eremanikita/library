#!/usr/bin/env bash
# Локальный запуск production-сборки «Читальни» (standalone-выход Next.js).
# Предполагается, что уже выполнено: pnpm build (и .next/standalone существует).
# Использование: deploy/run-prod.sh [порт] (по умолчанию 3000)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${1:-3000}"
STANDALONE="$ROOT/.next/standalone"

if [ ! -f "$STANDALONE/server.js" ]; then
  echo "Нет .next/standalone/server.js — сначала выполните: pnpm build" >&2
  exit 1
fi

# standalone-серверу нужны статика, public и БД рядом с server.js
mkdir -p "$STANDALONE/data"
cp -r "$ROOT/.next/static" "$STANDALONE/.next/"
rm -rf "$STANDALONE/public" && cp -r "$ROOT/public" "$STANDALONE/public"
cp "$ROOT/data/library.db" "$STANDALONE/data/library.db"

cd "$STANDALONE"
exec env HOSTNAME=0.0.0.0 PORT="$PORT" node server.js
