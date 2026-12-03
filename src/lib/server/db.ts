/**
 * db.ts — слой доступа к данным «Читальни» (node:sqlite, DatabaseSync).
 *
 * - Singleton-соединение: LIBRARY_DB (относительный путь — от process.cwd()),
 *   по умолчанию data/library.db; WAL; foreign_keys ON.
 * - Prepared statements: кэшируются по ключу и переживают повторные вызовы;
 *   при пересоздании соединения (closeDb в тестах) кэш сбрасывается.
 * - UDF normlower() — языкозависимый lower (JS toLowerCase: ru + en),
 *   нужен для сортировки по названию и поискa LIKE без учёта регистра.
 *
 * Экспортируемые функции синхронные: SQLite in-process, задержки микроскопические.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { ensureSchema } from './schema';
import type {
  Author,
  BookDetail,
  BookListItem,
  BooksListResponse,
  BookmarkItem,
  ProgressItem,
  ReaderPage,
} from '../../types';

/* ---------- строка books ---------- */

interface BookRow {
  id: number;
  title: string;
  authors: string;
  language: string;
  genres: string;
  subjects: string;
  description: string | null;
  issued: string | null;
  downloads: number;
  cover_url: string | null;
  char_count: number;
  page_count: number;
  page_offsets: string;
  text_body: string;
  embedding: Uint8Array | null;
  embedding_model: string | null;
  embedding_at: string | null;
}

/** Колонки для списков (без тяжёлых text_body/page_offsets/embedding). */
const LIST_COLUMNS = `id, title, authors, language, genres, subjects, issued, downloads,
  cover_url, char_count, page_count,
  (embedding IS NOT NULL AND length(embedding) > 0) AS has_embedding`;

/* ---------- соединение ---------- */

type GlobalWithDb = typeof globalThis & { __chitalnyaSqlite?: DatabaseSync };
const globalRef = globalThis as GlobalWithDb;

/** Кэш prepared statements: ключ → statement. Сбрасывается в closeDb(). */
const stmtCache = new Map<string, StatementSync>();

function connect(): DatabaseSync {
  const configured = process.env.LIBRARY_DB?.trim() || 'data/library.db';
  const dbPath = path.isAbsolute(configured)
    ? configured
    : path.resolve(process.cwd(), configured);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const conn = new DatabaseSync(dbPath);
  conn.exec('PRAGMA journal_mode = WAL;');
  conn.exec('PRAGMA foreign_keys = ON;');
  ensureSchema(conn);
  // языкозависимый lower для ORDER BY / LIKE (кириллица + латиница)
  conn.function('normlower', (value) => String(value ?? '').toLowerCase());
  return conn;
}

/** Singleton-соединение с библиотекой (создаёт БД и схему при необходимости). */
export function getDb(): DatabaseSync {
  const existing = globalRef.__chitalnyaSqlite;
  if (existing) return existing;
  const conn = connect();
  globalRef.__chitalnyaSqlite = conn;
  return conn;
}

/** Закрыть соединение и сбросить кэш (для тестов и graceful shutdown). */
export function closeDb(): void {
  const conn = globalRef.__chitalnyaSqlite;
  if (!conn) return;
  globalRef.__chitalnyaSqlite = undefined;
  stmtCache.clear();
  listStmtCache.clear();
  try {
    conn.close();
  } catch {
    // соединение уже закрыто — не критично
  }
}

function stmt(key: string, sql: string): StatementSync {
  let s = stmtCache.get(key);
  if (!s) {
    s = getDb().prepare(sql);
    stmtCache.set(key, s);
  }
  return s;
}

/* ---------- мапперы ---------- */

function parseJsonArray<T>(raw: string | null | undefined): T[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? (value as T[]) : [];
  } catch {
    return [];
  }
}

/** Год из issued вида «2006-04-25» / «1996». */
function parseYear(issued: string | null | undefined): number | null {
  if (!issued) return null;
  const m = /(\d{4})/.exec(issued);
  if (!m) return null;
  const year = Number(m[1]);
  return year >= 1 && year <= 2100 ? year : null;
}

function normLang(language: string | null | undefined): 'ru' | 'en' {
  return language?.trim().toLowerCase().startsWith('ru') ? 'ru' : 'en';
}

