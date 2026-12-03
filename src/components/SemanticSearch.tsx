'use client';

/**
 * Блок «Поиск по смыслу»: живой POST /api/semantic-search.
 * Обрабатывает деградацию ИИ (жёлтый баннер) и rate-limit (429/503).
 */

import { useCallback, useState } from 'react';

import BookCard from './BookCard';
import BookCardSkeleton from './BookCardSkeleton';
import { ApiError, matchToCard, semanticSearch } from '@/lib/client/api';
import type { MatchItem } from '@/types';

import styles from './SemanticSearch.module.css';

interface Result {
  items: MatchItem[];
  degraded: boolean;
  message?: string;
  tookMs: number;
  provider: string;
}

/** Скор приходит как 0..1; на всякий случай приводим к проценту. */
function scorePercent(score: number): number {
  const value = score > 0 && score <= 1 ? score * 100 : score;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export default function SemanticSearch() {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const submit = useCallback(
    async (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      if (!trimmed || loading) return;

      setLoading(true);
      setError(null);
      try {
        const response = await semanticSearch(trimmed);
        setResult({
          items: response.items,
          degraded: response.degraded,
          message: response.message,
          tookMs: response.tookMs,
          provider: response.provider,
        });
      } catch (err) {
        setResult(null);
        setError(
          err instanceof ApiError
            ? err
            : new ApiError(0, 'unknown', 'Не удалось выполнить поиск'),
        );
      } finally {
        setLoading(false);
      }
    },
    [loading],
  );

  return (
    <section className={styles.section} aria-label="Поиск по смыслу">
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          void submit(query);
        }}
      >
        <input
          className={`input ${styles.input}`}
          type="search"
          value={query}
          maxLength={300}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Например: одиночество и море, или приключения детей в Англии…"
          aria-label="Запрос для поиска по смыслу"
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={loading || query.trim().length === 0}
        >
          {loading ? 'Ищем…' : 'Искать по смыслу'}
        </button>
      </form>
      <p className={styles.hint}>
        Опишите тему, настроение или сюжет — ИИ подберёт книги по смыслу, а не по словам
        в названии.
      </p>

      {error ? (
        <div className="banner banner-warn" role="alert">
          <span className="banner-icon" aria-hidden="true">⏳</span>
          <div>
            {error.isRateLimited ? (
              <>
                <strong>Слишком много запросов к ИИ-сервису.</strong> Подождите около
                минуты и попробуйте снова.
              </>
            ) : (
              <>
                <strong>Поиск по смыслу недоступен.</strong> {error.message}
              </>
            )}
          </div>
        </div>
      ) : null}

      {result?.degraded ? (
        <div className="banner banner-warn" role="status">
          <span className="banner-icon" aria-hidden="true">⚠️</span>
          <div>
            <strong>ИИ-сервис недоступен — ищите по названию.</strong>{' '}
            {result.message ?? 'Семантический поиск временно работает без модели.'}
          </div>
        </div>
      ) : null}

      {loading ? (
        <div className={styles.grid} aria-busy="true" aria-label="Загрузка результатов">
          {Array.from({ length: 6 }, (_, i) => (
            <BookCardSkeleton key={i} />
          ))}
        </div>
      ) : null}

      {!loading && result && result.items.length > 0 ? (
        <>
          <div className={styles.meta}>
            {result.degraded ? 'Найдено без модели' : 'Найдено по смыслу'} ·{' '}
            {result.items.length}{' '}
            {result.items.length === 1 ? 'книга' : result.items.length < 5 ? 'книги' : 'книг'}{' '}
            за {Math.max(1, Math.round(result.tookMs / 100) / 10)} с
          </div>
          <div className={styles.grid}>
            {result.items.map((item) => (
              <BookCard
                key={item.id}
                book={matchToCard(item)}
                overlayBadge={
                  <span className={`badge badge-accent ${styles.score}`}>
                    {scorePercent(item.score)} %
                  </span>
                }
              >
                {item.excerpt ? <span className={styles.excerpt}>{item.excerpt}</span> : null}
              </BookCard>
            ))}
          </div>
        </>
      ) : null}

      {!loading && result && !result.degraded && result.items.length === 0 && !error ? (
        <div className={styles.empty}>
          По запросу ничего не нашлось. Попробуйте описать тему другими словами или
          воспользуйтесь обычным поиском по названию.
        </div>
      ) : null}
    </section>
  );
}
