#!/usr/bin/env node
/**
 * reindex.mjs — вычисление эмбеддингов всех книг через ai-service.
 *
 * Читает data/library.db, для каждой книги собирает текст:
 *   «<title> — <авторы>. <жанры>. <первые 5 рубрик>. <первые 800 симв. аннотации>»
 * и отправляет батчами по 16 в POST /embed (kind=passage).
 * Вектор (Float32Array, dim 384) сохраняется в books.embedding (BLOB),
 * плюс books.embedding_model и books.embedding_at.
 *
 * Идемпотентен: книги, у которых уже есть эмбеддинг той же модели, пропускаются.
 * Флаг --force пересчитывает все заново.
 *
 * Запуск: npm run reindex [-- --force]
 * Env: EMBED_URL (по умолч. http://127.0.0.1:8001), LIBRARY_DB.
 */

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(import.meta.dirname, '..');
const DB_PATH = process.env.LIBRARY_DB || path.join(ROOT, 'data', 'library.db');
const EMBED_URL = (process.env.EMBED_URL || 'http://127.0.0.1:8001').replace(/\/+$/, '');
const FORCE = process.argv.includes('--force');
const BATCH = 16;                    // <= MAX_TEXTS (32) сервиса
const DESCRIPTION_CHARS = 800;

function fail(msg) {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
}

/** Проверка доступности сервиса эмбеддингов до начала работы. */
async function checkHealth() {
  let res;
  try {
    res = await fetch(`${EMBED_URL}/health`, { signal: AbortSignal.timeout(5000) });
  } catch (e) {
    fail(`Сервис эмбеддингов недоступен (${EMBED_URL}): ${e.cause?.code || e.message}.
     Запустите его (см. ai-service/README.md):
       cd ai-service && HF_HOME=/tmp/hf .venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 8001`);
  }
  if (!res.ok) fail(`GET /health → HTTP ${res.status}`);
  const h = await res.json();
  if (h.status !== 'ok') {
    fail(`Модель не загружена (health: ${JSON.stringify(h)}). Подождите загрузки или проверьте HF_HOME/сеть.`);
  }
  return h;
}

/** POST /embed с понятными сообщениями об ошибках. */
async function embed(texts) {
  let res;
  try {
    res = await fetch(`${EMBED_URL}/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ texts, kind: 'passage' }),
      signal: AbortSignal.timeout(120000),
    });
  } catch (e) {
    throw new Error(`сервис эмбеддингов не отвечает: ${e.cause?.code || e.message}`);
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`POST /embed → HTTP ${res.status}: ${body.slice(0, 300)}`);
  }
  const data = await res.json();
  if (!Array.isArray(data.vectors) || data.vectors.length !== texts.length) {
    throw new Error(`сервис вернул ${data.vectors?.length} векторов вместо ${texts.length}`);
  }
  return data;
}

/** Текст книги для эмбеддинга. */
function buildText(book) {
  const authors = JSON.parse(book.authors || '[]').map(a => a.name).filter(Boolean);
  const genres = JSON.parse(book.genres || '[]');
  const subjects = JSON.parse(book.subjects || '[]').slice(0, 5);
  const desc = (book.description || '').slice(0, DESCRIPTION_CHARS);
  return [
    `${book.title} — ${authors.join(', ')}.`,
    genres.length ? `${genres.join(', ')}.` : '',
    subjects.length ? `${subjects.join(', ')}.` : '',
    desc,
  ].filter(Boolean).join(' ');
}

/* ---------- main ---------- */

if (!fs.existsSync(DB_PATH)) {
  fail(`Нет базы ${DB_PATH}. Сначала npm run fetch-data && npm run seed.`);
}

const health = await checkHealth();
const MODEL = health.model;
console.log(`Сервис: ${EMBED_URL}, модель: ${MODEL}, dim: ${health.dim}`);
console.log(`База: ${DB_PATH}${FORCE ? ' (режим --force: пересчёт всех)' : ''}`);

const db = new DatabaseSync(DB_PATH);
const total = db.prepare('SELECT COUNT(*) AS c FROM books').get().c;
if (!total) fail('В таблице books нет ни одной книги.');

const pending = FORCE
  ? db.prepare('SELECT id, title, authors, genres, subjects, description FROM books ORDER BY id').all()
  : db.prepare(`SELECT id, title, authors, genres, subjects, description FROM books
                WHERE embedding IS NULL OR embedding_model IS NULL OR embedding_model != ?
                ORDER BY id`).all(MODEL);
const done = total - pending.length;
console.log(`Книг всего: ${total}, уже с эмбеддингом (${MODEL}): ${done}, к расчёту: ${pending.length}`);

if (!pending.length) {
  console.log('Нечего делать — все книги уже проиндексированы. Используйте --force для пересчёта.');
  db.close();
  process.exit(0);
}

const update = db.prepare(`UPDATE books SET embedding = ?, embedding_model = ?, embedding_at = ? WHERE id = ?`);
const t0 = performance.now();
let n = 0;
let failures = 0;

for (let i = 0; i < pending.length; i += BATCH) {
  const slice = pending.slice(i, i + BATCH);
  const texts = slice.map(buildText);
  try {
    const data = await embed(texts);
    const at = new Date().toISOString();
    db.exec('BEGIN');
    try {
      slice.forEach((b, j) => {
        const vec = new Float32Array(data.vectors[j]);
        if (vec.length !== data.dim) throw new Error(`dim mismatch у книги ${b.id}: ${vec.length}`);
        const blob = Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
        update.run(blob, data.model, at, b.id);
      });
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    n += slice.length;
    const speed = n / ((performance.now() - t0) / 1000);
    process.stdout.write(`\r  [${i + slice.length}/${pending.length}] ${speed.toFixed(1)} книг/с `);
  } catch (e) {
    failures++;
    console.error(`\n  ✗ батч книг ${slice[0].id}–${slice[slice.length - 1].id}: ${e.message}`);
    if (failures >= 3) {
      console.error('Слишком много ошибок — останавливаюсь (успешно записанные батчи сохранены).');
      break;
    }
  }
}
console.log('');

const secs = (performance.now() - t0) / 1000;
const noEmbed = db.prepare('SELECT COUNT(*) AS c FROM books WHERE embedding IS NULL').get().c;
const stats = db.prepare(`SELECT embedding_model, COUNT(*) AS c FROM books
                          WHERE embedding IS NOT NULL GROUP BY embedding_model`).all();

console.log('──────────────────────────────────────────────');
console.log(`Готово за ${secs.toFixed(1)} с.`);
console.log(`Рассчитано: ${n}, ошибок батчей: ${failures}.`);
if (n) {
  const msPerBook = (secs / n) * 1000;
  console.log(`Средняя скорость: ${(n / secs).toFixed(2)} книг/с (${msPerBook < 5 ? '<5' : msPerBook.toFixed(0)} мс/книга).`);
}
for (const s of stats) console.log(`  embedding_model=${s.embedding_model}: ${s.c} книг`);
if (noEmbed) {
  console.log(`⚠ Без эмбеддинга осталось книг: ${noEmbed} — проверьте сервис и перезапустите reindex.`);
  db.close();
  process.exit(1);
}
db.close();
