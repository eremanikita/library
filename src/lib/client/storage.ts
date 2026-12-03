/**
 * localStorage-утилиты «Читальни».
 *
 * Ключи:
 *  - `chitalnya:theme`            — 'light' | 'dark'
 *  - `chitalnya:prefs`            — настройки читалки (JSON)
 *  - `chitalnya:progress:<bookId>` — позиция чтения (JSON)
 *
 * Все обращения обёрнуты в try/catch: приватный режим, переполнение
 * квоты и SSR (window нет) не должны ломать интерфейс.
 */

const PREFIX = 'chitalnya:';

export const THEME_KEY = `${PREFIX}theme`;
export const PREFS_KEY = `${PREFIX}prefs`;
export const PROGRESS_KEY_PREFIX = `${PREFIX}progress:`;

export type ThemeMode = 'light' | 'dark';

/** Тема читалки — отдельна от темы интерфейса. */
export type ReaderTheme = 'light' | 'dark' | 'paper';

export interface ReaderPrefs {
  /** размер шрифта текста, 16–24 px */
  fontSize: number;
  /** межстрочный интервал */
  lineHeight: number;
  /** тема области чтения */
  theme: ReaderTheme;
}

export const DEFAULT_PREFS: ReaderPrefs = {
  fontSize: 18,
  lineHeight: 1.7,
  theme: 'light',
};

export const MIN_FONT_SIZE = 16;
export const MAX_FONT_SIZE = 24;

export interface LocalProgress {
  page: number;
  updatedAt: number;
}

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* квота/приватный режим — молча игнорируем */
  }
}

function safeRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

/* ---------- Тема интерфейса ---------- */

export function getStoredTheme(): ThemeMode | null {
  const raw = safeGet(THEME_KEY);
  return raw === 'light' || raw === 'dark' ? raw : null;
}

export function storeTheme(theme: ThemeMode): void {
  safeSet(THEME_KEY, theme);
}

/* ---------- Настройки читалки ---------- */

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function getPrefs(): ReaderPrefs {
  const raw = safeGet(PREFS_KEY);
  if (!raw) return { ...DEFAULT_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<ReaderPrefs>;
    return {
      fontSize: clamp(
        typeof parsed.fontSize === 'number' ? parsed.fontSize : DEFAULT_PREFS.fontSize,
        MIN_FONT_SIZE,
        MAX_FONT_SIZE,
      ),
      lineHeight: clamp(
        typeof parsed.lineHeight === 'number' ? parsed.lineHeight : DEFAULT_PREFS.lineHeight,
        1.4,
        2.2,
      ),
      theme:
        parsed.theme === 'dark' || parsed.theme === 'paper' || parsed.theme === 'light'
          ? parsed.theme
          : DEFAULT_PREFS.theme,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function storePrefs(prefs: ReaderPrefs): void {
  safeSet(PREFS_KEY, JSON.stringify(prefs));
}

/* ---------- Прогресс чтения ---------- */

export function getLocalProgress(bookId: number): LocalProgress | null {
  const raw = safeGet(PROGRESS_KEY_PREFIX + bookId);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LocalProgress>;
    if (typeof parsed.page !== 'number' || parsed.page < 1) return null;
    return {
      page: Math.floor(parsed.page),
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function setLocalProgress(bookId: number, page: number): LocalProgress {
  const progress: LocalProgress = { page, updatedAt: Date.now() };
  safeSet(PROGRESS_KEY_PREFIX + bookId, JSON.stringify(progress));
  return progress;
}

export function removeLocalProgress(bookId: number): void {
  safeRemove(PROGRESS_KEY_PREFIX + bookId);
}

/** Есть ли вообще window/localStorage (для guard'ов в SSR). */
export function hasLocalStorage(): boolean {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}
