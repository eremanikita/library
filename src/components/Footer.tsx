/**
 * Подвал сайта.
 */

import Link from 'next/link';

import styles from './Footer.module.css';

export default function Footer() {
  return (
    <footer className={styles.footer}>
      <div className={`container ${styles.inner}`}>
        <p className={styles.about}>
          <span className={styles.name}>Читальня</span> — электронная библиотека книг из
          общественного достояния. Курсовой проект по курсу «Интернет-программирование»,
          тема 13.
        </p>
        <p className={styles.sources}>
          Источники данных:{' '}
          <a href="https://www.gutenberg.org" rel="noopener noreferrer" target="_blank">
            Project Gutenberg
          </a>
          {' · '}
          <a
            href="https://aleph.gutenberg.org"
            rel="noopener noreferrer"
            target="_blank"
          >
            зеркало aleph
          </a>
          . Все книги — Public Domain.
        </p>
        <nav className={styles.links} aria-label="Навигация в подвале">
          <Link href="/">Каталог</Link>
          <Link href="/shelf">Моя полка</Link>
          <Link href="/about">О проекте</Link>
        </nav>
      </div>
    </footer>
  );
}
