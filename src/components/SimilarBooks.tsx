'use client';

/**
 * Блок «Похожие книги»: GET /api/books/:id/similar?limit=6.
 * Скелетон из 6 карточек, бейдж режима ИИ (по смыслу / без модели),
 * жёлтый баннер при деградации, подпись сходства в процентах.
 */

import BookCard from './BookCard';
import BookCardSkeleton from './BookCardSkeleton';
import { getSimilar, matchToCard } from '@/lib/client/api';
import { useAsync } from '@/lib/client/hooks';
import type { SimilarResponse } from '@/types';

import styles from './SimilarBooks.module.css';

export interface SimilarBooksProps {
  bookId: number;
  limit?: number;
}

const PROVIDER_LABEL: Record<string, string> = {
  embeddings: 'по смыслу',
  stub: 'без модели',
};

/** Скор 0..1 → проценты. */
function scorePercent(score: number): number {
  const value = score > 0 && score <= 1 ? score * 100 : score;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export default function SimilarBooks({ bookId, limit = 6 }: SimilarBooksProps) {
  const { data, loading, error, reload } = useAsync<SimilarResponse>(
    () => getSimilar(bookId, limit),
    [bookId, limit],
  );

  const provider = data?.provider ?? null;

  return (
    <section className={styles.section} aria-labelledby="similar-heading">
      <div className={styles.headingRow}>
        <h2 id="similar-heading" className={styles.heading}>
          Похожие книги
        </h2>
        {provider ? (
          <span className={`badge ${data?.degraded ? '' : 'badge-accent'}`}>
            {PROVIDER_LABEL[provider] ?? provider}
          </span>
        ) : null}
      </div>

      {loading && !data ? (
        <div className={styles.grid} aria-busy="true" aria-label="Загрузка похожих книг">
          {Array.from({ length: limit }, (_, i) => (
            <BookCardSkeleton key={i} />
          ))}
        </div>
      ) : null}

      {error ? (
        <div className="banner banner-warn" role="status">
          <span className="banner-icon" aria-hidden="true">⚠️</span>
          <div>
            Похожие книги сейчас недоступны ({error.message}).
            <button
              type="button"
              className={`btn btn-sm ${styles.retry}`}
              onClick={reload}
            >
              Повторить
            </button>
          </div>
        </div>
      ) : null}

      {data?.degraded ? (
        <div className="banner banner-warn" role="status">
          <span className="banner-icon" aria-hidden="true">⚠️</span>
          <div>
            <strong>ИИ-сервис недоступен — похожие книги подобраны без модели.</strong>{' '}
            {data.message ?? 'Попробуйте обновить страницу позже.'}
          </div>
        </div>
      ) : null}

      {data && data.items.length > 0 ? (
        <div
          className={loading ? `${styles.grid} ${styles.gridDim}` : styles.grid}
          aria-busy={loading || undefined}
        >
          {data.items.map((item) => (
            <BookCard
              key={item.id}
              book={matchToCard(item)}
              overlayBadge={
                <span className={`badge badge-accent ${styles.score}`}>
                  {scorePercent(item.score)} %
                </span>
              }
            />
          ))}
        </div>
      ) : null}

      {data && !data.degraded && data.items.length === 0 && !error ? (
        <p className={styles.empty}>Похожих книг пока не найдено.</p>
      ) : null}
    </section>
  );
}
