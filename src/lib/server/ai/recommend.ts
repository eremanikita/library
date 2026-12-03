/**
 * recommend.ts — «похожие книги» и семантический поиск.
 *
 * - Эмбеддинги книг читаются из SQLite (books.embedding) в кэш в памяти:
 *   Map<id, Float32Array> + модель + timestamp; TTL 120 с либо инвалидация
 *   через invalidateEmbeddingsCache().
 * - similarBooks: косинусная близость предвычисленных эмбеддингов (быстро,
 *   без живого вызова сервиса); топ-limit при score > 0.05.
 * - semanticSearch: живой embed запроса через провайдера (kind='query'),
 *   косинус ко всем книгам; при EmbeddingUnavailableError — degraded-ответ
 *   с человекопонятным сообщением (роут отдаёт его как 200).
 */
import {
  EmbeddingUnavailableError,
  getProvider,
  type EmbeddingProvider,
} from './provider';
import { allEmbeddings, getBook } from '../db';
import type { MatchItem, SimilarResponse, SemanticSearchResponse } from '../../../types';

/** TTL кэша эмбеддингов, мс. */
export const EMBEDDINGS_TTL_MS = 120_000;
/** Порог косинусной близости. */
export const MIN_SCORE = 0.05;
export const DEFAULT_SIMILAR_LIMIT = 6;
export const DEFAULT_SEARCH_LIMIT = 12;
export const MAX_MATCH_LIMIT = 24;

const DEGRADED_MESSAGE = 'ИИ-сервис недоступен, попробуйте позже';

interface EmbeddingCache {
  vectors: Map<number, Float32Array>;
  norms: Map<number, number>;
  model: string | null;
  loadedAt: number;
}

let cache: EmbeddingCache = { vectors: new Map(), norms: new Map(), model: null, loadedAt: 0 };

/** Принудительный сброс кэша эмбеддингов (после переиндексации, в тестах). */
export function invalidateEmbeddingsCache(): void {
  cache = { vectors: new Map(), norms: new Map(), model: null, loadedAt: 0 };
}

function euclideanNorm(v: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
  return Math.sqrt(sum);
}

function loadEmbeddings(): EmbeddingCache {
  const now = Date.now();
  if (cache.loadedAt > 0 && now - cache.loadedAt < EMBEDDINGS_TTL_MS) return cache;
  const records = allEmbeddings();
  const vectors = new Map<number, Float32Array>();
  const norms = new Map<number, number>();
  let model: string | null = null;
  for (const rec of records) {
    vectors.set(rec.id, rec.vector);
    norms.set(rec.id, euclideanNorm(rec.vector));
    model ??= rec.model;
  }
  cache = { vectors, norms, model, loadedAt: now };
  return cache;
}

function cosine(a: Float32Array, aNorm: number, b: Float32Array, bNorm: number): number {
  if (a.length === 0 || a.length !== b.length || aNorm === 0 || bNorm === 0) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot / (aNorm * bNorm);
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function clampLimit(limit: number | undefined, fallback: number): number {
  if (limit === undefined || limit === null || !Number.isFinite(limit)) return fallback;
  return Math.min(MAX_MATCH_LIMIT, Math.max(1, Math.floor(limit)));
}

/** Метка провайдера по модели эмбеддингов из БД. */
function embeddingsProviderLabel(model: string | null): 'embeddings' | 'stub' {
  if (!model) return getProvider().name;
  return model.toLowerCase().includes('stub') ? 'stub' : 'embeddings';
}

/** Иды+скоринг → MatchItem[] (метаданные книг из БД, score округлён до 4 знаков). */
function toMatchItems(scored: Array<{ id: number; score: number }>, withExcerpt: boolean): MatchItem[] {
  const items: MatchItem[] = [];
  for (const { id, score } of scored) {
    const book = getBook(id);
    if (!book) continue;
    items.push({
      id: book.id,
      title: book.title,
      authors: book.authors,
      language: book.language,
      genres: book.genres,
      score: round4(score),
      coverUrl: book.coverUrl,
      ...(withExcerpt && book.description ? { excerpt: book.description.slice(0, 160) } : {}),
    });
  }
  return items;
}

/* ---------- похожие книги ---------- */

export type SimilarResult = SimilarResponse & {
  /** книга существует, но эмбеддинг ещё не вычислен */
  note?: 'not_indexed';
};

/**
 * Похожие книги по предвычисленным эмбеддингам.
 * Нет эмбеддинга у книги → items: [], note: 'not_indexed' (не ошибка).
 */
export function similarBooks(bookId: number, limit: number = DEFAULT_SIMILAR_LIMIT): SimilarResult {
  const state = loadEmbeddings();
  const target = state.vectors.get(bookId);
  if (!target) {
    return {
      provider: getProvider().name,
      model: state.model,
      degraded: false,
      items: [],
      note: 'not_indexed',
    };
  }

  const targetNorm = state.norms.get(bookId) ?? euclideanNorm(target);
  const scored: Array<{ id: number; score: number }> = [];
  for (const [id, vec] of state.vectors) {
    if (id === bookId) continue;
    const score = cosine(target, targetNorm, vec, state.norms.get(id) ?? 0);
    if (score > MIN_SCORE) scored.push({ id, score });
  }
  scored.sort((a, b) => b.score - a.score || a.id - b.id);
  const top = scored.slice(0, clampLimit(limit, DEFAULT_SIMILAR_LIMIT));

  return {
    provider: embeddingsProviderLabel(state.model),
    model: state.model,
    degraded: false,
    items: toMatchItems(top, false),
  };
}

/* ---------- семантический поиск ---------- */

/**
 * Результат без tookMs — тайминг меряет роут (от начала обработки запроса).
 */
export interface SemanticSearchResult {
  provider: 'embeddings' | 'stub';
  model: string | null;
  degraded: boolean;
  message?: string;
  items: MatchItem[];
}

/**
 * Семантический поиск: embed запроса (kind='query', обрезка до 300 симв.),
 * косинусная близость со всеми книгами, топ-limit.
 * При недоступности сервиса — degraded:true + сообщение (исключение наружу
 * не пробрасывается).
 */
export async function semanticSearch(
  query: string,
  limit: number = DEFAULT_SEARCH_LIMIT,
  provider: EmbeddingProvider = getProvider(),
): Promise<SemanticSearchResult> {
  const trimmed = query.trim().slice(0, 300);
  try {
    const { vectors, model } = await provider.embed([trimmed], 'query');
    const queryVec = Float32Array.from(vectors[0] ?? []);
    if (queryVec.length === 0) {
      return { provider: provider.name, model: model || null, degraded: false, items: [] };
    }
    const state = loadEmbeddings();
    const queryNorm = euclideanNorm(queryVec);
    const scored: Array<{ id: number; score: number }> = [];
    for (const [id, vec] of state.vectors) {
      const score = cosine(queryVec, queryNorm, vec, state.norms.get(id) ?? 0);
      if (score > MIN_SCORE) scored.push({ id, score });
    }
    scored.sort((a, b) => b.score - a.score || a.id - b.id);
    const top = scored.slice(0, clampLimit(limit, DEFAULT_SEARCH_LIMIT));
    return {
      provider: provider.name,
      model: model || state.model,
      degraded: false,
      items: toMatchItems(top, true),
    };
  } catch (err) {
    if (err instanceof EmbeddingUnavailableError) {
      return {
        provider: provider.name,
        model: null,
        degraded: true,
        message: DEGRADED_MESSAGE,
        items: [],
      };
    }
    throw err;
  }
}

/** Тип ответа роута (tookMs добавляет роут). */
export type { SemanticSearchResponse };
