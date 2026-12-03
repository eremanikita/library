'use client';

/**
 * Пагинация каталога: ←/→ + номера страниц с многоточиями.
 */

import styles from './Pagination.module.css';

export interface PaginationProps {
  page: number;
  pages: number;
  onPage: (page: number) => void;
  /** подпись (например «страница из N») */
  label?: string;
}

function pageWindow(page: number, pages: number): Array<number | 'gap'> {
  if (pages <= 7) {
    return Array.from({ length: pages }, (_, i) => i + 1);
  }
  const result = new Set<number>([1, 2, pages - 1, pages, page - 1, page, page + 1]);
  const sorted = [...result].filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b);

  const out: Array<number | 'gap'> = [];
  let prev = 0;
  for (const p of sorted) {
    if (p - prev > 1) out.push('gap');
    out.push(p);
    prev = p;
  }
  return out;
}

export default function Pagination({ page, pages, onPage, label }: PaginationProps) {
  if (pages <= 1) return null;

  const items = pageWindow(page, pages);

  return (
    <nav className={styles.pagination} aria-label="Пагинация">
      <button
        type="button"
        className={`btn btn-sm ${styles.arrow}`}
        onClick={() => onPage(Math.max(1, page - 1))}
        disabled={page <= 1}
        aria-label="Предыдущая страница"
      >
        ←
      </button>

      <ul className={styles.pages}>
        {items.map((item, i) =>
          item === 'gap' ? (
            <li key={`gap-${i}`} className={styles.gap} aria-hidden="true">
              …
            </li>
          ) : (
            <li key={item}>
              <button
                type="button"
                className={item === page ? `${styles.page} ${styles.pageActive}` : styles.page}
                onClick={() => onPage(item)}
                aria-current={item === page ? 'page' : undefined}
                aria-label={`Страница ${item}`}
              >
                {item}
              </button>
            </li>
          ),
        )}
      </ul>

      <button
        type="button"
        className={`btn btn-sm ${styles.arrow}`}
        onClick={() => onPage(Math.min(pages, page + 1))}
        disabled={page >= pages}
        aria-label="Следующая страница"
      >
        →
      </button>

      {label ? (
        <span className={styles.label}>{label}</span>
      ) : null}
    </nav>
  );
}
