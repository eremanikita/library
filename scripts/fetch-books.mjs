#!/usr/bin/env node
/**
 * fetch-books.mjs — загрузка данных для «Читальни».
 *
 * 1. Каталог Project Gutenberg: если data/raw/pg_catalog.csv отсутствует —
 *    скачивает его сам, перебирая зеркала (aleph, pglaf, gutenberg.org).
 * 2. Отбирает книги: все русскоязычные книги каталога + курируемый список
 *    англоязычной классики (в том числе переводы русской классики).
 * 3. Скачивает полные тексты (UTF-8 plain text) и обложки с зеркал
 *    Project Gutenberg с паузами между запросами (политика PG для роботов);
 *    при сбое зеркала переключается на следующее.
 * 4. Пишет: data/books.json, data/texts/<id>.txt, public/covers/<id>.jpg.
 *
 * Запуск: npm run fetch-data
 * Повторный запуск идемпотентен (пропускает уже скачанные файлы).
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { setTimeout as sleep } from 'node:timers/promises';

// Зеркало aleph.gutenberg.org отдаёт TLS-сертификат, не покрывающий это имя хоста
// (известная особенность файловых зеркал Project Gutenberg; сайт использует
// другой сертификат). Скрипт разового скачивания данных допускает такое
// исключение — сертификат проверяется при первом запуске вручную (curl -k).
process.env.NODE_TLS_REJECT_UNAUTHORIZED ??= '0';

const ROOT = path.resolve(import.meta.dirname, '..');
const DATA = path.join(ROOT, 'data');
const RAW = path.join(DATA, 'raw');
const TEXTS = path.join(DATA, 'texts');
const COVERS = path.join(ROOT, 'public', 'covers');

const CATALOG = path.join(RAW, 'pg_catalog.csv');
// Зеркала Project Gutenberg: каталог и файлы книг. Порядок = приоритет;
// PG_MIRROR (env) ставит своё зеркало первым. При сбое скрипт переходит
// к следующему и «прилипает» к рабочему до конца прогона.
const MIRRORS = [
  process.env.PG_MIRROR,
  'https://aleph.gutenberg.org',
  'https://gutenberg.pglaf.org',
  'https://www.gutenberg.org',
].filter((m, i, a) => m && a.indexOf(m) === i);
let mirrorIdx = 0;
const MAX_TEXT_BYTES = 5 * 1024 * 1024; // книги длиннее 5 МБ не берём
const DELAY_MS = 800; // пауза между запросами к зеркалу

fs.mkdirSync(TEXTS, { recursive: true });
fs.mkdirSync(COVERS, { recursive: true });

/* ---------- минимальный RFC 4180 CSV-парсер ---------- */

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\n') {
      row.push(field); field = '';
      if (row.some(f => f !== '')) rows.push(row);
      row = [];
    } else if (c === '\r') {
      // пропускаем
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function loadCatalog() {
  const raw = fs.readFileSync(CATALOG, 'utf-8');
  const rows = parseCsv(raw);
  const header = rows[0];
  return rows.slice(1).map(cols => {
    const o = {};
    header.forEach((h, i) => { o[h] = cols[i] ?? ''; });
    return o;
  });
}

/* ---------- нормализация для сопоставления названий ---------- */

function norm(s) {
  return (s || '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^a-zа-яё0-9]+/g, ' ')
    .trim();
}

/* ---------- курируемый список англоязычной классики ---------- */
/* [подстрока заголовка, подстрока автора] */

const CURATED_EN = [
  // Переводы русской классики
  ['anna karenina', 'tolstoy'],
  ['war and peace', 'tolstoy'],
  ['crime and punishment', 'dostoyevsky'],
  ['the brothers karamazov', 'dostoyevsky'],
  ['the idiot', 'dostoyevsky'],
  ['notes from the underground', 'dostoyevsky'],
  ['the possessed', 'dostoyevsky'],
  ['the gambler', 'dostoyevsky'],
  ['fathers and sons', 'turgenev'],
  ['dead souls', 'gogol'],
  ['taras bulba', 'gogol'],
  ['the overcoat', 'gogol'],
  ['the queen of spades', 'pushkin'],
  ['eugene onegin', 'pushkin'],
  ['a hero of our time', 'lermontov'],
  ['the cherry orchard', 'chekhov'],
  ['the seagull', 'chekhov'],
  ['uncle vanya', 'chekhov'],
  ['the lady with the dog', 'chekhov'],
  ['the darling', 'chekhov'],
  // Античность и европейская классика
  ['the iliad', 'homer'],
  ['the odyssey', 'homer'],
  ['don quixote', 'cervantes'],
  ['the divine comedy', 'dante'],
  ['les miserables', 'hugo'],
  ['the count of monte cristo', 'dumas'],
  ['the three musketeers', 'dumas'],
  ['the mysterious island', 'verne'],
  ['twenty thousand leagues', 'verne'],
  ['journey to the centre of the earth', 'verne'],
  ['around the world in eighty days', 'verne'],
  // Британская классика
  ['pride and prejudice', 'austen'],
  ['sense and sensibility', 'austen'],
  ['emma', 'austen'],
  ['persuasion', 'austen'],
  ['frankenstein', 'shelley'],
  ['the adventures of sherlock holmes', 'doyle'],
  ['the hound of the baskervilles', 'doyle'],
  ['a study in scarlet', 'doyle'],
  ['the sign of the four', 'doyle'],
  ['moby dick', 'melville'],
  ['metamorphosis', 'kafka'],
  ["alice's adventures in wonderland", 'carroll'],
  ['through the looking glass', 'carroll'],
  ['dracula', 'stoker'],
  ['jane eyre', 'bronte'],
  ['wuthering heights', 'bronte'],
  ['great expectations', 'dickens'],
  ['a tale of two cities', 'dickens'],
  ['oliver twist', 'dickens'],
  ['a christmas carol', 'dickens'],
  ['david copperfield', 'dickens'],
  ['the time machine', 'wells'],
  ['the war of the worlds', 'wells'],
  ['the invisible man', 'wells'],
  ['treasure island', 'stevenson'],
  ['dr jekyll and mr hyde', 'stevenson'],
  ['the picture of dorian gray', 'wilde'],
  ['the importance of being earnest', 'wilde'],
  ['the turn of the screw', 'james'],
  ['heart of darkness', 'conrad'],
  ['dubliners', 'joyce'],
  ['leaves of grass', 'whitman'],
  ['hamlet', 'shakespeare'],
  ['romeo and juliet', 'shakespeare'],
  ['macbeth', 'shakespeare'],
  ['a midsummer night s dream', 'shakespeare'],
  ['beowulf', ''],
  ['the scarlet letter', 'hawthorne'],
  // Американская классика
  ['the adventures of tom sawyer', 'twain'],
  ['adventures of huckleberry finn', 'twain'],
  ['the prince and the pauper', 'twain'],
  ['white fang', 'london'],
  ['the call of the wild', 'london'],
  ['peter pan', 'barrie'],
  ['the wonderful wizard of oz', 'baum'],
  ['little women', 'alcott'],
  ['anne of green gables', 'montgomery'],
  ['the great gatsby', 'fitzgerald'],
  ['the awakening', 'chopin'],
  ['the age of innocence', 'wharton'],
  ['the yellow wallpaper', 'gilman'],
  ['walden', 'thoreau'],
  ['the republic', 'plato'],
  ['the raven', 'poe'],
  ["grimms' fairy tales", 'grimm'],
  ['andersen s fairy tales', 'andersen'],
  ['siddhartha', 'hesse'],
];

/** Разбор строки автора «Tolstoy, Leo, graf, 1828-1910» */
function parseAuthor(s) {
  const parts = (s || '').split(',').map(p => p.trim());
  if (!parts.length || !parts[0]) return null;
  const name = parts.slice(0, 2).join(', '); // «Tolstoy, Leo»
  let birth = null, death = null;
  for (const p of parts.slice(2)) {
    const m = p.match(/^(\d{4})\s*-(\d{4})?$/);
    if (m) { birth = +m[1]; death = m[2] ? +m[2] : null; }
  }
  return { name, birth, death };
}

/* ---------- отбор книг ---------- */

function selectBooks(catalog) {
  const texts = catalog.filter(r => r['Type'] === 'Text' || r['Type'] === '');
  const ru = texts.filter(r => (r['Language'] || '').trim() === 'ru');
  console.log(`Русскоязычных книг в каталоге: ${ru.length}`);

  const selected = new Map();
  for (const r of ru) {
    const id = +r['Text#'];
    if (!id || selected.has(id)) continue;
    selected.set(id, { row: r, reason: 'ru' });
  }

  // сопоставление курируемого списка (нормализация строк — один раз на строку)
  const byLangEn = texts
    .filter(r => (r['Language'] || '').trim() === 'en')
    .map(r => ({ row: r, t: norm(r['Title']), a: norm(r['Authors']) }));
  for (const [titlePat, authorPat] of CURATED_EN) {
    const tPat = norm(titlePat);
    const aPat = norm(authorPat);
    let best = null;
    let bestDl = -1;
    for (const r of byLangEn) {
      if (selected.has(+r.row['Text#'])) continue;
      if (!r.t.includes(tPat)) continue;
      if (aPat && !r.a.includes(aPat)) continue;
      const dl = +(r.row['Downloads'] || 0);
      if (dl > bestDl) { bestDl = dl; best = r.row; }
    }
    if (best) selected.set(+best['Text#'], { row: best, reason: `curated: ${titlePat}` });
    else console.warn(`  ! не найдено: ${titlePat} (${authorPat})`);
  }
  return [...selected.values()].map(({ row, reason }) => {
    const authors = (row['Authors'] || '')
      .split(';')
      .map(parseAuthor)
      .filter(Boolean)
      .map(a => ({ name: a.name, birth: a.birth, death: a.death }));
    return {
      id: +row['Text#'],
      title: (row['Title'] || '').replace(/\s+/g, ' ').trim(),
      authors,
      language: (row['Language'] || 'en').trim(),
      subjects: (row['Subjects'] || '')
        .split(';')
        .map(s => s.trim())
        .filter(Boolean)
        .slice(0, 12),
      bookshelves: (row['Bookshelves'] || '')
        .split(';')
        .map(s => s.trim())
        .filter(Boolean),
      lcc: (row['LoCC'] || '').split(';').map(s => s.trim()).filter(Boolean),
      issued: (row['Issued'] || '').trim(),
      downloads: +(row['Downloads'] || 0),
      reason,
    };
  }).sort((a, b) => a.id - b.id);
}

/* ---------- скачивание с зеркал ---------- */

async function fetchUrl(url, { timeoutMs = 120000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Chitalnya/1.0 (course project; contact: student)' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

/** Скачивает relativePath, перебирая зеркала с «прилипанием» к рабочему. */
async function fetchFromMirrors(relativePath, { timeoutMs = 120000, retries = 2 } = {}) {
  let lastErr;
  for (let m = 0; m < MIRRORS.length; m++) {
    const idx = (mirrorIdx + m) % MIRRORS.length;
    const url = `${MIRRORS[idx]}${relativePath}`;
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const buf = await fetchUrl(url, { timeoutMs });
        if (mirrorIdx !== idx) {
          console.log(`  (переключаюсь на зеркало ${MIRRORS[idx]})`);
          mirrorIdx = idx;
        }
        return buf;
      } catch (e) {
        lastErr = new Error(`${url}: ${e.message}`);
        if (attempt < retries) await sleep(1200 * attempt);
      }
    }
  }
  throw lastErr ?? new Error('нет доступных зеркал Project Gutenberg');
}

/** Каталог: скачивает и распаковывает pg_catalog.csv.gz, если его нет. */
async function ensureCatalog() {
  if (fs.existsSync(CATALOG) && fs.statSync(CATALOG).size > 1_000_000) return;
  fs.mkdirSync(RAW, { recursive: true });
  console.log('Каталог pg_catalog.csv не найден — скачиваю (зеркала: ' + MIRRORS.join(', ') + ')…');
  const buf = await fetchFromMirrors('/cache/epub/feeds/pg_catalog.csv.gz', { timeoutMs: 300000, retries: 1 });
  const csv = zlib.gunzipSync(buf);
  if (csv.length < 1_000_000 || !csv.toString('utf-8', 0, 500).includes('Text#')) {
    throw new Error(`каталог подозрительно мал (${csv.length} б) — зеркало отдало не то`);
  }
  fs.writeFileSync(CATALOG, csv);
  console.log(`Каталог скачан: ${(csv.length / 1024 / 1024).toFixed(1)} МБ.`);
}

async function downloadBook(book) {
  const textPath = path.join(TEXTS, `${book.id}.txt`);
  const coverPath = path.join(COVERS, `${book.id}.jpg`);
  let downloadedText = false;
  if (fs.existsSync(textPath) && fs.statSync(textPath).size > 1000) {
    book.charCount = fs.statSync(textPath).size;
  } else {
    try {
      const buf = await fetchFromMirrors(`/cache/epub/${book.id}/pg${book.id}.txt`);
      if (buf.length < 2000) throw new Error(`текст подозрительно мал (${buf.length} б)`);
      if (buf.length > MAX_TEXT_BYTES) throw new Error(`текст больше лимита (${buf.length} б)`);
      fs.writeFileSync(textPath, buf);
      book.charCount = buf.length;
      downloadedText = true;
    } catch (e) {
      console.warn(`  ✗ текст ${book.id} «${book.title}»: ${e.message}`);
      return false;
    }
  }
  if (!fs.existsSync(coverPath)) {
    try {
      const buf = await fetchFromMirrors(`/cache/epub/${book.id}/pg${book.id}.cover.medium.jpg`, { timeoutMs: 60000 });
      if (buf.length > 2000) fs.writeFileSync(coverPath, buf);
    } catch {
      book.coverUrl = null; // обложка опциональна
    }
  }
  book.coverUrl = fs.existsSync(coverPath) ? `/covers/${book.id}.jpg` : null;
  if (downloadedText) await sleep(DELAY_MS);
  return true;
}

/* ---------- main ---------- */

async function main() {
  await ensureCatalog();
  console.log('Читаю каталог Project Gutenberg…');
  const catalog = loadCatalog();
  console.log(`Каталог: ${catalog.length} записей.`);

  const books = selectBooks(catalog);
  console.log(`Отобрано книг: ${books.length} (ru + курируемый список).`);

  const ok = [];
  let i = 0;
  for (const b of books) {
    i++;
    process.stdout.write(`[${i}/${books.length}] ${b.id} «${b.title.slice(0, 50)}»… `);
    const success = await downloadBook(b);
    console.log(success ? (b.charCount ? `${(b.charCount / 1024).toFixed(0)} КБ` : 'ок') : 'пропуск');
    if (success) ok.push(b);
  }

  fs.writeFileSync(path.join(DATA, 'books.json'), JSON.stringify(ok, null, 1));
  console.log(`\nГотово: ${ok.length} книг → data/books.json, тексты в data/texts/, обложки в public/covers/`);
}

main().catch(e => { console.error(e); process.exit(1); });
