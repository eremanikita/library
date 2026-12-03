'use client';

/**
 * Действия на странице книги: «Читать / Продолжить» (учитывает
 * позицию из localStorage) и «В закладки / Убрать» (API закладок).
 */

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { addBookmark, listBookmarks, removeBookmark } from '@/lib/client/api';
import { getLocalProgress } from '@/lib/client/storage';

import styles from './BookActions.module.css';

export interface BookActionsProps {
  bookId: number;
  title: string;
}

export default function BookActions({ bookId, title }: BookActionsProps) {
  const [savedPage, setSavedPage] = useState<number | null>(null);
  const [bookmarked, setBookmarked] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* Позиция чтения — локально, мгновенно */
  useEffect(() => {
    setSavedPage(getLocalProgress(bookId)?.page ?? null);
  }, [bookId]);

  /* Текущее состояние закладки — с сервера */
  useEffect(() => {
    let cancelled = false;
    listBookmarks()
      .then((items) => {
        if (!cancelled) setBookmarked(items.some((item) => item.bookId === bookId));
      })
      .catch(() => {
        if (!cancelled) setBookmarked(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bookId]);

  const toggleBookmark = async () => {
    if (pending || bookmarked === null) return;
    setPending(true);
    setError(null);
    const was = bookmarked;
    setBookmarked(!was); // оптимистично
    try {
      if (was) await removeBookmark(bookId);
      else await addBookmark(bookId);
    } catch {
      setBookmarked(was); // откат
      setError('Не удалось сохранить закладку. Попробуйте ещё раз.');
    } finally {
      setPending(false);
    }
  };

  return (
    <div className={styles.actions}>
      <div className={styles.readButtons}>
        <Link
          href={`/read/${bookId}`}
          className="btn btn-primary btn-lg"
          title={savedPage ? `Продолжить со страницы ${savedPage}` : `Читать «${title}»`}
        >
          {savedPage ? `Продолжить · стр. ${savedPage}` : 'Читать'}
        </Link>
        {savedPage ? (
          <Link href={`/read/${bookId}?from=1`} className="btn btn-lg">
            С начала
          </Link>
        ) : null}
      </div>

      <button
        type="button"
        className={`btn btn-lg ${bookmarked ? '' : styles.bookmarkBtn}`}
        onClick={() => void toggleBookmark()}
        disabled={pending || bookmarked === null}
        aria-pressed={bookmarked ?? false}
      >
        {bookmarked ? '★ Убрать с полки' : '☆ В закладки'}
      </button>

      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
