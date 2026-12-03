'use client';

/**
 * «Моя полка»: закладки (GET /api/bookmarks), объединённые с прогрессом
 * чтения (GET /api/reading-progress) — берём максимум из обоих источников.
 */

import Link from 'next/link';
import { useCallback, useMemo, useState } from 'react';

import Cover from './Cover';
import {
  ApiError,
  getReadingProgress,
  listBookmarks,
  removeBookmark,
} from '@/lib/client/api';
import { useAsync } from '@/lib/client/hooks';
import type { BookmarkItem, ProgressItem } from '@/types';

import styles from './ShelfView.module.css';

interface ShelfEntry extends BookmarkItem {
  /** финальный прогресс — максимум из закладки и журнала чтения */
  percent: number | null;
  page: number | null;
  totalPages: number;
}

function formatAuthors(authors: ReadonlyArray<{ name: string }>): string {
  if (authors.length === 0) return 'Автор неизвестен';
  return authors.map((a) => a.name).join(', ');
}

export default function ShelfView() {
  const [removing, setRemoving] = useState<number | null>(null);
  const [hidden, setHidden] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);

  const { data, loading, error: loadError, reload } = useAsync<
    [BookmarkItem[], ProgressItem[]]
  >(() => Promise.all([listBookmarks(), getReadingProgress()]), []);

  const entries = useMemo<ShelfEntry[]>(() => {
    if (!data) return [];
    const [bookmarks, progress] = data;
    const progressMap = new Map(progress.map((item) => [item.bookId, item]));
    const seen = new Set<number>();
    const result: ShelfEntry[] = [];

    for (const bookmark of bookmarks) {
      seen.add(bookmark.bookId);
      const remote = progressMap.get(bookmark.bookId);
      const percent = Math.max(
        bookmark.progressPercent ?? 0,
        remote?.percent ?? 0,
      );
      result.push({
        ...bookmark,
        percent: percent > 0 ? Math.min(100, Math.round(percent)) : null,
        page: Math.max(bookmark.progressPage ?? 0, remote?.page ?? 0) || null,
        totalPages: bookmark.pageCount || remote?.totalPages || 0,
      });
    }
    // книги в прогрессе, но без закладки — тоже показываем
    for (const item of progress) {
      if (seen.has(item.bookId)) continue;
      result.push({
        bookId: item.bookId,
        title: `Книга № ${item.bookId}`,
        authors: [],
        language: 'ru',
        coverUrl: null,
        createdAt: item.updatedAt,
        progressPercent: item.percent,
        progressPage: item.page,
        pageCount: item.totalPages,
        percent: Math.round(item.percent),
        page: item.page,
        totalPages: item.totalPages,
      });
    }
    return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [data]);

  const visible = entries.filter((entry) => !hidden.includes(entry.bookId));

  const remove = useCallback(
    async (bookId: number) => {
      setRemoving(bookId);
      setError(null);
      setHidden((prev) => [...prev, bookId]); // оптимистично
      try {
        await removeBookmark(bookId);
        reload();
      } catch (err) {
        setHidden((prev) => prev.filter((id) => id !== bookId)); // откат
        setError(
          err instanceof ApiError ? err.message : 'Не удалось убрать книгу с полки',
        );
      } finally {
        setRemoving(null);
      }
    },
    [reload],
  );

  const showSkeletons = loading && !data;

  return (
    <div className={styles.wrap}>
      <header className={styles.header}>
        <h1 className={styles.title}>Моя полка</h1>
        <p className={styles.subtitle}>
          Закладки и книги, которые вы читаете, — с прогрессом. Данные привязаны к
          вашему браузеру анонимно.
        </p>
      </header>

      {loadError ? (
        <div className="banner banner-warn" role="alert">
          <span className="banner-icon" aria-hidden="true">⚠️</span>
          <div>
            <strong>Не удалось загрузить полку.</strong> {loadError.message}
            <button type="button" className={`btn btn-sm ${styles.retry}`} onClick={reload}>
              Повторить
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="banner banner-warn" role="alert">
          <span className="banner-icon" aria-hidden="true">⚠️</span>
          <div>{error}</div>
        </div>
      ) : null}

      {showSkeletons ? (
        <div className={styles.list} aria-busy="true" aria-label="Загрузка полки">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className={`${styles.card} ${styles.cardSkeleton}`}>
              <div className={`${styles.cardCover} skeleton`} />
              <div className={styles.cardBody}>
                <div className={`${styles.skeletonLine} skeleton`} />
                <div className={`${styles.skeletonLine} ${styles.skeletonShort} skeleton`} />
                <div className={`${styles.skeletonBar} skeleton`} />
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {!showSkeletons && visible.length === 0 && !loadError ? (
        <div className={styles.empty}>
          <div className={styles.emptyIcon} aria-hidden="true">
            ★
          </div>
          <h2 className={styles.emptyTitle}>На полке пока пусто</h2>
          <p className="muted">
            Добавляйте книги в закладки со страницы книги — они появятся здесь вместе
            с прогрессом чтения.
          </p>
          <Link href="/" className="btn btn-primary btn-lg">
            Перейти в каталог
          </Link>
        </div>
      ) : null}

      {visible.length > 0 ? (
        <ul className={styles.list}>
          {visible.map((entry) => (
            <li key={entry.bookId} className={styles.card}>
              <Link
                href={`/book/${entry.bookId}`}
                className={styles.cardCoverLink}
                aria-label={`Книга «${entry.title}»`}
              >
                <Cover
                  id={entry.bookId}
                  title={entry.title}
                  coverUrl={entry.coverUrl}
                />
              </Link>

              <div className={styles.cardBody}>
                <Link href={`/book/${entry.bookId}`} className={styles.cardTitle}>
                  {entry.title}
                </Link>
                <p className={styles.cardAuthors}>{formatAuthors(entry.authors)}</p>

                <div className={styles.progressBlock}>
                  <div
                    className={styles.progressBar}
                    role="progressbar"
                    aria-valuenow={entry.percent ?? 0}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label="Прогресс чтения"
                  >
                    <div
                      className={styles.progressFill}
                      style={{ width: `${entry.percent ?? 0}%` }}
                    />
                  </div>
                  <span className={styles.progressLabel}>
                    {entry.percent != null && entry.percent > 0
                      ? `Прочитано ${entry.percent} %${
                          entry.page && entry.totalPages
                            ? ` · стр. ${entry.page} из ${entry.totalPages}`
                            : ''
                        }`
                      : 'Ещё не начинали читать'}
                  </span>
                </div>

                <div className={styles.cardActions}>
                  <Link href={`/read/${entry.bookId}`} className="btn btn-primary btn-sm">
                    {entry.percent != null && entry.percent > 0
                      ? 'Продолжить'
                      : 'Читать'}
                  </Link>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void remove(entry.bookId)}
                    disabled={removing === entry.bookId}
                  >
                    Убрать
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
