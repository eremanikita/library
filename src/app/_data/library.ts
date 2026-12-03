/**
 * Серверный читатель SQLite для статически генерируемых страниц
 * (`generateStaticParams`, статистика /about). Только для серверных
 * компонентов — импортирует node:sqlite.
 *
 * Путь к БД: env `LIBRARY_DB`, по умолчанию `data/library.db`
 * (см. docs/CONTRACTS.md). Если БД ещё не создана — функции тихо
 * возвращают пустые значения, чтобы сборка не падала.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { DatabaseSync } from 'node:sqlite';

import type { Author, BookDetail, BookListItem } from '@/types';

export interface BookStats {
  total: number;
  ru: number;
  en: number;
  genres: number;
  pages: number;
  withEmbedding: number;
}

function dbPath(): string {
  const fromEnv = process.env.LIBRARY_DB;
  if (fromEnv && fromEnv.trim()) return fromEnv;
  return join(process.cwd(), 'data', 'library.db');
}

let cached: DatabaseSync | null | undefined;

function openLibrary(): DatabaseSync | null {
  if (cached !== undefined) return cached;
  try {
    const path = dbPath();
    if (!existsSync(path)) {
      cached = null;
      return cached;
    }
    cached = new DatabaseSync(path, { readOnly: true });
  } catch {
    cached = null;
  }
  return cached;
}

function parseJsonArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return [];
  }
}

function parseAuthors(raw: unknown): Author[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is Author =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as Author).name === 'string',
      )
      .map((item) => ({
        name: item.name,
        birth: typeof item.birth === 'number' ? item.birth : null,
        death: typeof item.death === 'number' ? item.death : null,
      }));
  } catch {
    return [];
  }
}

/** Год из поля issued (может быть «1997» или «1997-06-01»). */
function parseYear(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.trunc(raw);
  if (typeof raw !== 'string') return null;
  const match = raw.match(/\d{4}/);
  return match ? Number.parseInt(match[0], 10) : null;
}

interface BookRow {
  id: number;
  title: string;
  authors: unknown;
  language: string;
  genres: unknown;
  subjects: unknown;
  description: unknown;
  issued: unknown;
  downloads: unknown;
  cover_url: unknown;
  char_count: unknown;
  page_count: unknown;
  embedding: unknown;
}

function toBookListItem(row: BookRow): BookListItem {
  return {
    id: row.id,
    title: row.title,
    authors: parseAuthors(row.authors),
    language: row.language === 'en' ? 'en' : 'ru',
    genres: parseJsonArray(row.genres),
    subjects: parseJsonArray(row.subjects),
    year: parseYear(row.issued),
    downloads: typeof row.downloads === 'number' ? row.downloads : 0,
    coverUrl: typeof row.cover_url === 'string' && row.cover_url ? row.cover_url : null,
    charCount: typeof row.char_count === 'number' ? row.char_count : 0,
    pageCount: typeof row.page_count === 'number' ? row.page_count : 0,
    hasEmbedding: row.embedding != null,
  };
}

/** Все id книг (для generateStaticParams). Пусто, если БД нет. */
export function listBookIds(): number[] {
  const db = openLibrary();
  if (!db) return [];
  try {
    const rows = db.prepare('SELECT id FROM books ORDER BY id').all() as Array<{
      id: number;
    }>;
    return rows.map((row) => row.id);
  } catch {
    return [];
  }
}

/** BookDetail по id; null — книги нет или БД недоступна. */
export function getBookDetail(id: number): BookDetail | null {
  if (!Number.isInteger(id) || id <= 0) return null;
  const db = openLibrary();
  if (!db) return null;
  try {
    const row = db.prepare('SELECT * FROM books WHERE id = ?').get(id) as
      | BookRow
      | undefined;
    if (!row) return null;
    return {
      ...toBookListItem(row),
      description:
        typeof row.description === 'string' && row.description.trim()
          ? row.description
          : '',
    };
  } catch {
    return null;
  }
}

/** Агрегаты для страницы «О проекте». */
export function getBookStats(): BookStats {
  const db = openLibrary();
  const empty: BookStats = {
    total: 0,
    ru: 0,
    en: 0,
    genres: 0,
    pages: 0,
    withEmbedding: 0,
  };
  if (!db) return empty;
  try {
    const rows = db
      .prepare(
        'SELECT language, genres, page_count, embedding FROM books',
      )
      .all() as Array<{
      language: string;
      genres: unknown;
      page_count: unknown;
      embedding: unknown;
    }>;
    const genreSet = new Set<string>();
    const stats: BookStats = { ...empty };
    for (const row of rows) {
      stats.total += 1;
      if (row.language === 'en') stats.en += 1;
      else stats.ru += 1;
      if (typeof row.page_count === 'number') stats.pages += row.page_count;
      if (row.embedding != null) stats.withEmbedding += 1;
      for (const genre of parseJsonArray(row.genres)) genreSet.add(genre);
    }
    stats.genres = genreSet.size;
    return stats;
  } catch {
    return empty;
  }
}
