/**
 * Клиентские React-хуки «Читальни» (без внешних библиотек).
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError } from './api';

export interface AsyncState<T> {
  data: T | null;
  loading: boolean;
  error: ApiError | null;
}

/**
 * SWR-подобный хук: выполняет асинхронную функцию при смене `deps`,
 * игнорирует устаревшие ответы, даёт `reload()` для повтора.
 */
export function useAsync<T>(
  fn: () => Promise<T>,
  deps: ReadonlyArray<unknown>,
): AsyncState<T> & { reload: () => void } {
  const [state, setState] = useState<AsyncState<T>>({
    data: null,
    loading: true,
    error: null,
  });
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    setState((prev) => ({ data: prev.data, loading: true, error: null }));

    const run = async () => {
      try {
        const data = await fnRef.current();
        if (!cancelled) setState({ data, loading: false, error: null });
      } catch (err) {
        if (cancelled) return;
        const error =
          err instanceof ApiError
            ? err
            : new ApiError(0, 'unknown', err instanceof Error ? err.message : 'Неизвестная ошибка');
        setState({ data: null, loading: false, error });
      }
    };

    // Лёгкая отсрочка, чтобы состояние `loading` успело отрисоваться
    // и не мигать на мгновенных ответах.
    timer = setTimeout(() => void run(), 0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

/** Возвращает значение с задержкой `delay` мс (для поиска). */
export function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debounced;
}

/** Предупреждает об устаревшей ссылке. */
export function useStableCallback<T extends (...args: never[]) => unknown>(fn: T): T {
  const ref = useRef(fn);
  ref.current = fn;
  return useCallback(((...args: Parameters<T>) => ref.current(...args)) as T, []);
}
