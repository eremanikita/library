# ai-service — сервис эмбеддингов «Читальни»

FastAPI + sentence-transformers, модель **`intfloat/multilingual-e5-small`**
(118 млн параметров, **dim 384**, мультиязычная ru/en). Работает на CPU.
Вызывается только бэкендом Next.js (`EMBEDDINGS_URL`, по умолчанию `http://127.0.0.1:8001`).

## Эндпоинты

| Метод | Путь | Описание |
|---|---|---|
| `GET` | `/health` | `{"status":"ok","model":"intfloat/multilingual-e5-small","dim":384}` |
| `POST` | `/embed` | `{"texts":[...],"kind":"query"\|"passage"}` → `{"vectors":[[...]],"model":...,"dim":384,"kind":...}` |

- **Префиксы e5** (`"query: "` / `"passage: "`) добавляет сам сервис — клиент присылает
  сырой текст.
- Векторы **нормированы** (norm = 1.0) — косинусная близость = скалярное произведение.
- Ограничения запроса: **≤ 32 текстов**, **≤ 20 000 симв. на текст** (лишнее обрезается).
- Модель грузится один раз при старте; если при старте сети/модели не было — сервис
  поднимется, `/health` вернёт `model_not_loaded`, `/embed` — 503 (приложение живёт
  дальше без ИИ-функций).

## Установка (один раз)

```bash
# python3.10-venv нужен для venv (Ubuntu): sudo apt install python3.10-venv
cd ai-service
python3 -m venv .venv                       # .venv в .gitignore
.venv/bin/pip install --upgrade pip         # старый pip 22 падает на resolver'е
# torch отдельно, CPU-сборка (~196 МБ, без CUDA):
.venv/bin/pip install torch --index-url https://download.pytorch.org/whl/cpu
# если индекс недоступен — зеркала Artifactory уже настроены: просто pip install torch
.venv/bin/pip install -r requirements.txt   # fastapi, uvicorn, sentence-transformers==5.0.0
```

## Запуск

```bash
cd ai-service
HF_HOME=/tmp/hf .venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 8001
```

- При первом запуске модель **скачается с huggingface.co** в `HF_HOME`
  (`/tmp/hf`): ~470 МБ на диске (`model.safetensors`). Модель публичная —
  HF-токен не нужен; `HF_HUB_OFFLINE` должен быть не установлен.
- Дождитесь в логах `Модель загружена, dim=384` (у нас — ~20–30 с).

Проверка:

```bash
curl -s http://127.0.0.1:8001/health
curl -s -X POST http://127.0.0.1:8001/embed \
  -H 'content-type: application/json' \
  -d '{"texts":["Анна Каренина — Лев Толстой. Роман."],"kind":"passage"}'
```

## Env-переменные

| Переменная | По умолчанию | Смысл |
|---|---|---|
| `HF_HOME` | `~/.cache/huggingface` | кэш модели (у проекта — `/tmp/hf`, ~470 МБ) |
| `EMBEDDINGS_MODEL` | `intfloat/multilingual-e5-small` | id модели HF |
| `PORT` | `8001` | порт для `python app.py` (uvicorn CLI игнорирует, порт задаётся флагом `--port`) |

Переменная `EMBEDDINGS_URL` (клиентская, `http://127.0.0.1:8001`) — читает
бэкенд Next.js и скрипты `reindex.mjs`/`run-eval.mjs`, не этот сервис.

## Запуск в Docker

`docker compose build ai` (сборка описана в `Dockerfile` рядом). Если сеть до
`download.pytorch.org`/`pypi.org` медленная (например, удалённый docker-демон),
предварительно скачайте колёса локально — сборка поставит их оффлайн:

```bash
bash scripts/download-wheels.sh     # → ai-service/wheels/ (~300 МБ, не в git)
docker compose build ai             # ставит из wheels/, если они есть
```

При первом старте контейнера модель скачается с huggingface.co в volume
`hf-cache` (~470 МБ). Если и до huggingface.co сеть медленная — кэш можно
перенести в volume любым способом (например, собрать одноразовый образ с
файлами `HF_HOME` и скопировать их в volume).

## Замеры производительности (CPU, 1 воркер)

Замерено 03.12.2026 на этой машине (Python 3.10, torch 2.14.1+cpu):

| Операция | Время |
|---|---|
| Батч 16 коротких текстов (синтетика) | ≈69 мс (52–97 мс, 5 прогонов) |
| Батч 16 реальных текстов книг (reindex, ~1000+ симв.) | ≈335 мс (~21 мс/текст) |
| Первый запрос после старта | +~1–2 с (прогрев) |
| Загрузка модели при старте | ~20–30 с (из кэша HF) |

Реальный прогон `npm run reindex` на библиотеке из 85 книг: **3.3 с, ~25 книг/с
(~39 мс/книга)**. Точные цифры печатает сам скрипт по завершении.

## Ограничения и особенности

- **1 воркер** и однопоточный `/embed`: модель в памяти ~1.3 ГБ RSS; несколько
  воркеров = несколько копий модели — не нужно.
- Сервис слушает только `127.0.0.1` (не выставлять наружу: эндпоинт без аутентификации).
- Время ответа растёт линейно от числа текстов; для семантического поиска
  достаточно 1 текста (kind=query) — ~10–20 мс.
- Если `/embed` вернул 503 — модель не загрузилась: смотрите логи uvicorn,
  проверьте `HF_HOME` и сеть до huggingface.co.

## Остановка / перезапуск

```bash
# найти PID:
pgrep -f 'uvicorn app:app'
# остановить:
kill <PID>
# запустить заново — как в разделе «Запуск» (модель уже в кэше HF_HOME).
```
