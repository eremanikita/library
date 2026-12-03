#!/usr/bin/env node
/**
 * seed.mjs — наполнение SQLite (data/library.db) из data/books.json + data/texts/.
 *
 * - таблица books: метаданные + полный текст + границы страниц читалки;
 * - страница читалки ≈ 1800 символов, выравнивание по границам абзацев;
 * - заголовок/лицензия Project Gutenberg отрезаются по маркерам
 *   *** START/END OF THE PROJECT GUTENBERG EBOOK ***;
 * - description (аннотация) собирается из жанров/рубрик + первых строк текста.
 *
 * Запуск: npm run seed  (после npm run fetch-data)
 * Идемпотентен: пересоздаёт таблицу books, bookmark'и не трогает.
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = path.join(ROOT, 'data');
const DB_PATH = process.env.LIBRARY_DB || path.join(DATA, 'library.db');
const BOOKS_JSON = path.join(DATA, 'books.json');
const TEXTS = path.join(DATA, 'texts');

const PAGE_CHARS = 1800;      // целевой размер страницы читалки
const DESCRIPTION_EXCERPT = 400;

/* ---------- очистка текста PG ---------- */

function stripPgMarkup(raw) {
  let text = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const startRe = /\* ?\* ?\* ? ?START OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^*]*\* ?\* ?\*? ?\n?/i;
  const endRe = /\* ?\* ?\* ? ?END OF (?:THE|THIS) PROJECT GUTENBERG EBOOK[^*]*\* ?\* ?\*? ?\n?/i;
  const m = text.match(startRe);
  if (m) text = text.slice(m.index + m[0].length);
  const e = text.match(endRe);
  if (e) text = text.slice(0, e.index);
  // частые альтернативные маркеры старых файлов
  text = text.replace(/^\s*( ebcdic| ascii)?\s*start of (the|this) project gutenberg ebook.*?\n/i, '');
  return text.trim();
}

/** Схлопывание пустых строк >2, пробелов в конце строк; абзацы через \n\n */
function normalizeParagraphs(text) {
  return text
    .split('\n')
    .map(l => l.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Разбивка на страницы ~PAGE_CHARS символов по границам абзацев. */
function paginate(text) {
  const paragraphs = text.split('\n\n');
  const pages = [];
  let cur = [];
  let curLen = 0;
  for (const p of paragraphs) {
    if (curLen > 0 && curLen + p.length + 2 > PAGE_CHARS) {
      pages.push(cur.join('\n\n'));
      cur = []; curLen = 0;
    }
    cur.push(p);
    curLen += p.length + 2;
  }
  if (cur.length) pages.push(cur.join('\n\n'));
  return pages.filter(p => p.trim().length > 0);
}

/** Первые содержательные абзацы для аннотации. */
function firstProse(text, maxChars) {
  const paragraphs = text.split('\n\n');
  const out = [];
  let len = 0;
  for (const p of paragraphs) {
    const t = p.trim();
    // пропускаем оглавления, маркеры и служебные строки
    if (t.length < 60) continue;
    if (/^(contents|table of contents|chapter|part|book|act|scene|\[|illustration|transcriber)/i.test(t)) continue;
    if (/^[^\p{L}]{0,5}$/u.test(t)) continue;
    out.push(t);
    len += t.length;
    if (len >= maxChars) break;
  }
  return out.join(' ').slice(0, maxChars);
}

/* ---------- жанры из полок и рубрик ---------- */

function deriveGenres(book) {
  const raw = [...(book.bookshelves || []), ...(book.subjects || [])];
  const seen = new Set();
  const genres = [];
  for (const g of raw) {
    let name = g
      .replace(/^Category:\s*/i, '')
      .replace(/^(Gutenberg|PG)?\s*/i, '')
      .split('--')[0]
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!name || name.length < 3 || name.length > 40) continue;
    name = name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    genres.push(name);
    if (genres.length >= 6) break;
  }
  return genres;
}

function buildDescription(book, prose) {
  const parts = [];
  if (book.genres?.length) parts.push(`Жанры: ${book.genres.join(', ')}.`);
  const authorStr = book.authors?.map(a => a.name).join(', ');
  if (authorStr) parts.push(`Автор: ${authorStr}.`);
  if (prose) parts.push(prose + (prose.endsWith('.') || prose.endsWith('!') || prose.endsWith('?') ? '' : '…'));
  return parts.join(' ');
}

/* ---------- main ---------- */

const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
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
`);

const books = JSON.parse(fs.readFileSync(BOOKS_JSON, 'utf-8'));
console.log(`Сид ${books.length} книг из ${BOOKS_JSON}`);

db.exec('DELETE FROM books');
const insert = db.prepare(`
  INSERT INTO books (id, title, authors, language, genres, subjects, description,
                     issued, downloads, cover_url, char_count, page_count, page_offsets, text_body)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

let n = 0;
for (const b of books) {
  const textPath = path.join(TEXTS, `${b.id}.txt`);
  if (!fs.existsSync(textPath)) {
    console.warn(`  ✗ нет текста: ${b.id}`);
    continue;
  }
  const raw = fs.readFileSync(textPath, 'utf-8');
  const body = normalizeParagraphs(stripPgMarkup(raw));
  if (body.length < 3000) {
    console.warn(`  ✗ пустой/короткий текст: ${b.id} «${b.title}» (${body.length})`);
    continue;
  }
  const pages = paginate(body);
  if (pages.length < 1) continue;
  // границы страниц в символах от начала body
  const offsets = [0];
  let off = 0;
  for (let i = 0; i < pages.length - 1; i++) {
    off += pages[i].length + 2; // \n\n
    offsets.push(off);
  }
  const prose = firstProse(body, DESCRIPTION_EXCERPT);
  const withGenres = { ...b, genres: deriveGenres(b) };
  insert.run(
    b.id, b.title, JSON.stringify(b.authors), b.language,
    JSON.stringify(withGenres.genres), JSON.stringify(b.subjects),
    buildDescription(withGenres, prose),
    b.issued || null, b.downloads || 0, b.coverUrl || null,
    body.length, pages.length, JSON.stringify(offsets), body
  );
  n++;
}
console.log(`Загружено книг: ${n}`);

// статистика
const stats = db.prepare(`SELECT language, COUNT(*) c, AVG(page_count) p FROM books GROUP BY language`).all();
for (const s of stats) console.log(`  ${s.language}: ${s.c} книг, в среднем ${Math.round(s.p)} страниц`);
const total = db.prepare('SELECT COUNT(*) c FROM books').get();
console.log(`Всего: ${total.c}`);
db.close();
