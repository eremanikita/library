/**
 * rate-limit.test.ts — скользящее окно ограничителя ИИ-поиска.
 *
 * Времена в тестах реальные, но короткие (окно 100–200 мс, общее время
 * файла < 1 с): спящий процесс не влияет на таймеры Vitest.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { aiRateLimitFromEnv, checkRateLimit, rateLimitKey, resetRateLimits } from '../src/lib/server/rate-limit';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

afterEach(() => {
  resetRateLimits();
});

describe('checkRateLimit', () => {
  it('окно limit: пропускает ровно limit запросов, дальше 429-состояние', () => {
    const key = 'k-basic';
    expect(checkRateLimit(key, { limit: 3, windowMs: 60_000 })).toMatchObject({
      allowed: true,
      limit: 3,
      remaining: 2,
    });
    expect(checkRateLimit(key, { limit: 3, windowMs: 60_000 })).toMatchObject({
      allowed: true,
      remaining: 1,
    });
    const last = checkRateLimit(key, { limit: 3, windowMs: 60_000 });
    expect(last).toMatchObject({ allowed: true, remaining: 0 });

    const denied = checkRateLimit(key, { limit: 3, windowMs: 60_000 });
    expect(denied.allowed).toBe(false);
    expect(denied.limit).toBe(3);
    expect(denied.remaining).toBe(0);
    expect(denied.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(denied.retryAfterSeconds).toBeLessThanOrEqual(60);
  });

  it('окно истекает — пропуск возобновляется', async () => {
    const key = 'k-window';
    expect(checkRateLimit(key, { limit: 1, windowMs: 100 }).allowed).toBe(true);
    expect(checkRateLimit(key, { limit: 1, windowMs: 100 }).allowed).toBe(false);
    await sleep(140);
    expect(checkRateLimit(key, { limit: 1, windowMs: 100 }).allowed).toBe(true);
  });

  it('отклонённый запрос не продлевает окно', async () => {
    const key = 'k-reject';
    expect(checkRateLimit(key, { limit: 1, windowMs: 150 }).allowed).toBe(true);
    expect(checkRateLimit(key, { limit: 1, windowMs: 150 }).allowed).toBe(false); // t≈0
    await sleep(70); // t≈70: отклонение НЕ должно попадать в окно
    expect(checkRateLimit(key, { limit: 1, windowMs: 150 }).allowed).toBe(false);
    await sleep(90); // t≈160 > 150: исходная запись истекла
    expect(checkRateLimit(key, { limit: 1, windowMs: 150 }).allowed).toBe(true);
  });

  it('ключи независимы (разные «пользователи» не блокируют друг друга)', () => {
    checkRateLimit('ip-1', { limit: 1, windowMs: 60_000 });
    expect(checkRateLimit('ip-1', { limit: 1, windowMs: 60_000 }).allowed).toBe(false);
    expect(checkRateLimit('ip-2', { limit: 1, windowMs: 60_000 }).allowed).toBe(true);
  });

  it('resetRateLimits очищает состояние', () => {
    checkRateLimit('k-reset', { limit: 1, windowMs: 60_000 });
    expect(checkRateLimit('k-reset', { limit: 1, windowMs: 60_000 }).allowed).toBe(false);
    resetRateLimits();
    expect(checkRateLimit('k-reset', { limit: 1, windowMs: 60_000 }).allowed).toBe(true);
  });

  it('после сброса limit берётся из переданных опций', () => {
    const r = checkRateLimit('k-env', { limit: 7, windowMs: 60_000 });
    expect(r.limit).toBe(7);
    expect(r.remaining).toBe(6);
  });
});

describe('aiRateLimitFromEnv', () => {
  const saved = process.env.RATE_LIMIT_AI_PER_MIN;

  afterEach(() => {
    if (saved === undefined) delete process.env.RATE_LIMIT_AI_PER_MIN;
    else process.env.RATE_LIMIT_AI_PER_MIN = saved;
  });

  it('число из env', () => {
    process.env.RATE_LIMIT_AI_PER_MIN = '5';
    expect(aiRateLimitFromEnv()).toBe(5);
  });

  it('мусор и пусто → дефолт 30', () => {
    process.env.RATE_LIMIT_AI_PER_MIN = 'abc';
    expect(aiRateLimitFromEnv()).toBe(30);
    process.env.RATE_LIMIT_AI_PER_MIN = '';
    expect(aiRateLimitFromEnv()).toBe(30);
    delete process.env.RATE_LIMIT_AI_PER_MIN;
    expect(aiRateLimitFromEnv()).toBe(30);
  });

  it('нулевые и отрицательные значения не сломают лимитер', () => {
    process.env.RATE_LIMIT_AI_PER_MIN = '0';
    expect(aiRateLimitFromEnv()).toBe(30);
    process.env.RATE_LIMIT_AI_PER_MIN = '-5';
    expect(aiRateLimitFromEnv()).toBe(30);
  });
});

describe('rateLimitKey', () => {
  it('берёт первый IP из x-forwarded-for', () => {
    const req = new Request('http://localhost/api/semantic-search', {
      headers: { 'x-forwarded-for': '203.0.113.7, 70.41.2.9' },
    });
    expect(rateLimitKey(req)).toBe('203.0.113.7');
  });

  it('одиночный x-forwarded-for', () => {
    const req = new Request('http://localhost/api/semantic-search', {
      headers: { 'x-forwarded-for': '198.51.100.23' },
    });
    expect(rateLimitKey(req)).toBe('198.51.100.23');
  });

  it('без заголовка → «local»', () => {
    const req = new Request('http://localhost/api/semantic-search');
    expect(rateLimitKey(req)).toBe('local');
  });
});
