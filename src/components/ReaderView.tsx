'use client';

/**
 * Читалка: постраничный текст, восстановление позиции
 * (max(localStorage, сервер)), прогресс-бар, навигация ←/→,
 * панель настроек (шрифт/интерлиньяж/тема читалки),
 * сохранение позиции в localStorage + на сервер (debounce 3 с).
 */

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  ApiError,
  getBookContent,
  getBookProgress,
  syncProgress,
} from '@/lib/client/api';
import {
  DEFAULT_PREFS,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  getLocalProgress,
  getPrefs,
  setLocalProgress,
  storePrefs,
  type ReaderPrefs,
  type ReaderTheme,
} from '@/lib/client/storage';
import type { ReaderPage } from '@/types';

import styles from './ReaderView.module.css';

const SYNC_DEBOUNCE_MS = 3000;

const LINE_HEIGHTS = [1.4, 1.55, 1.7, 1.85, 2];

const READER_THEMES: Array<{ value: ReaderTheme; label: string }> = [
  { value: 'light', label: 'Светлая' },
  { value: 'paper', label: 'Бумажная' },
  { value: 'dark', label: 'Тёмная' },
];

export interface ReaderViewProps {
  bookId: number;
  /** «С начала» — не восстанавливать позицию. */
  fromStart?: boolean;
}

