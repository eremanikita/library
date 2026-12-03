/**
 * Типизированный клиент API «Читальни» (контракт — docs/CONTRACTS.md).
 *
 * Единая обработка ошибок: любой не-2xx ответ с телом
 * `{ error, message }` превращается в `ApiError`; сетевые сбои —
 * `ApiError` с code 'network'.
 */

import type {
  ApiErrorResponse,
  BookmarkItem,
  BookDetail,
  BookListItem,
  BooksListResponse,
  MatchItem,
  ProgressItem,
  ReaderPage,
  SemanticSearchResponse,
  SimilarResponse,
} from '@/types';

/* ---------- Ошибки ---------- */

export class ApiError extends Error {
  /** HTTP-статус; 0 — сетевой сбой */
  readonly status: number;
  /** машинный код: поле `error` из ответа, 'network' или 'invalid' */
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }

  /** ИИ-сервис перегружен по rate-limit (429/503)? */
  get isRateLimited(): boolean {
    return this.status === 429 || (this.status === 503 && this.code !== 'ai_unavailable');
  }
}

/* ---------- Низкоуровневый запрос ---------- */

const BASE = '/api';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError(0, 'network', 'Нет соединения с сервером. Проверьте сеть.');
  }

  if (!res.ok) {
    let code = `http_${res.status}`;
    let message = `Ошибка запроса (${res.status})`;
    try {
      const body = (await res.json()) as Partial<ApiErrorResponse>;
      if (body && typeof body.error === 'string') code = body.error;
      if (body && typeof body.message === 'string' && body.message.trim()) {
        message = body.message;
      }
    } catch {
      /* тело не JSON — оставляем дефолт */
    }
    throw new ApiError(res.status, code, message);
  }

  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError(res.status, 'invalid', 'Сервер вернул некорректный ответ.');
  }
}

/** Ответ может быть массивом или обёрнут в `{ items: [...] }`. */
function asItems<T>(data: unknown): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === 'object' && Array.isArray((data as { items?: unknown }).items)) {
    return (data as { items: T[] }).items;
  }
  return [];
}

/* ---------- Каталог ---------- */

export type BookLanguage = 'ru' | 'en';
export type BookSort = 'popular' | 'title';

export interface BooksQuery {
  page?: number;
  limit?: number;
  /** поиск по названию/автору */
  q?: string;
  lang?: BookLanguage | '';
  genre?: string;
  sort?: BookSort;
}

export async function getBooks(query: BooksQuery = {}): Promise<BooksListResponse> {
  const qs = new URLSearchParams();
  if (query.page && query.page > 1) qs.set('page', String(query.page));
  if (query.limit) qs.set('limit', String(query.limit));
  if (query.q && query.q.trim()) qs.set('q', query.q.trim());
  if (query.lang) qs.set('lang', query.lang);
  if (query.genre) qs.set('genre', query.genre);
  if (query.sort) qs.set('sort', query.sort);
  const suffix = qs.toString();
  return request<BooksListResponse>(`/books${suffix ? `?${suffix}` : ''}`);
}

export function getBook(id: number | string): Promise<BookDetail> {
  return request<BookDetail>(`/books/${encodeURIComponent(String(id))}`);
}

export function getBookContent(
  id: number | string,
  page: number,
): Promise<ReaderPage> {
  return request<ReaderPage>(
    `/books/${encodeURIComponent(String(id))}/content?page=${encodeURIComponent(String(page))}`,
  );
}

/* ---------- ИИ ---------- */

export function getSimilar(id: number | string, limit = 6): Promise<SimilarResponse> {
  return request<SimilarResponse>(
    `/books/${encodeURIComponent(String(id))}/similar?limit=${limit}`,
  );
}

export function semanticSearch(query: string): Promise<SemanticSearchResponse> {
  return request<SemanticSearchResponse>('/semantic-search', {
    method: 'POST',
    body: JSON.stringify({ query: query.trim().slice(0, 300) }),
  });
}

/* ---------- Закладки ---------- */

export async function listBookmarks(): Promise<BookmarkItem[]> {
  const data = await request<unknown>('/bookmarks');
  return asItems<BookmarkItem>(data);
}

export function addBookmark(bookId: number): Promise<unknown> {
  return request<unknown>('/bookmarks', {
    method: 'POST',
    body: JSON.stringify({ bookId }),
  });
}

export function removeBookmark(bookId: number): Promise<unknown> {
  return request<unknown>(`/bookmarks/${encodeURIComponent(String(bookId))}`, {
    method: 'DELETE',
  });
}

/* ---------- Прогресс чтения ---------- */

export async function getReadingProgress(): Promise<ProgressItem[]> {
  const data = await request<unknown>('/reading-progress');
  return asItems<ProgressItem>(data);
}

/** Найти прогресс по одной книге (null — ещё не читали). */
export async function getBookProgress(
  bookId: number,
): Promise<ProgressItem | null> {
  const items = await getReadingProgress();
  return items.find((item) => item.bookId === bookId) ?? null;
}

export function syncProgress(bookId: number, page: number): Promise<ProgressItem> {
  return request<ProgressItem>('/reading-progress', {
    method: 'PUT',
    body: JSON.stringify({ bookId, page }),
  });
}

/* ---------- Переиспользуемые части карточек ---------- */

/** Минимальный набор полей для карточки книги. */
export type CardBook = Pick<
  BookListItem,
  'id' | 'title' | 'authors' | 'language' | 'genres' | 'coverUrl'
> &
  Partial<Pick<BookListItem, 'pageCount' | 'downloads'>>;

/** Для результатов ИИ используется MatchItem — приведение к карточке. */
export function matchToCard(item: MatchItem): CardBook {
  return {
    id: item.id,
    title: item.title,
    authors: item.authors,
    language: item.language,
    genres: item.genres,
    coverUrl: item.coverUrl,
  };
}
