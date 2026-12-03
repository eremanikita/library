'use client';

/**
 * Шапка сайта: логотип «Читальня», навигация, переключатель темы.
 */

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import ThemeToggle from './ThemeToggle';
import styles from './Header.module.css';

const NAV = [
  { href: '/', label: 'Каталог', match: (p: string) => p === '/' },
  { href: '/shelf', label: 'Моя полка', match: (p: string) => p.startsWith('/shelf') },
  { href: '/about', label: 'О проекте', match: (p: string) => p.startsWith('/about') },
];

export default function Header() {
  const pathname = usePathname() ?? '/';

  return (
    <header className={styles.header}>
      <div className={`container ${styles.inner}`}>
        <Link href="/" className={styles.logo} aria-label="Читальня — на главную">
          <span className={styles.logoMark} aria-hidden="true">
            {/* стилизованная раскрытая книга */}
            <svg viewBox="0 0 32 32" width="28" height="28" fill="none" aria-hidden="true">
              <path
                d="M16 7.5c-3-2.2-6.8-2.7-11-1.8v17.4c4.2-.9 8-.4 11 1.8 3-2.2 6.8-2.7 11-1.8V5.7c-4.2-.9-8-.4-11 1.8z"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinejoin="round"
              />
              <path d="M16 7.5v17.4" stroke="currentColor" strokeWidth="1.7" />
            </svg>
          </span>
          <span className={styles.logoText}>
            <span className={styles.logoTitle}>Читальня</span>
            <span className={styles.logoSubtitle}>библиотека общественного достояния</span>
          </span>
        </Link>

        <nav className={styles.nav} aria-label="Основная навигация">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={item.match(pathname) ? `${styles.link} ${styles.linkActive}` : styles.link}
              aria-current={item.match(pathname) ? 'page' : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <ThemeToggle />
      </div>
    </header>
  );
}