export default function ReaderView({ bookId, fromStart = false }: ReaderViewProps) {
  const [data, setData] = useState<ReaderPage | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [prefs, setPrefs] = useState<ReaderPrefs>(DEFAULT_PREFS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showToolbar, setShowToolbar] = useState(true);

  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** страница, ожидающая синхронизации (для сброса при закрытии таба) */
  const pendingSync = useRef<number | null>(null);
  const lastScrollY = useRef(0);

  /* ---------- Настройки из localStorage ---------- */
  useEffect(() => {
    setPrefs(getPrefs());
  }, []);

  const updatePrefs = useCallback((patch: Partial<ReaderPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      storePrefs(next);
      return next;
    });
  }, []);

  /* ---------- Первичная загрузка: восстановление позиции ---------- */
  useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      let start = 1;
      if (!fromStart) {
        const local = getLocalProgress(bookId)?.page ?? 1;
        let server = 1;
        try {
          const remote = await getBookProgress(bookId);
          if (remote) server = Math.max(1, remote.page);
        } catch {
          /* сервер недоступен — используем localStorage */
        }
        start = Math.max(local, server);
      }
      if (cancelled) return;
      setPage(start);
      void loadPage(start);
    };
    void restore();
    return () => {
      cancelled = true;
      if (syncTimer.current) clearTimeout(syncTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookId, fromStart]);

  /* ---------- Загрузка страницы ---------- */
  const loadPage = useCallback(
    async (target: number) => {
      setLoading(true);
      setError(null);
      try {
        const response = await getBookContent(bookId, target);
        setData(response);
        setPage(response.page);
      } catch (err) {
        setError(
          err instanceof ApiError
            ? err
            : new ApiError(0, 'unknown', 'Не удалось загрузить страницу'),
        );
      } finally {
        setLoading(false);
      }
    },
    [bookId],
  );

  /* ---------- Синхронизация прогресса (debounce 3 с) ---------- */
  const scheduleSync = useCallback(
    (target: number) => {
      if (syncTimer.current) clearTimeout(syncTimer.current);
      pendingSync.current = target;
      syncTimer.current = setTimeout(() => {
        syncProgress(bookId, target)
          .catch(() => {
            /* сервер недоступен — позиция останется в localStorage */
          })
          .finally(() => {
            pendingSync.current = null;
          });
      }, SYNC_DEBOUNCE_MS);
    },
    [bookId],
  );

  /* ---------- Сброс позиции при закрытии/скрытии таба ----------
   * Если пользователь ушёл раньше, чем сработал debounce, —
   * отправляем PUT с keepalive, чтобы позиция не потерялась. */
  useEffect(() => {
    const flush = () => {
      const target = pendingSync.current;
      if (target == null) return;
      void fetch('/api/reading-progress', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookId, page: target }),
        keepalive: true,
      }).catch(() => {
        /* позиция сохранена в localStorage — синхронизируется позже */
      });
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [bookId]);

  /* ---------- Смена страницы ---------- */
  const goToPage = useCallback(
    (target: number | null) => {
      if (target == null || target < 1 || loading) return;
      if (data && (target === page || target > data.totalPages)) return;
      setPage(target);
      setLocalProgress(bookId, target);
      scheduleSync(target);
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      void loadPage(target);
    },
    [bookId, data, loading, page, scheduleSync, loadPage],
  );

  const goNext = useCallback(() => goToPage(data?.nextPage ?? null), [data, goToPage]);
  const goPrev = useCallback(() => goToPage(data?.prevPage ?? null), [data, goToPage]);

  /* ---------- Клавиатура ←/→ ---------- */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') {
        event.preventDefault();
        goNext();
      } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        goPrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goNext, goPrev]);

  /* ---------- Автоскрытие тулбара при прокрутке ---------- */
  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      const goingDown = y > lastScrollY.current && y > 80;
      setShowToolbar(!goingDown);
      lastScrollY.current = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const paragraphs = useMemo(
    () => (data ? data.text.split('\n\n').filter((p) => p.trim().length > 0) : []),
    [data],
  );

  const percent = data ? Math.round(data.percent) : 0;
  const notFound = error?.status === 404;

  return (
    <div className={styles.reader}>
      {/* ---------- Прогресс-бар ---------- */}
      <div
        className={`${styles.progressBar} ${showToolbar ? '' : styles.progressBarRaised}`}
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Прогресс чтения"
      >
        <div className={styles.progressFill} style={{ width: `${percent}%` }} />
      </div>

      {/* ---------- Панель управления ---------- */}
      <div
        className={`${styles.toolbar} ${showToolbar ? '' : styles.toolbarHidden}`}
      >
        <div className={`container ${styles.toolbarInner}`}>
          <Link
            href={`/book/${bookId}`}
            className={styles.toolbarBack}
            title="К странице книги"
          >
            ← {data ? data.title : 'К книге'}
          </Link>

          <div className={styles.toolbarControls}>
            <span className={styles.pageIndicator}>
              {data ? `стр. ${data.page} из ${data.totalPages}` : '…'}
            </span>
            <button
              type="button"
              className={`btn btn-sm ${styles.settingsToggle}`}
              onClick={() => setSettingsOpen((open) => !open)}
              aria-expanded={settingsOpen}
              aria-controls="reader-settings"
            >
              ⚙ Настройки
            </button>
          </div>
        </div>

        {settingsOpen ? (
          <div id="reader-settings" className={`container ${styles.settings}`}>
            <div className={styles.settingsRow}>
              <span className={styles.settingsLabel}>Шрифт</span>
              <div className={styles.stepper}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    updatePrefs({ fontSize: Math.max(MIN_FONT_SIZE, prefs.fontSize - 1) })
                  }
                  disabled={prefs.fontSize <= MIN_FONT_SIZE}
                  aria-label="Уменьшить шрифт"
                >
                  A−
                </button>
                <span className={styles.stepperValue}>{prefs.fontSize} px</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    updatePrefs({ fontSize: Math.min(MAX_FONT_SIZE, prefs.fontSize + 1) })
                  }
                  disabled={prefs.fontSize >= MAX_FONT_SIZE}
                  aria-label="Увеличить шрифт"
                >
                  A+
                </button>
              </div>
            </div>

            <div className={styles.settingsRow}>
              <span className={styles.settingsLabel}>Интерлиньяж</span>
              <div className={styles.pills}>
                {LINE_HEIGHTS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={
                      Math.abs(prefs.lineHeight - value) < 0.01
                        ? `${styles.pill} ${styles.pillActive}`
                        : styles.pill
                    }
                    onClick={() => updatePrefs({ lineHeight: value })}
                  >
                    {value.toFixed(2)}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.settingsRow}>
              <span className={styles.settingsLabel}>Тема</span>
              <div className={styles.pills}>
                {READER_THEMES.map((theme) => (
                  <button
                    key={theme.value}
                    type="button"
                    className={
                      prefs.theme === theme.value
                        ? `${styles.pill} ${styles.pillActive}`
                        : styles.pill
                    }
                    onClick={() => updatePrefs({ theme: theme.value })}
                  >
                    {theme.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* ---------- Текст ---------- */}
      <div className={`container ${styles.contentWrap}`}>
        {loading && !data ? (
          <div className={styles.loading} aria-busy="true">
            <div className={`${styles.lineSkeleton} skeleton`} />
            <div className={`${styles.lineSkeleton} skeleton`} />
            <div className={`${styles.lineSkeleton} ${styles.lineShort} skeleton`} />
            <div className={`${styles.lineSkeleton} skeleton`} />
            <div className={`${styles.lineSkeleton} ${styles.lineShort} skeleton`} />
          </div>
        ) : notFound ? (
          <div className={styles.errorBox}>
            <h1 className={styles.errorTitle}>Книга не найдена</h1>
            <p className="muted">
              Возможно, книги с номером {bookId} нет в каталоге — или текст ещё не
              загружен.
            </p>
            <Link href="/" className="btn btn-primary">
              В каталог
            </Link>
          </div>
        ) : error ? (
          <div className={styles.errorBox}>
            <h1 className={styles.errorTitle}>Не удалось открыть книгу</h1>
            <p className="muted">{error.message}</p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void loadPage(page)}
            >
              Попробовать снова
            </button>
          </div>
        ) : data ? (
          <>
            <article
              className={styles.text}
              data-reader-theme={prefs.theme}
              style={{
                fontSize: `${prefs.fontSize}px`,
                lineHeight: prefs.lineHeight,
              }}
              aria-live="polite"
            >
              {paragraphs.map((paragraph, index) => (
                <p key={`${page}-${index}`} className={styles.paragraph}>
                  {paragraph}
                </p>
              ))}
            </article>

            <nav className={styles.pager} aria-label="Навигация по страницам">
              <button
                type="button"
                className="btn"
                onClick={goPrev}
                disabled={loading || data.prevPage == null}
              >
                ← Назад
              </button>
              <span className={styles.pagerInfo}>
                стр. {data.page} из {data.totalPages} · {percent} %
              </span>
              <button
                type="button"
                className="btn btn-primary"
                onClick={goNext}
                disabled={loading || data.nextPage == null}
              >
                {data.nextPage == null ? 'Конец книги' : 'Вперёд →'}
              </button>
            </nav>

            {loading ? (
              <div className={styles.refreshIndicator} role="status">
                Загружаем страницу…
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}
