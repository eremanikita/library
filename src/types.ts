/**
 * Общие типы-контракты приложения «Читальня».
 * Используются и фронтендом, и API-роутами — менять только согласованно.
 */

export interface Author {
  /** «Достоевский, Фёдор» / «Dostoevsky, Fyodor» */
  name: string;
  birth: number | null;
  death: number | null;
}

/** Книга в списке (каталог, полка, результаты поиска) */
export interface BookListItem {
  id: number;              // Project Gutenberg Text#
  title: string;
  authors: Author[];
  language: 'ru' | 'en';
  /** жанровые полки Project Gutenberg, почищенные */
  genres: string[];
  /** предметные рубрики (для фильтров и ИИ) */
  subjects: string[];
  /** год написания/первой публикации, если известен */
  year: number | null;
  downloads: number;
  coverUrl: string | null;
  charCount: number;
  pageCount: number;
  hasEmbedding: boolean;
}

/** Книга на странице подробнее */
export interface BookDetail extends BookListItem {
  /** аннотация: собрана из рубрик + первых абзацев текста */
  description: string;
}

/** Страница читалки */
export interface ReaderPage {
  bookId: number;
  page: number;
  totalPages: number;
  title: string;
  author: string;
  /** абзацы, разделённые \n\n */
  text: string;
  percent: number;
  nextPage: number | null;
  prevPage: number | null;
}

/** Похожесть / результат семантического поиска */
export interface MatchItem {
  id: number;
  title: string;
  authors: Author[];
  language: 'ru' | 'en';
  genres: string[];
  score: number;
  coverUrl: string | null;
  /** для семантического поиска — короткий фрагмент аннотации */
  excerpt?: string;
}

/** Метаданные о способе вычисления похожести */
export interface AiMeta {
  provider: 'embeddings' | 'stub';
  model: string | null;
  /** true — ИИ-сервис недоступен, отдан деградированный ответ */
  degraded: boolean;
  message?: string;
}

export interface SimilarResponse extends AiMeta {
  items: MatchItem[];
}

export interface SemanticSearchResponse extends AiMeta {
  items: MatchItem[];
  tookMs: number;
}

export interface BookmarkItem {
  bookId: number;
  title: string;
  authors: Author[];
  language: 'ru' | 'en';
  coverUrl: string | null;
  createdAt: string;
  progressPercent: number | null;
  progressPage: number | null;
  pageCount: number;
}

export interface ProgressItem {
  bookId: number;
  page: number;
  totalPages: number;
  percent: number;
  updatedAt: string;
}

export interface BooksListResponse {
  items: BookListItem[];
  total: number;
  page: number;
  pages: number;
  /** все жанры, встречающиеся в выборке (для фильтра) */
  genres: string[];
}

export interface ApiErrorResponse {
  error: string;
  message: string;
}
