import Link from 'next/link';

import styles from './not-found.module.css';

export default function NotFound() {
  return (
    <div className={`container ${styles.wrap}`}>
      <div className={styles.code} aria-hidden="true">
        404
      </div>
      <h1 className={styles.title}>Страница не найдена</h1>
      <p className={styles.text}>
        Возможно, страница переехала или книги с таким номером нет в каталоге.
      </p>
      <div className={styles.actions}>
        <Link href="/" className="btn btn-primary">
          В каталог
        </Link>
        <Link href="/shelf" className="btn">
          Моя полка
        </Link>
      </div>
    </div>
  );
}
