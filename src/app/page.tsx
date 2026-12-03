import { Suspense } from 'react';

import BookCardSkeleton from '@/components/BookCardSkeleton';

import { getBookStats } from './_data/library';
import CatalogView, { type CatalogStats } from './CatalogView';
import styles from './catalog.module.css';

/**
 * Главная — каталог книг. Счётчики hero считаются на сервере из SQLite,
 * интерактивная часть — клиентский CatalogView (useSearchParams
 * требует Suspense-границу).
 */

/** Форматирование «33 000» — одинаково на сервере и клиенте. */
function formatCount(value: number): string {
  return value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

export default function HomePage() {
  const dbStats = getBookStats();
  const stats: CatalogStats = {
    books: dbStats.total > 0 ? formatCount(dbStats.total) : '—',
    russian: dbStats.total > 0 ? formatCount(dbStats.ru) : '—',
    pages: dbStats.pages > 0 ? `~${formatCount(dbStats.pages)}` : '—',
    genres: dbStats.genres > 0 ? dbStats.genres : null,
  };

  return (
    <div className="container">
      <Suspense fallback={<CatalogFallback />}>
        <CatalogView stats={stats} />
      </Suspense>
    </div>
  );
}

function CatalogFallback() {
  return (
    <div aria-busy="true" aria-label="Загрузка каталога">
      <div
        className="skeleton"
        style={{ maxWidth: 480, height: 40, marginBottom: 14 }}
      />
      <div
        className="skeleton"
        style={{ maxWidth: 560, height: 16, marginBottom: 28 }}
      />
      <div className={styles.grid}>
        {Array.from({ length: 12 }, (_, i) => (
          <BookCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
