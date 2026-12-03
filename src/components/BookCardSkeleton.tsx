/**
 * Скелетон карточки книги — показывается во время загрузки каталога,
 * поиска по смыслу, похожих книг.
 */

import styles from './BookCardSkeleton.module.css';

export default function BookCardSkeleton() {
  return (
    <div className={styles.card} aria-hidden="true">
      <div className={`${styles.cover} skeleton`} />
      <div className={`${styles.line} ${styles.title}`} />
      <div className={`${styles.line} ${styles.short}`} />
      <div className={styles.chips}>
        <div className={styles.chip} />
        <div className={styles.chip} />
      </div>
      <div className={`${styles.line} ${styles.tiny}`} />
    </div>
  );
}
