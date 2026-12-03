/**
 * db.test.ts — слой БД «Читальни» на временной SQLite.
 *
 * Схема — из src/lib/server/schema.ts (тот же DDL, что и боевой scripts/seed.mjs
 * lead'а). process.env.LIBRARY_DB выставляется ДО динамического импорта
 * db-модуля: статический import поднял бы синглтон раньше присвоения env.
 * Конфиг vitest не используется (решение команды), импорты — относительные.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const tmpDir = mkdtempSync(join(tmpdir(), 'chitalnya-db-'));
process.env.LIBRARY_DB = join(tmpDir, 'library.db');

const db = await import('../src/lib/server/db');

/* ---------- фикстуры ---------- */

interface FixtureBook {
  id: number;
  title: string;
  authors: Array<{ name: string; birth?: number; death?: number }>;
  language: string;
  genres: string[];
  subjects?: string[];
  description?: string;
  issued?: string;
  downloads: number;
  coverUrl?: string | null;
  pages: string[];
  embedding?: number[] | null;
  embeddingModel?: string | null;
}

function insertBook(f: FixtureBook): void {
  const text = f.pages.join('');
  const offsets: number[] = [];
  let pos = 0;
  for (const p of f.pages) {
    offsets.push(pos);
    pos += p.length;
  }
  const embedding =
    f.embedding != null ? new Uint8Array(Float32Array.from(f.embedding).buffer) : null;
  db.getDb()
    .prepare(
      `INSERT INTO books (id, title, authors, language, genres, subjects, description, issued,
                          downloads, cover_url, char_count, page_count, page_offsets, text_body,
                          embedding, embedding_model)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(
      f.id,
      f.title,
      JSON.stringify(f.authors),
      f.language,
      JSON.stringify(f.genres),
      JSON.stringify(f.subjects ?? []),
      f.description ?? 'Аннотация тестовой книги',
      f.issued ?? '1996-01-01',
      f.downloads,
      f.coverUrl ?? null,
      text.length,
      f.pages.length,
      JSON.stringify(offsets),
      text,
      embedding,
      f.embeddingModel ?? null,
    );
}

beforeAll(() => {
  // 101 «Война и мир» ru, популярнее 102; 3 страницы: 20/10/10 символов
  insertBook({
    id: 101,
    title: 'Война и мир',
    authors: [{ name: 'Толстой, Лев Николаевич', birth: 1828, death: 1910 }],
    language: 'ru',
    genres: ['Русская классика'],
    issued: '1869-01-01',
    downloads: 5000,
    coverUrl: '/covers/101.jpg',
    pages: ['A'.repeat(20), 'B'.repeat(10), 'C'.repeat(10)],
  });
  // 102 «Анна Каренина» ru, с эмбеддингом, cover_url NULL
  insertBook({
    id: 102,
    title: 'Анна Каренина',
    authors: [{ name: 'Толстой, Лев Николаевич', birth: 1828, death: 1910 }],
    language: 'ru',
    genres: ['Русская классика', 'Исторический роман'],
    issued: '1877-04-01',
    downloads: 4000,
    coverUrl: null,
    pages: ['D'.repeat(30), 'E'.repeat(30)],
    embedding: [0.5, 0.25, 0.125, 0.0625],
    embeddingModel: 'stub-hash-v1',
  });
  // 103 «Moby-Dick» en, самая популярная
  insertBook({
    id: 103,
    title: 'Moby-Dick; or, The Whale',
    authors: [{ name: 'Melville, Herman', birth: 1819, death: 1891 }],
    language: 'en',
    genres: ['Adventure', 'Sea stories'],
    issued: '2001-07-01',
    downloads: 9000,
    coverUrl: '/covers/103.jpg',
    pages: ['F'.repeat(15), 'G'.repeat(15), 'H'.repeat(15)],
  });
  // 104 «Alice» en, наименее популярная
  insertBook({
    id: 104,
    title: 'Alice in Wonderland',
    authors: [{ name: 'Carroll, Lewis' }],
    language: 'en',
    genres: ['Adventure'],
    issued: '2008-06-25',
    downloads: 1000,
    coverUrl: '/covers/104.jpg',
    pages: ['I'.repeat(12), 'J'.repeat(12)],
  });
});

afterAll(() => {
  db.closeDb();
  rmSync(tmpDir, { recursive: true, force: true });
});

/* ---------- каталог: список / поиск / фильтры / сортировка / пагинация ---------- */

describe('listBooks', () => {
  it('дефолт: сортировка popular, все метаданные, genres всей библиотеки', () => {
    const res = db.listBooks();
    expect(res.total).toBe(4);
    expect(res.pages).toBe(1);
    expect(res.page).toBe(1);
    expect(res.items.map((i) => i.id)).toEqual([103, 101, 102, 104]); // downloads DESC
    expect(res.genres).toEqual(['Adventure', 'Sea stories', 'Исторический роман', 'Русская классика']);

    const first = res.items[0]!;
    expect(first.title).toBe('Moby-Dick; or, The Whale');
    expect(first.authors).toEqual([{ name: 'Melville, Herman', birth: 1819, death: 1891 }]);
    expect(first.language).toBe('en');
    expect(first.genres).toEqual(['Adventure', 'Sea stories']);
    expect(first.year).toBe(2001);
    expect(first.downloads).toBe(9000);
    expect(first.coverUrl).toBe('/covers/103.jpg');
    expect(first.pageCount).toBe(3);
    expect(first.charCount).toBe(45);
    expect(first.hasEmbedding).toBe(false);
  });

  it('поиск q: без учёта регистра, по названию и автору, частичное совпадение', () => {
    expect(db.listBooks({ q: 'война' }).items.map((i) => i.id)).toEqual([101]);
    expect(db.listBooks({ q: 'КАРЕНИНА' }).items.map((i) => i.id)).toEqual([102]);
    expect(db.listBooks({ q: 'melville' }).items.map((i) => i.id)).toEqual([103]);
    expect(db.listBooks({ q: 'толст' }).total).toBe(2); // автор 101 и 102
    expect(db.listBooks({ q: 'zzz' }).total).toBe(0);
  });

  it('поиск q: % и _ экранируются (LIKE-инъекция невозможна)', () => {
    expect(db.listBooks({ q: '%' }).total).toBe(0);
    expect(db.listBooks({ q: '_' }).total).toBe(0);
    expect(db.listBooks({ q: 'A%25' }).total).toBe(0);
    // буквальный % в данных отсутствует, значит и совпадений быть не должно
    expect(db.listBooks({ q: '100%' }).total).toBe(0);
  });

  it('фильтр lang', () => {
    expect(db.listBooks({ lang: 'ru' }).items.map((i) => i.id)).toEqual([101, 102]);
    expect(db.listBooks({ lang: 'en' }).items.map((i) => i.id)).toEqual([103, 104]);
  });

  it('фильтр genre (строка внутри JSON-массива)', () => {
    expect(db.listBooks({ genre: 'Русская классика' }).items.map((i) => i.id)).toEqual([101, 102]);
    expect(db.listBooks({ genre: 'Adventure' }).items.map((i) => i.id)).toEqual([103, 104]);
    expect(db.listBooks({ genre: 'Нет такого' }).total).toBe(0);
  });

  it('фильтры комбинируются (q + lang)', () => {
    expect(db.listBooks({ q: 'толст', lang: 'ru' }).total).toBe(2);
    expect(db.listBooks({ q: 'толст', lang: 'en' }).total).toBe(0);
  });

  it('сортировка title: латиница раньше кириллицы, внутри — по алфавиту', () => {
    expect(db.listBooks({ sort: 'title' }).items.map((i) => i.title)).toEqual([
      'Alice in Wonderland',
      'Moby-Dick; or, The Whale',
      'Анна Каренина',
      'Война и мир',
    ]);
  });

  it('пагинация: limit/page, total и pages согласованы', () => {
    const p1 = db.listBooks({ limit: 2, page: 1 });
    const p2 = db.listBooks({ limit: 2, page: 2 });
    expect(p1.total).toBe(4);
    expect(p1.pages).toBe(2);
    expect(p1.items.map((i) => i.id)).toEqual([103, 101]);
    expect(p2.items.map((i) => i.id)).toEqual([102, 104]);
    // за пределами — пустой список, но метаданные корректны
    const p99 = db.listBooks({ limit: 2, page: 99 });
    expect(p99.items).toEqual([]);
    expect(p99.pages).toBe(2);
    expect(p99.total).toBe(4);
  });

  it('limit клампится в 1..48', () => {
    expect(db.listBooks({ limit: 0 }).items.length).toBe(1); // → 1
    expect(db.listBooks({ limit: 100 }).items.length).toBe(4); // → 48, но книг всего 4
    expect(db.listBooks({ limit: 100 }).pages).toBe(1);
  });
});

/* ---------- книга и читалка ---------- */

describe('getBook / bookExists', () => {
  it('детали книги со всеми полями', () => {
    const book = db.getBook(102);
    expect(book).not.toBeNull();
    expect(book!.title).toBe('Анна Каренина');
    expect(book!.authors[0]!.name).toBe('Толстой, Лев Николаевич');
    expect(book!.language).toBe('ru');
    expect(book!.genres).toEqual(['Русская классика', 'Исторический роман']);
    expect(book!.year).toBe(1877);
    expect(book!.coverUrl).toBeNull(); // NULL из БД переживается
    expect(book!.hasEmbedding).toBe(true);
    expect(book!.description).toBe('Аннотация тестовой книги');
  });

  it('несуществующая книга → null/false', () => {
    expect(db.getBook(999)).toBeNull();
    expect(db.bookExists(999)).toBe(false);
    expect(db.bookExists(101)).toBe(true);
  });
});

describe('getReaderPage', () => {
  it('страница вырезается по page_offsets, percent/next/prev корректны', () => {
    // 101: страницы 20/10/10 символов, offsets [0, 20, 30]
    const p2 = db.getReaderPage(101, 2);
    expect(p2.ok).toBe(true);
    if (!p2.ok) return;
    expect(p2.data.bookId).toBe(101);
    expect(p2.data.totalPages).toBe(3);
    expect(p2.data.text).toBe('B'.repeat(10));
    expect(p2.data.percent).toBe(50); // 20/40
    expect(p2.data.nextPage).toBe(3);
    expect(p2.data.prevPage).toBe(1);
    expect(p2.data.author).toBe('Толстой, Лев Николаевич');
  });

  it('первая и последняя страницы', () => {
    const p1 = db.getReaderPage(101, 1);
    expect(p1.ok && p1.data.percent).toBe(0);
    expect(p1.ok && p1.data.prevPage).toBeNull();

    const p3 = db.getReaderPage(101, 3);
    expect(p3.ok && p3.data.nextPage).toBeNull();
    expect(p3.ok && p3.data.percent).toBe(75); // 30/40
  });

  it('страница вне диапазона → page_out_of_range с totalPages', () => {
    const r = db.getReaderPage(101, 4);
    expect(r).toEqual({ ok: false, reason: 'page_out_of_range', totalPages: 3 });
    expect(db.getReaderPage(101, 0).ok).toBe(false);
    expect(db.getReaderPage(999, 1)).toEqual({ ok: false, reason: 'not_found' });
  });
});

/* ---------- закладки ---------- */

describe('bookmarks', () => {
  it('add: идемпотентен, несуществующая книга → book_not_found', () => {
    expect(db.addBookmark('tok-a', 101)).toEqual({ ok: true, changed: true });
    expect(db.addBookmark('tok-a', 101)).toEqual({ ok: true, changed: false });
    expect(db.addBookmark('tok-a', 999)).toEqual({ ok: false, reason: 'book_not_found' });
  });

  it('list: метаданные книги + прогресс чтения (LEFT JOIN)', () => {
    db.setProgress('tok-a', 101, 3);
    const items = db.listBookmarks('tok-a');
    expect(items.length).toBe(1);
    expect(items[0]!.bookId).toBe(101);
    expect(items[0]!.title).toBe('Война и мир');
    expect(items[0]!.coverUrl).toBe('/covers/101.jpg');
    expect(items[0]!.progressPage).toBe(3);
    expect(items[0]!.progressPercent).toBe(100); // 3/3
    expect(items[0]!.pageCount).toBe(3);
    expect(typeof items[0]!.createdAt).toBe('string');
  });

  it('list без прогресса: progressPage/percent = null', () => {
    db.addBookmark('tok-b', 102);
    const items = db.listBookmarks('tok-b');
    expect(items[0]!.progressPage).toBeNull();
    expect(items[0]!.progressPercent).toBeNull();
  });

  it('токены изолированы', () => {
    expect(db.listBookmarks('tok-unknown')).toEqual([]);
    expect(db.listBookmarks('tok-b').length).toBe(1); // только 102
  });

  it('remove: true один раз, потом false', () => {
    expect(db.removeBookmark('tok-a', 101)).toBe(true);
    expect(db.removeBookmark('tok-a', 101)).toBe(false);
    expect(db.listBookmarks('tok-a')).toEqual([]);
  });
});

/* ---------- прогресс чтения ---------- */

describe('reading progress', () => {
  it('set: upsert, page валидируется по page_count', async () => {
    expect(db.setProgress('tok-p', 103, 1)).toEqual({ ok: true });
    expect(db.setProgress('tok-p', 103, 2)).toEqual({ ok: true }); // обновление, не вторая строка
    expect(db.getProgress('tok-p').length).toBe(1);
    expect(db.getProgress('tok-p')[0]!.page).toBe(2);

    expect(db.setProgress('tok-p', 103, 99)).toEqual({
      ok: false,
      reason: 'page_out_of_range',
      totalPages: 3,
    });
    expect(db.setProgress('tok-p', 999, 1)).toEqual({ ok: false, reason: 'book_not_found' });
  });

  it('get: сортировка по updated_at DESC, percent и totalPages', async () => {
    db.setProgress('tok-s', 101, 1);
    await new Promise((r) => setTimeout(r, 15));
    db.setProgress('tok-s', 102, 1);
    const items = db.getProgress('tok-s');
    expect(items.map((i) => i.bookId)).toEqual([102, 101]); // свежее выше
    expect(items[1]!.totalPages).toBe(3);
    expect(items[1]!.percent).toBe(33); // 1/3
    expect(items[1]!.updatedAt).toBeTruthy();
  });

  it('разные токены не видят чужой прогресс', () => {
    expect(db.getProgress('tok-unknown-2')).toEqual([]);
  });
});

/* ---------- эмбеддинги ---------- */

describe('allEmbeddings', () => {
  it('BLOB → Float32Array, только книги с эмбеддингом', () => {
    const records = db.allEmbeddings();
    expect(records.length).toBe(1);
    expect(records[0]!.id).toBe(102);
    expect(records[0]!.model).toBe('stub-hash-v1');
    expect(records[0]!.vector).toBeInstanceOf(Float32Array);
    expect(records[0]!.vector.length).toBe(4);
  });

  it('значения восстанавливаются из float32 без искажений', () => {
    const records = db.allEmbeddings();
    const v = Array.from(records[0]!.vector);
    expect(v.length).toBe(4);
    expect(v[0]).toBeCloseTo(0.5, 5);
    expect(v[1]).toBeCloseTo(0.25, 5);
    expect(v[2]).toBeCloseTo(0.125, 5);
    expect(v[3]).toBeCloseTo(0.0625, 5);
  });
});
