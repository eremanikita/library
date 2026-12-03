/**
 * rate-limit.ts — sliding window в памяти для ИИ-эндпоинтов.
 *
 * Ключ — IP клиента: первое значение x-forwarded-for (за nginx), иначе 'local'.
 * Лимит: env RATE_LIMIT_AI_PER_MIN (по умолчанию 30), окно 60 с.
 * При превышении вызывающий роут отвечает 429 + Retry-After.
 */
export interface RateLimitOptions {
  /** Лимит запросов в окне (по умолчанию — env RATE_LIMIT_AI_PER_MIN / 30). */
  limit?: number;
  /** Размер окна, мс (по умолчанию 60 000). */
  windowMs?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Секунды до освобождения слота (для Retry-After). */
  retryAfterSeconds: number;
}

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_LIMIT = 30;
/** Порог для чистки карты (защита от роста памяти). */
const PRUNE_THRESHOLD = 4_096;
/** Горизонт чистки: ключ без хитов за 10 минут удаляется. */
const PRUNE_HORIZON_MS = 600_000;

const hits = new Map<string, number[]>();

/** Лимит из env RATE_LIMIT_AI_PER_MIN (некорректное значение → 30). */
export function aiRateLimitFromEnv(): number {
  const raw = process.env.RATE_LIMIT_AI_PER_MIN;
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_LIMIT;
}

/** Ключ rate-limit из запроса: IP из x-forwarded-for (первое значение) | 'local'. */
export function rateLimitKey(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  const first = forwarded?.split(',')[0]?.trim();
  return first && first.length > 0 ? first : 'local';
}

/**
 * Проверка + учёт запроса в скользящем окне.
 * Допущенный запрос записывается в окно; отклонённый — нет.
 */
export function checkRateLimit(key: string, options: RateLimitOptions = {}): RateLimitResult {
  const limit = Math.max(1, Math.floor(options.limit ?? aiRateLimitFromEnv()));
  const windowMs = Math.max(1, Math.floor(options.windowMs ?? DEFAULT_WINDOW_MS));
  const now = Date.now();

  pruneExpired(now);

  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    const retryAfterMs = recent[0] + windowMs - now;
    return {
      allowed: false,
      limit,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
    };
  }

  recent.push(now);
  hits.set(key, recent);
  return { allowed: true, limit, remaining: limit - recent.length, retryAfterSeconds: 0 };
}

/** Сброс всех счётчиков (для тестов). */
export function resetRateLimits(): void {
  hits.clear();
}

function pruneExpired(now: number): void {
  if (hits.size < PRUNE_THRESHOLD) return;
  for (const [key, stamps] of hits) {
    if (stamps.every((t) => now - t >= PRUNE_HORIZON_MS)) hits.delete(key);
  }
}
