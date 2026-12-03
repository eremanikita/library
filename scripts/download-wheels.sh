#!/usr/bin/env bash
# Предскачивание колёс ИИ-сервиса в ai-service/wheels/ (не в git).
# Дальше `docker compose build ai` ставит пакеты оффлайн — быстро и одинаково
# на любой машине/демоне. Без колёс Dockerfile просто ставит с сети.
#
# Запуск:  bash scripts/download-wheels.sh
# Требует: python3 + pip с доступом к pypi.org и download.pytorch.org.
set -euo pipefail
cd "$(dirname "$0")/../ai-service"
mkdir -p wheels

# torch CPU для python 3.12 / linux x64 (образ — python:3.12-slim):
pip download --no-deps -d wheels \
  --index-url https://download.pytorch.org/whl/cpu \
  --python-version 3.12 --only-binary=:all: --implementation cp --abi cp312 \
  --platform manylinux_2_28_x86_64 \
  'torch==2.15.0+cpu'

# Остальные зависимости (torch берётся из wheels, не с PyPI — без CUDA):
pip download -d wheels -r requirements.txt \
  --find-links wheels \
  --python-version 3.12 --only-binary=:all: --implementation cp --abi cp312 \
  --platform manylinux_2_28_x86_64 --platform manylinux2014_x86_64 \
  --platform manylinux_2_17_x86_64 --platform linux_x86_64

echo "Готово: $(ls wheels/*.whl | wc -l) колёс, $(du -sh wheels | cut -f1)."
echo "Сборка образа: docker compose build ai"