function toListItem(row: BookRow, hasEmbedding: boolean): BookListItem {
  return {
    id: row.id,
    title: row.title,
    authors: parseJsonArray<Author>(row.authors),
    language: normLang(row.language),
    genres: parseJsonArray<string>(row.genres),
    subjects: parseJsonArray<string>(row.subjects),
    year: parseYear(row.issued),
    downloads: row.downloads ?? 0,
    coverUrl: row.cover_url ?? null,
    charCount: row.char_count ?? 0,
    pageCount: row.page_count ?? 0,
    hasEmbedding,
  };
}

/** «YYYY-MM-DD HH:MM:SS» (sqlite datetime('now'), UTC) → ISO 8601. */
function sqlTsToIso(value: string | null | undefined): string {
  if (!value) return new Date(0).toISOString();
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(value);
  return m ? `${m[1]}T${m[2]}.000Z` : value;
}

function progressPercent(page: number | null, totalPages: number): number | null {
  if (page == null || page < 1 || totalPages < 1) return null;
  return Math.min(100, Math.round((page / totalPages) * 100));
}

/* ---------- каталог: список/поиск/фильтр ---------- */

export type BookSort = 'popular' | 'title';

export interface ListBooksOptions {
  /** поиск по title и authors, без учёта регистра */
  q?: string;
  lang?: 'ru' | 'en';
  genre?: string;
  page?: number;
  /** 1..48 */
  limit?: number;
  sort?: BookSort;
}

export const MAX_PAGE_SIZE = 48;
export const DEFAULT_PAGE_SIZE = 24;

interface ListShape {
  q: boolean;
  lang: string | null;
  genre: boolean;
  sort: BookSort;
}

const listStmtCache = new Map<string, { rows: StatementSync; count: StatementSync }>();

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function listSql(shape: ListShape): { rowsSql: string; countSql: string } {
  const conds: string[] = [];
  if (shape.q) {
    conds.push(`(normlower(title) LIKE ? ESCAPE '\\' OR normlower(authors) LIKE ? ESCAPE '\\')`);
  }
  if (shape.lang) conds.push('language = ?');
  if (shape.genre) {
    conds.push('EXISTS (SELECT 1 FROM json_each(books.genres) je WHERE je.value = ?)');
  }
  const where = conds.length > 0 ? ` WHERE ${conds.join(' AND ')}` : '';
  const order =
    shape.sort === 'title' ? 'ORDER BY normlower(title) ASC, id ASC' : 'ORDER BY downloads DESC, id ASC';
  return {
    rowsSql: `SELECT ${LIST_COLUMNS} FROM books${where} ${order} LIMIT ? OFFSET ?`,
    countSql: `SELECT COUNT(*) AS total FROM books${where}`,
  };
}

function getListStatements(shape: ListShape): { rows: StatementSync; count: StatementSync } {
  const key = `${shape.sort}|q=${shape.q ? 1 : 0}|lang=${shape.lang ?? '-'}|genre=${shape.genre ? 1 : 0}`;
  let cached = listStmtCache.get(key);
  if (!cached) {
    const { rowsSql, countSql } = listSql(shape);
    cached = { rows: getDb().prepare(rowsSql), count: getDb().prepare(countSql) };
    listStmtCache.set(key, cached);
  }
  return cached;
}

/**
 * Каталог: поиск (q по названию/авторам, регистронезависимо), фильтры
 * (lang, genre — по genres JSON), сортировка popular|title, пагинация.
 * Ответ включает genres — уникальные жанры всей библиотеки (для фильтра UI).
 */
export function listBooks(opts: ListBooksOptions = {}): BooksListResponse {
  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(opts.limit ?? DEFAULT_PAGE_SIZE)));
  const sort: BookSort = opts.sort === 'title' ? 'title' : 'popular';
  const rawQ = opts.q?.trim().slice(0, 200) ?? '';
  const q = rawQ.length > 0 ? `%${escapeLike(rawQ.toLowerCase())}%` : null;
  const lang = opts.lang === 'ru' || opts.lang === 'en' ? opts.lang : null;
  const genre = opts.genre?.trim() || null;

  const shape: ListShape = { q: q !== null, lang, genre: genre !== null, sort };
  const { rows: rowsStmt, count: countStmt } = getListStatements(shape);

  const filterParams: (string | number)[] = [];
  if (q !== null) filterParams.push(q, q);
  if (lang !== null) filterParams.push(lang);
  if (genre !== null) filterParams.push(genre);

  const totalRow = countStmt.get(...filterParams) as { total: number | bigint } | undefined;
  const total = Number(totalRow?.total ?? 0);
  const rawRows = rowsStmt.all(...filterParams, limit, (page - 1) * limit) as unknown[];

  const items = rawRows.map((r) => {
    const row = r as BookRow & { has_embedding: number | bigint };
    return toListItem(row, Number(row.has_embedding) === 1);
  });

  return {
    items,
    total,
    page,
    pages: Math.ceil(total / limit),
    genres: genres(),
  };
}

