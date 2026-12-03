/**
 * Карточка книги в сетке каталога / поиска / полки.
 * Вся карточка — ссылка на страницу книги.
 */

import Link from 'next/link';
import type { ReactNode } from 'react';

import type { CardBook } from '@/lib/client/api';

import Cover from './Cover';
import styles from './BookCard.module.css';

export interface BookCardProps {
  book: CardBook;
  /** Бейдж поверх обложки (например, «87 %» сходства). */
  overlayBadge?: ReactNode;
  /** Дополнительный контент под метаданными (фрагмент аннотации). */
  children?: ReactNode;
}

const LANG_LABEL: Record<string, string> = {
  ru: 'Русский',
  en: 'English',
};

export function formatAuthors(
  authors: ReadonlyArray<{ name: string }>,
  max = 2,
): string {
  if (authors.length === 0) return 'Автор неизвестен';
  const names = authors.slice(0, max).map((a) => a.name);
  if (authors.length > max) {
    return `${names.join(', ')} и ещё ${authors.length - max}`;
  }
  return names.join(', ');
}

export default function BookCard({ book, overlayBadge, children }: BookCardProps) {
  return (
    <Link
      href={`/book/${book.id}`}
      className={styles.card}
      aria-label={`Открыть книгу «${book.title}»`}
    >
      <span className={styles.coverWrap}>
        <Cover id={book.id} title={book.title} coverUrl={book.coverUrl} />
        {overlayBadge ? <span className={styles.overlay}>{overlayBadge}</span> : null}
      </span>
      <span className={styles.body}>
        <span className={styles.title} title={book.title}>
          {book.title}
        </span>
        <span className={styles.authors} title={formatAuthors(book.authors, 99)}>
          {formatAuthors(book.authors)}
        </span>
        {book.genres.length > 0 ? (
          <span className={styles.genres}>
            {book.genres.slice(0, 3).map((genre) => (
              <span key={genre} className={styles.genre}>
                {genre}
              </span>
            ))}
          </span>
        ) : null}
        <span className={styles.meta}>
          {LANG_LABEL[book.language] ?? book.language}
          {book.pageCount ? <span className={styles.dot}>·</span> : null}
          {book.pageCount ? `${book.pageCount} стр.` : null}
        </span>
        {children ? <span className={styles.extra}>{children}</span> : null}
      </span>
    </Link>
  );
}
