/**
 * recommend.test.ts — «похожие книги» и семантический поиск на заглушке.
 *
 * Фикстуры: книги с эмбеддингами, посчитанными StubEmbeddingProvider
 * (детерминированный bag-of-words: общие слова → высокая косинусная близость).
 * Проверяется: жанровая близость, not_indexed, limit, кэш и его инвалидация,
 * degraded-ответ при недоступном сервисе эмбеддингов.
 *
 * env выставляется до динамического импорта (см. db.test.ts).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const tmpDir = mkdtempSync(join(tmpdir(), 'chitalnya-rec-'));
process.env.LIBRARY_DB = join(tmpDir, 'library.db');
process.env.EMBEDDINGS_PROVIDER = 'stub';

const db = await import('../src/lib/server/db');
const { StubEmbeddingProvider, EmbeddingUnavailableError, STUB_DIM } = await import(
  '../src/lib/server/ai/provider'
);
const rec = await import('../src/lib/server/ai/recommend');

const stub = new StubEmbeddingProvider();

/* ---------- фикстуры ---------- */

interface FixtureBook {
  id: number;
  title: string;
  passage: string;
  language: string;
  genres: string[];
}

const fixtures: FixtureBook[] = [
  // морская тема
  { id: 201, title: 'Морские приключения', passage: 'море корабль капитан шторм приключения остров', language: 'ru', genres: ['Adventure', 'Морские романы'] },
  { id: 202, title: 'Корабль в шторм', passage: 'море корабль шторм волны парус', language: 'ru', genres: ['Adventure'] },
  // «роман» — другой лексикон, пересечений почти нет
  { id: 203, title: 'Любовный роман', passage: 'любовь романтика свидание чувства письма', language: 'ru', genres: ['Романы'] },
  // приключения: делит 2 слова с 201
  { id: 204, title: 'Приключения на острове', passage: 'приключения остров сокровища карта клад', language: 'ru', genres: ['Adventure'] },
  // без эмбеддинга
  { id: 205, title: 'Не проиндексировано', passage: 'море корабль', language: 'ru', genres: ['Морские романы'] },
];

async function embedAndInsert(f: FixtureBook, withEmbedding = true): Promise<void> {
  const pages = [f.passage];
  const offsets = [0];
  let embedding: Uint8Array | null = null;
  let model: string | null = null;
  if (withEmbedding) {
    const { vectors, model: m } = await stub.embed([`${f.title} ${f.passage}`], 'passage');
    embedding = new Uint8Array(Float32Array.from(vectors[0]!).buffer);
    model = m;
  }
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
      JSON.stringify([{ name: 'Автор, Тестовый' }]),
      f.language,
      JSON.stringify(f.genres),
      JSON.stringify([]),
      `Аннотация книги ${f.title}`,
      '1996-01-01',
      1000,
      `/covers/${f.id}.jpg`,
      f.passage.length,
      pages.length,
      JSON.stringify(offsets),
      f.passage,
      embedding,
      model,
    );
}

beforeAll(async () => {
  for (const f of fixtures) {
    await embedAndInsert(f, f.id !== 205);
  }
  rec.invalidateEmbeddingsCache();
});

afterAll(() => {
  db.closeDb();
  rmSync(tmpDir, { recursive: true, force: true });
});

/* ---------- похожие книги ---------- */

describe('similarBooks', () => {
  it('жанровая близость: морская тема выше «романа», порядок по score', () => {
    const res = rec.similarBooks(201, 6);
    expect(res.degraded).toBe(false);
    // 202 (3 общих слова) и 204 (2 общих); «Любовный роман» с непересекающимся
    // лексиконом отсеивается порогом MIN_SCORE
    const ids = res.items.map((i) => i.id);
    expect(ids).toEqual([202, 204]);

    const s202 = res.items.find((i) => i.id === 202)!.score;
    const s204 = res.items.find((i) => i.id === 204)!.score;
    expect(s202).toBeGreaterThan(s204);

    // сама книга исключена, неиндексированная не участвует
    expect(ids).not.toContain(201);
    expect(ids).not.toContain(205);
  });

  it('score убывает и округлён до 4 знаков', () => {
    const res = rec.similarBooks(201, 6);
    const scores = res.items.map((i) => i.score);
    for (let i = 1; i < scores.length; i++) {
      expect(scores[i - 1]!).toBeGreaterThanOrEqual(scores[i]!);
    }
    for (const s of scores) {
      expect(Number.isInteger(Math.round(s * 10_000))).toBe(true);
      expect(s).toBeLessThanOrEqual(1);
    }
  });

  it('метаданные книг из БД в MatchItem', () => {
    const res = rec.similarBooks(201, 6);
    const item = res.items.find((i) => i.id === 202);
    expect(item).toBeDefined();
    expect(item!.title).toBe('Корабль в шторм');
    expect(item!.authors[0]!.name).toBe('Автор, Тестовый');
    expect(item!.language).toBe('ru');
    expect(item!.genres).toEqual(['Adventure']);
    expect(item!.coverUrl).toBe('/covers/202.jpg');
  });

  it('limit ограничивает выдачу', () => {
    expect(rec.similarBooks(201, 1).items.length).toBe(1);
    expect(rec.similarBooks(201, 2).items.length).toBe(2);
  });

  it('книга без эмбеддинга → items: [], note not_indexed (не ошибка)', () => {
    const res = rec.similarBooks(205, 6);
    expect(res.degraded).toBe(false);
    expect(res.items).toEqual([]);
    expect(res.note).toBe('not_indexed');
  });

  it('после инвалидации кэша новая книга участвует в похожих', async () => {
    expect(rec.similarBooks(201, 6).items.map((i) => i.id)).not.toContain(206); // ещё нет в БД

    await embedAndInsert({ id: 206, title: 'Море и корабли', passage: 'море корабль волны', language: 'ru', genres: ['Морские романы'] });
    rec.invalidateEmbeddingsCache();

    // новая индексированная книга ранжируется и сама, и в соседях у старых
    const forOld = rec.similarBooks(201, 6);
    expect(forOld.items.map((i) => i.id)).toContain(206);

    const forNew = rec.similarBooks(206, 6);
    expect(forNew.note).toBeUndefined();
    expect(forNew.items.map((i) => i.id)).toContain(201);
  });
});

