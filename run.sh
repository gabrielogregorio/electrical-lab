#!/usr/bin/env bash
# Abre a Bancada em http://127.0.0.1:8960
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d node_modules ]; then
  pnpm install --frozen-lockfile
fi

# Recompila só quando algum fonte é mais novo que a última versão pronta.
if [ ! -f dist/index.html ] || [ -n "$(find src index.html package.json vite.config.ts -newer dist/index.html -print -quit)" ]; then
  pnpm run build
fi

exec pnpm run preview --strictPort