/* ---------- книга и читалка ---------- */

/** BookDetail или null, если книги нет. */
export function getBook(id: number): BookDetail | null {
  const row = stmt('book:get', 'SELECT * FROM books WHERE id = ?').get(id) as BookRow | undefined;
  if (!row) return null;
  const hasEmbedding = row.embedding != null && row.embedding.byteLength > 0;
  return { ...toListItem(row, hasEmbedding), description: row.description ?? '' };
}

/** Лёгкая проверка существования книги (для 404 в роутах мутаций). */
export function bookExists(id: number): boolean {
  return stmt('book:exists', 'SELECT 1 AS ok FROM books WHERE id = ?').get(id) !== undefined;
}

export type ReaderPageResult =
  | { ok: true; data: ReaderPage }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'page_out_of_range'; totalPages: number };

function parseOffsets(raw: string | null | undefined): number[] {
  const arr = parseJsonArray<number>(raw);
  const offsets = arr.filter((n) => Number.isInteger(n) && n >= 0);
  return offsets.length > 0 ? offsets : [0];
}

/**
 * Страница читалки: текст вырезается по page_offsets
 * (смещения начал страниц в text_body, страница ≈1800 симв.).
 */
export function getReaderPage(bookId: number, page: number): ReaderPageResult {
  const row = stmt(
    'book:reader',
    'SELECT id, title, authors, page_count, page_offsets, char_count, text_body FROM books WHERE id = ?',
  ).get(bookId) as BookRow | undefined;
  if (!row) return { ok: false, reason: 'not_found' };

  const offsets = parseOffsets(row.page_offsets);
  const totalPages = Math.max(1, offsets.length);
  if (!Number.isInteger(page) || page < 1 || page > totalPages) {
    return { ok: false, reason: 'page_out_of_range', totalPages };
  }

  const body = row.text_body ?? '';
  const start = offsets[page - 1] ?? 0;
  const end = page < totalPages ? (offsets[page] ?? body.length) : body.length;
  const percent = body.length > 0 ? Math.min(100, Math.round((start / body.length) * 100)) : 0;

  return {
    ok: true,
    data: {
      bookId: row.id,
      page,
      totalPages,
      title: row.title,
      author: parseJsonArray<Author>(row.authors)
        .map((a) => a.name)
        .join(', '),
      text: body.slice(start, end),
      percent,
      nextPage: page < totalPages ? page + 1 : null,
      prevPage: page > 1 ? page - 1 : null,
    },
  };
}

/** Уникальные жанры всей библиотеки (для фильтра каталога), по алфавиту. */
export function genres(): string[] {
  const rows = stmt(
    'books:genres',
    `SELECT DISTINCT je.value AS genre FROM books, json_each(books.genres) je
     WHERE CAST(je.value AS TEXT) <> '' ORDER BY normlower(CAST(je.value AS TEXT)) ASC`,
  ).all() as Array<{ genre: string }>;
  return rows.map((r) => String(r.genre)).filter((g) => g.length > 0);
}

/* ---------- закладки ---------- */

export type BookmarkMutation =
  | { ok: true; changed: boolean }
  | { ok: false; reason: 'book_not_found' };

/** Поставить закладку (идемпотентно: повтор → changed:false). */
export function addBookmark(token: string, bookId: number): BookmarkMutation {
  const exists = stmt('book:exists', 'SELECT 1 AS ok FROM books WHERE id = ?').get(bookId);
  if (!exists) return { ok: false, reason: 'book_not_found' };
  const res = stmt(
    'bookmark:insert',
    'INSERT OR IGNORE INTO bookmarks (token, book_id, created_at) VALUES (?, ?, ?)',
  ).run(token, bookId, new Date().toISOString());
  return { ok: true, changed: Number(res.changes) > 0 };
}

/** Снять закладку. true — если реально удалили. */
export function removeBookmark(token: string, bookId: number): boolean {
  const res = stmt(
    'bookmark:delete',
    'DELETE FROM bookmarks WHERE token = ? AND book_id = ?',
  ).run(token, bookId);
  return Number(res.changes) > 0;
}

