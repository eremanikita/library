/**
 * Схема SQLite «Читальни» — единый DDL для приложения и тестов.
 *
 * Таблицы совпадают с scripts/seed.mjs (зона lead): менять только синхронно.
 * Тесты (tests/db.test.ts) создают временную БД на этом же DDL,
 * поэтому схема вынесена сюда, а не дублируется.
 */
import type { DatabaseSync } from 'node:sqlite';

export const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS books (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    authors TEXT NOT NULL,
    language TEXT NOT NULL,
    genres TEXT NOT NULL DEFAULT '[]',
    subjects TEXT NOT NULL DEFAULT '[]',
    description TEXT NOT NULL DEFAULT '',
    issued TEXT,
    downloads INTEGER NOT NULL DEFAULT 0,
    cover_url TEXT,
    char_count INTEGER NOT NULL DEFAULT 0,
    page_count INTEGER NOT NULL DEFAULT 0,
    page_offsets TEXT NOT NULL DEFAULT '[]',
    text_body TEXT NOT NULL,
    embedding BLOB,
    embedding_model TEXT,
    embedding_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_books_language ON books(language);
  CREATE TABLE IF NOT EXISTS bookmarks (
    token TEXT NOT NULL,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (token, book_id)
  );
  CREATE TABLE IF NOT EXISTS reading_progress (
    token TEXT NOT NULL,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    page INTEGER NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (token, book_id)
  );
`;

/** Применяет схему к соединению (идемпотентно — IF NOT EXISTS). */
export function ensureSchema(db: DatabaseSync): void {
  db.exec(SCHEMA_SQL);
}
