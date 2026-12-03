# Контракты «Читальни» — спецификация для команды

Проект: **«Читальня» — электронная библиотека книг из общественного достояния** (курс «Интернет-программирование», тема 13).

- Стек: **Next.js 15 (App Router) + TypeScript**, БД — **SQLite** (встроенный `node:sqlite`), ИИ — **Python-микросервис** (sentence-transformers, `multilingual-e5-small`), деплой — Docker + Nginx.
- Репозиторий: `/tmp/gutenberg-library` (локальный git, ветка `master`).
- Общие типы — в [`src/types.ts`](../src/types.ts). **Менять типы можно только согласованно с лида.**

## Расположение и зоны записи

| Участник | Зона записи (advisory) |
|---|---|
| lead | корень, конфиги, `scripts/fetch-books.mjs`, `scripts/seed.mjs`, `deploy/`, `docker-compose.yml` |
| backend-dev | `src/app/api/**`, `src/lib/server/**`, `src/lib/ai/**`, `tests/**` |
| frontend-dev | `src/app/**` (кроме `api/`), `src/components/**`, `src/lib/client/**`, `public/**` (кроме `covers/`) |
| ai-eng | `ai-service/**`, `scripts/reindex.mjs`, `scripts/run-eval.mjs`, `eval/**`, `docs/оценка-ИИ.md` |
| docs-writer | `README.md`, `docs/**` (кроме `CONTRACTS.md`, `оценка-ИИ.md`) |

## Экраны (4–6)

1. **`/` Каталог** — поиск по названию/автору, фильтры (язык, жанр), сортировка (популярность/название), пагинация. Блок «Поиск по смыслу» (ИИ).
2. **`/book/[id]` Книга** — обложка, метаданные, аннотация, «Читать», **«Похожие книги»** (ИИ-блок с graceful degradation), SSG (generateStaticParams).
3. **`/read/[id]` Читалка** — постраничный текст, позиция в localStorage + синхронизация на сервер, размер шрифта, тема, прогресс-бар, клавиатура ←/→.
4. **`/shelf` Моя полка** — закладки + читаемые книги с прогрессом (сервер по анонимному cookie-токену).
5. **`/about` О проекте** — статистика, как работает ИИ, источники данных.

## API (8 эндпоинтов, из них 4 изменяющих, 2 ИИ)

Все ответы — JSON. Ошибки: `{ "error": "<код>", "message": "<текст>" }` + статус.

| Метод и путь | Назначение |
|---|---|
| `GET /api/books?page&limit&q&lang&genre&sort` | список/поиск/фильтр/пагинация. `sort=popular\|title`. Ответ `BooksListResponse` |
| `GET /api/books/:id` | `BookDetail`, 404 если нет |
| `GET /api/books/:id/content?page=N` | `ReaderPage` (страница читалки) |
| `GET /api/books/:id/similar?limit=6` | **ИИ**: `SimilarResponse`. Работает на предвычисленных эмбеддингах — быстро; при недоступности — `degraded:true` + сообщение |
| `POST /api/semantic-search` | **ИИ**: `{ items, tookMs, ... }` — живой вызов сервиса эмбеддингов. **rate-limit 30 req/мин/IP**, таймаут 10 с (`EMBEDDINGS_TIMEOUT_MS`), тело `{ "query": "..." }` (query ≤ 300 симв.) |
| `GET /api/bookmarks` / `POST /api/bookmarks { bookId }` | закладки анонимного пользователя (cookie `reader_token`, httpOnly, 180 дней, создаётся автоматически) |
| `DELETE /api/bookmarks/:bookId` | снять закладку |
| `GET /api/reading-progress` / `PUT /api/reading-progress { bookId, page }` | позиция чтения (обезличенная, по токену) |

Правила ИИ-эндпоинтов: таймаут → HTTP 200 с `degraded:true, message:"ИИ-сервис недоступен..."` (основной сценарий живёт) либо 503 при исчерпании rate-limit; входные данные валидируются zod и ограничиваются по размеру.

## Схема SQLite (`data/library.db`)

```sql
books(id PK, title, authors JSON, language 'ru'|'en', genres JSON, subjects JSON,
      description, issued, downloads, cover_url, char_count, page_count,
      page_offsets JSON, text_body, embedding BLOB, embedding_model, embedding_at, created_at)
bookmarks(token, book_id, created_at, PK(token, book_id))
reading_progress(token, book_id, page, updated_at, PK(token, book_id))
```

- `authors` — `Author[]` из `src/types.ts`.
- `embedding` — `Float32Array(384)` как BLOB; пусто/NULL = эмбеддинга нет.
- `page_offsets` — массив стартовых смещений страниц в `text_body` (страница ≈1800 симв., граница по абзацу).

## Модуль ИИ (единый интерфейс, «в разработке — заглушка, на сервере — провайдер»)

```
src/lib/server/ai/provider.ts   → interface EmbeddingProvider { embed(texts, kind: 'query'|'passage') }
  ├─ HttpProvider  → POST {EMBEDDINGS_URL}/embed  (timeout, retry → EmbeddingUnavailableError)
  └─ StubProvider  → детерминированный bag-of-words по хэшам слов (dim 384), model: 'stub-hash-v1'
src/lib/server/ai/recommend.ts  → similarBooks(id), semanticSearch(query): cosine по всем книгам, кэш эмбеддингов в памяти
src/lib/server/rate-limit.ts    → sliding window per IP
```

Env: `EMBEDDINGS_PROVIDER=http|stub` (по умолчанию http), `EMBEDDINGS_URL=http://127.0.0.1:8001`, `EMBEDDINGS_TIMEOUT_MS`, `RATE_LIMIT_AI_PER_MIN`, `LIBRARY_DB`.

Python-сервис (`ai-service/`): FastAPI, `POST /embed {"texts": [...], "kind": "query"|"passage"}` → `{"vectors": [[...]], "model": "intfloat/multilingual-e5-small", "dim": 384}`; `GET /health`. Префиксы `query:`/`passage:` для e5 добавляет сам сервис. Ограничения: ≤32 текстов, ≤20 000 симв. на текст.

## Сценарии данных

- `npm run fetch-data` → `data/books.json`, `data/texts/*.txt`, `public/covers/*.jpg` (источник: каталог PG + зеркало aleph.gutenberg.org, политика: паузы 800 мс).
- `npm run seed` → `data/library.db` (таблица books; идемпотентен: bookmarks/progress не трогает).
- `npm run reindex` → эмбеддинги всех книг через ai-service.
- `npm run evaluate` → прогон eval-набора, отчёт `docs/оценка-ИИ.md`.

## Соглашения

- TypeScript strict; имена файлов компонентов — PascalCase; утилиты — camelCase.
- Стили: **чистый CSS** (`globals.css` + CSS-модули), дизайн-токены в `:root`. Без UI-библиотек.
- Коммиты: `фича: краткое описание` (на русском), атомарные.
- Адаптивность: mobile-first, брейкпоинты 640/1024.
- Время ответа: без ИИ < 500 мс (SSG + SQLite), ИИ < 15 с (индикатор загрузки обязателен).