/** Закладки пользователя с метаданными книг и прогрессом чтения. */
export function listBookmarks(token: string): BookmarkItem[] {
  const rows = stmt(
    'bookmark:list',
    `SELECT b.id AS book_id, b.title, b.authors, b.language, b.cover_url, b.page_count,
            bm.created_at AS created_at, rp.page AS progress_page
     FROM bookmarks bm
     JOIN books b ON b.id = bm.book_id
     LEFT JOIN reading_progress rp ON rp.token = bm.token AND rp.book_id = bm.book_id
     WHERE bm.token = ?
     ORDER BY bm.created_at DESC, b.id ASC`,
  ).all(token) as Array<{
    book_id: number;
    title: string;
    authors: string;
    language: string;
    cover_url: string | null;
    page_count: number;
    created_at: string;
    progress_page: number | null;
  }>;

  return rows.map((r) => ({
    bookId: r.book_id,
    title: r.title,
    authors: parseJsonArray<Author>(r.authors),
    language: normLang(r.language),
    coverUrl: r.cover_url ?? null,
    createdAt: sqlTsToIso(r.created_at),
    progressPercent: progressPercent(r.progress_page, r.page_count),
    progressPage: r.progress_page ?? null,
    pageCount: r.page_count ?? 0,
  }));
}

/* ---------- прогресс чтения ---------- */

export type SetProgressResult =
  | { ok: true }
  | { ok: false; reason: 'book_not_found' }
  | { ok: false; reason: 'page_out_of_range'; totalPages: number };

/** Upsert позиции чтения (по токену + книге), page проверяется по page_count. */
export function setProgress(token: string, bookId: number, page: number): SetProgressResult {
  const book = stmt('book:pagecount', 'SELECT page_count FROM books WHERE id = ?').get(bookId) as
    | { page_count: number }
    | undefined;
  if (!book) return { ok: false, reason: 'book_not_found' };
  const totalPages = Math.max(1, book.page_count ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > totalPages) {
    return { ok: false, reason: 'page_out_of_range', totalPages };
  }
  stmt(
    'progress:upsert',
    `INSERT INTO reading_progress (token, book_id, page, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (token, book_id) DO UPDATE SET page = excluded.page, updated_at = excluded.updated_at`,
  ).run(token, bookId, page, new Date().toISOString());
  return { ok: true };
}

/** Прогресс чтения пользователя (обновлённые сверху). */
export function getProgress(token: string): ProgressItem[] {
  const rows = stmt(
    'progress:list',
    `SELECT rp.book_id, rp.page, rp.updated_at, b.page_count
     FROM reading_progress rp
     JOIN books b ON b.id = rp.book_id
     WHERE rp.token = ?
     ORDER BY rp.updated_at DESC, rp.book_id ASC`,
  ).all(token) as Array<{
    book_id: number;
    page: number;
    updated_at: string;
    page_count: number;
  }>;

  return rows.map((r) => ({
    bookId: r.book_id,
    page: r.page,
    totalPages: r.page_count ?? 0,
    percent: progressPercent(r.page, r.page_count) ?? 0,
    updatedAt: sqlTsToIso(r.updated_at),
  }));
}

/* ---------- эмбеддинги (для ИИ-модуля) ---------- */

export interface EmbeddingRecord {
  id: number;
  vector: Float32Array;
  model: string | null;
}

function blobToFloat32(blob: Uint8Array): Float32Array {
  // копируем, чтобы гарантировать выравнивание byteOffset к 4 байтам
  const aligned = new Uint8Array(blob.byteLength);
  aligned.set(blob);
  return new Float32Array(aligned.buffer);
}

/** Все книги с эмбеддингами (Float32Array из BLOB), для cosine-похожести. */
export function allEmbeddings(): EmbeddingRecord[] {
  const rows = stmt(
    'books:embeddings',
    'SELECT id, embedding, embedding_model FROM books WHERE embedding IS NOT NULL AND length(embedding) > 0',
  ).all() as Array<{
    id: number;
    embedding: Uint8Array;
    embedding_model: string | null;
  }>;

  const out: EmbeddingRecord[] = [];
  for (const r of rows) {
    if (r.embedding.byteLength === 0 || r.embedding.byteLength % 4 !== 0) continue;
    out.push({ id: r.id, vector: blobToFloat32(r.embedding), model: r.embedding_model ?? null });
  }
  return out;
}