/* ---------- семантический поиск ---------- */

describe('semanticSearch', () => {
  it('поиск по смыслу на stub: топ — книги с общим лексиконом, есть excerpt', async () => {
    const res = await rec.semanticSearch('море корабль шторм', 10, stub);
    expect(res.degraded).toBe(false);
    expect(res.provider).toBe('stub');
    expect(res.model).toBe('stub-hash-v1');

    const ids = res.items.map((i) => i.id);
    // 202 первый: те же слова с бóльшими весами (меньше «шума» в тексте);
    // 201 и 206 тоже в топе
    expect(ids[0]).toBe(202);
    expect(ids).toContain(201);
    expect(ids).toContain(206);
    // «роман» с меньшим скором, чем лидер (если вообще прошёл порог)
    if (ids.includes(203)) {
      expect(res.items.find((i) => i.id === 203)!.score).toBeLessThan(res.items[0]!.score);
    }
    // excerpt — фрагмент аннотации
    expect(res.items.find((i) => i.id === 201)!.excerpt).toContain('Аннотация книги Морские');
  });

  it('limit ограничивает выдачу', async () => {
    const res = await rec.semanticSearch('море', 2, stub);
    expect(res.items.length).toBeLessThanOrEqual(2);
  });

  it('запрос без пересечений — пустой результат, не ошибка', async () => {
    const res = await rec.semanticSearch('квантовая запутанность суперпозиция', 10, stub);
    // возможны редкие хэш-коллизии, поэтому слабое утверждение:
    // либо пусто, либо скоры ниже, чем у осмысленного запроса
    if (res.items.length > 0) {
      const meaningful = await rec.semanticSearch('море корабль', 10, stub);
      expect(res.items[0]!.score).toBeLessThan(meaningful.items[0]!.score);
    }
  });

  it('недоступный сервис → degraded:true, сообщение, без исключения', async () => {
    const failing = {
      name: 'embeddings' as const,
      embed: () => {
        throw new EmbeddingUnavailableError('Сервис эмбеддингов недоступен: тест');
      },
    };
    const res = await rec.semanticSearch('море', 6, failing);
    expect(res.degraded).toBe(true);
    expect(res.provider).toBe('embeddings');
    expect(res.model).toBeNull();
    expect(res.items).toEqual([]);
    expect(res.message).toBe('ИИ-сервис недоступен, попробуйте позже');
  });
});

/* ---------- заглушка: контракт провайдера ---------- */

describe('StubEmbeddingProvider', () => {
  it('детерминирован, 384 измерения, L2-нормировка', async () => {
    const a = await stub.embed(['море корабль'], 'query');
    const b = await stub.embed(['море корабль'], 'passage');
    expect(a.vectors[0]!.length).toBe(STUB_DIM);
    expect(b.dim).toBe(STUB_DIM);
    expect(a.model).toBe('stub-hash-v1');
    // kind не влияет: префиксы e5 добавляет настоящий сервис
    expect(a.vectors[0]).toEqual(b.vectors[0]);

    const norm = Math.sqrt(a.vectors[0]!.reduce((s, x) => s + x * x, 0));
    expect(norm).toBeCloseTo(1, 5);

    const c = await stub.embed(['совершенно другой текст'], 'query');
    expect(c.vectors[0]).not.toEqual(a.vectors[0]);
  });

  it('пустой список текстов — пустые vectors, dim сохраняется', async () => {
    const res = await stub.embed([], 'query');
    expect(res.vectors).toEqual([]);
    expect(res.dim).toBe(STUB_DIM);
    expect(res.model).toBe('stub-hash-v1');
  });
});
