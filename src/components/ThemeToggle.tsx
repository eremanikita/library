'use client';

/**
 * Переключатель темы (светлая/тёмная).
 * Хранит выбор в localStorage `chitalnya:theme`,
 * применяет через data-theme на <html>.
 */

import { useCallback, useEffect, useState } from 'react';

import { getStoredTheme, storeTheme, type ThemeMode } from '@/lib/client/storage';

import styles from './ThemeToggle.module.css';

function effectiveTheme(): ThemeMode {
  if (typeof document === 'undefined') return 'light';
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark' || attr === 'light') return attr;
  return 'light';
}

export default function ThemeToggle() {
  const [theme, setTheme] = useState<ThemeMode | null>(null);

  useEffect(() => {
    // После маунта: тема уже применена инлайн-скриптом в <head>.
    setTheme(effectiveTheme());
  }, []);

  const toggle = useCallback(() => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    storeTheme(next);
    setTheme(next);
  }, [theme]);

  const isDark = theme === 'dark';

  return (
    <button
      type="button"
      className={styles.toggle}
      onClick={toggle}
      aria-label={isDark ? 'Включить светлую тему' : 'Включить тёмную тему'}
      title={isDark ? 'Светлая тема' : 'Тёмная тема'}
    >
      {/* Солнце / луна — простые инлайновые иконки */}
      <svg
        className={styles.icon}
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        aria-hidden="true"
      >
        {isDark ? (
          <>
            <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
          </>
        ) : (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </>
        )}
      </svg>
      <span className={styles.label}>{isDark ? 'Тёмная' : 'Светлая'}</span>
    </button>
  );
}
