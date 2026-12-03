'use client';

/**
 * Каталог книг: поиск по названию/автору (debounce 300 мс),
 * фильтры язык/жанр, сортировка, пагинация — всё состояние в
 * query-параметрах (ссылками можно делиться). Вкладка «Поиск по смыслу».
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

import BookCard from '@/components/BookCard';
import BookCardSkeleton from '@/components/BookCardSkeleton';
import Pagination from '@/components/Pagination';
import SemanticSearch from '@/components/SemanticSearch';
import { getBooks, type BookLanguage, type BookSort } from '@/lib/client/api';
import { useAsync, useDebounced } from '@/lib/client/hooks';

import styles from './catalog.module.css';

const PAGE_SIZE = 24;

type Mode = 'catalog' | 'semantic';

const LANG_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: 'Все языки' },
  { value: 'ru', label: 'Русский' },
  { value: 'en', label: 'English' },
];

/** Счётчики hero — посчитаны на сервере из SQLite. */
export interface CatalogStats {
  books: string;
  russian: string;
  pages: string;
  /** null — покажем из ответа API */
  genres: number | null;
}

export default function CatalogView({ stats }: { stats: CatalogStats }) {
  const router = useRouter();
  const searchParams = useSearchParams();

  /* --- Состояние фильтров живёт в URL --- */
  const q = searchParams.get('q') ?? '';
  const lang = searchParams.get('lang') ?? '';
  const genre = searchParams.get('genre') ?? '';
  const sort = searchParams.get('sort') ?? 'popular';
  const page = Math.max(1, Number.parseInt(searchParams.get('page') ?? '1', 10) || 1);

  const [mode, setMode] = useState<Mode>('catalog');
  const [input, setInput] = useState(q);
  const debouncedInput = useDebounced(input, 300);
  const lastPushedQuery = useRef<string | null>(null);

  const { data, loading, error, reload } = useAsync(
    () =>
      getBooks({
        page,
        limit: PAGE_SIZE,
        q,
        lang: (lang || undefined) as BookLanguage | undefined,
        genre: genre || undefined,
        sort: (sort === 'title' ? 'title' : 'popular') as BookSort,
      }),
    [page, q, lang, genre, sort],
  );

  const updateParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams.toString());
      for (const [key, value] of Object.entries(patch)) {
        if (value === null || value === '') next.delete(key);
        else next.set(key, value);
      }
      const qs = next.toString();
      router.replace(qs ? `/?${qs}` : '/', { scroll: false });
    },
    [router, searchParams],
  );

  /* Debounce поля поиска → в URL (со сбросом страницы) */
  useEffect(() => {
    if (debouncedInput !== q) {
      lastPushedQuery.current = debouncedInput;
      updateParams({ q: debouncedInput || null, page: null });
    }
  }, [debouncedInput, q, updateParams]);

  /* Синхронизация поля при возврате по истории (кнопка «назад») */
  useEffect(() => {
    if (lastPushedQuery.current !== q) setInput(q);
  }, [q]);

  const goToPage = useCallback(
    (next: number) => {
      updateParams({ page: next === 1 ? null : String(next) });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [updateParams],
  );

  const resetFilters = useCallback(() => {
    setInput('');
    updateParams({ q: null, lang: null, genre: null, page: null });
  }, [updateParams]);

  const genres: string[] = data?.genres ?? [];
  const showSkeletons = loading && !data;
  const dimGrid = loading && data !== null;

  return (
    <>
      {/* --- Hero --- */}
      <section className={styles.hero}>
        <h1 className={styles.heroTitle}>Библиотека общественного достояния</h1>
        <p className={styles.heroText}>
          Классика мировой литературы — бесплатно и без ограничений. Каталог, удобная
          читалка с настройками, личная полка и поиск по смыслу: опишите, что хотите
          почитать, и ИИ подберёт книги.
        </p>
        <dl className={styles.stats}>
          <div className={styles.stat}>
            <dt>книг в каталоге</dt>
            <dd>{stats.books}</dd>
          </div>
          <div className={styles.stat}>
            <dt>на русском</dt>
            <dd>{stats.russian}</dd>
          </div>
          <div className={styles.stat}>
            <dt>страниц</dt>
            <dd>{stats.pages}</dd>
          </div>
          <div className={styles.stat}>
            <dt>жанров</dt>
            <dd>{stats.genres ?? (data ? genres.length : '—')}</dd>
          </div>
        </dl>
      </section>

      {/* --- Вкладки: Каталог / Поиск по смыслу --- */}
      <div className={styles.tabs} role="tablist" aria-label="Режим поиска">
        <button
          type="button"
          role="tab"
          className={mode === 'catalog' ? `${styles.tab} ${styles.tabActive}` : styles.tab}
          aria-selected={mode === 'catalog'}
          onClick={() => setMode('catalog')}
        >
          Каталог
        </button>
        <button
          type="button"
          role="tab"
          className={mode === 'semantic' ? `${styles.tab} ${styles.tabActive}` : styles.tab}
          aria-selected={mode === 'semantic'}
          onClick={() => setMode('semantic')}
        >
          Поиск по смыслу
          <span className={styles.tabBadge} aria-hidden="true">ИИ</span>
        </button>
      </div>

      {mode === 'semantic' ? (
        <SemanticSearch />
      ) : (
        <>
          {/* --- Панель поиска и фильтров --- */}
          <section className={styles.toolbar} aria-label="Поиск и фильтры">
            <div className={styles.searchWrap}>
              <svg
                className={styles.searchIcon}
                viewBox="0 0 24 24"
                width="17"
                height="17"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" />
              </svg>
              <input
                className={`input ${styles.searchInput}`}
                type="search"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                placeholder="Название или автор…"
                aria-label="Поиск по названию или автору"
              />
            </div>

            <div className={styles.filters}>
              <label className={styles.filter}>
                <span className={styles.filterLabel}>Язык</span>
                <select
                  className="select"
                  value={lang}
                  onChange={(event) =>
                    updateParams({ lang: event.target.value || null, page: null })
                  }
                >
                  {LANG_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className={styles.filter}>
                <span className={styles.filterLabel}>Жанр</span>
                <select
                  className="select"
                  value={genre}
                  onChange={(event) =>
                    updateParams({ genre: event.target.value || null, page: null })
                  }
                  disabled={genres.length === 0}
                >
                  <option value="">Все жанры</option>
                  {genres.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </label>

              <label className={styles.filter}>
                <span className={styles.filterLabel}>Сортировка</span>
                <select
                  className="select"
                  value={sort === 'title' ? 'title' : 'popular'}
                  onChange={(event) =>
                    updateParams({
                      sort: event.target.value === 'title' ? 'title' : null,
                      page: null,
                    })
                  }
                >
                  <option value="popular">По популярности</option>
                  <option value="title">По названию</option>
                </select>
              </label>
            </div>
          </section>

          {/* --- Сетка книг --- */}
          <section aria-label="Каталог книг" aria-busy={loading || undefined}>
            {error && !data ? (
              <div className={styles.errorBox} role="alert">
                <p className={styles.errorTitle}>Не удалось загрузить каталог</p>
                <p className="muted">{error.message}</p>
                <button type="button" className="btn" onClick={reload}>
                  Попробовать снова
                </button>
              </div>
            ) : showSkeletons ? (
              <div className={styles.grid}>
                {Array.from({ length: 12 }, (_, i) => (
                  <BookCardSkeleton key={i} />
                ))}
              </div>
            ) : data && data.items.length === 0 ? (
              <div className={styles.empty}>
                <p className={styles.emptyTitle}>
                  {q || genre || lang ? 'Ничего не нашлось' : 'Каталог пока пуст'}
                </p>
                <p className="muted">
                  {q || genre || lang
                    ? 'Попробуйте изменить запрос или сбросить фильтры.'
                    : 'Книги появятся здесь после загрузки данных.'}
                </p>
                {q || genre || lang ? (
                  <button type="button" className="btn" onClick={resetFilters}>
                    Сбросить фильтры
                  </button>
                ) : null}
              </div>
            ) : data ? (
              <div className={dimGrid ? `${styles.grid} ${styles.gridDim}` : styles.grid}>
                {data.items.map((book) => (
                  <BookCard key={book.id} book={book} />
                ))}
              </div>
            ) : null}

            {data && data.pages > 1 ? (
              <Pagination
                page={data.page || page}
                pages={data.pages}
                onPage={goToPage}
                label={`Страница ${data.page || page} из ${data.pages} · всего ${data.total}`}
              />
            ) : null}
          </section>
        </>
      )}
    </>
  );
}
