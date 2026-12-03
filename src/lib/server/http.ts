/**
 * http.ts — общие хелперы HTTP-ответов API.
 *
 * Без зависимости от next/server: чистые глобальные Response/Headers.
 * Работает и в route handlers, и в vitest (Node 22).
 */
import { ZodError } from 'zod';
import type { ApiErrorResponse } from '../../types';

/** Каталог/списки: публичный кэш CDN на 60 с. */
export const CACHE_LIST = 'public, s-maxage=60, stale-while-revalidate=300';
/** Детали книги и страницы читалки: контент меняется только при пересиде. */
export const CACHE_STABLE = 'public, s-maxage=300, stale-while-revalidate=600';
/** Персональные ответы (закладки, прогресс). */
export const CACHE_NO_STORE = 'no-store';

export function jsonResponse(
  data: unknown,
  opts: { status?: number; cacheControl?: string; headers?: Record<string, string> } = {},
): Response {
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8' });
  if (opts.cacheControl) headers.set('cache-control', opts.cacheControl);
  for (const [key, value] of Object.entries(opts.headers ?? {})) headers.set(key, value);
  return new Response(JSON.stringify(data), { status: opts.status ?? 200, headers });
}

/** Ошибка по контракту: { "error": "<код>", "message": "<текст>" } + статус. */
export function errorResponse(
  status: number,
  error: string,
  message: string,
  headers: Record<string, string> = {},
): Response {
  const body: ApiErrorResponse = { error, message };
  return jsonResponse(body, { status, headers });
}

/** URLSearchParams → объект; пустые значения отбрасываются (?q= → не задан). */
export function searchParamsToObject(searchParams: URLSearchParams): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of searchParams.entries()) {
    const trimmed = value.trim();
    if (trimmed !== '') out[key] = trimmed;
  }
  return out;
}

/** Первая проблема zod-валидации в человекопонятном виде. */
export function zodFirstMessage(error: ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Некорректные параметры запроса';
  const field = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
  return `${field}${issue.message}`;
}

export type JsonBodyResult =
  | { ok: true; data: unknown }
  | { ok: false; status: number; error: string; message: string };

/**
 * Тело запроса как JSON с защитой по размеру.
 * Невалидный JSON → 400 invalid_json, слишком большое тело → 413.
 */
export async function readJsonBody(req: Request, maxBytes = 8_192): Promise<JsonBodyResult> {
  let text: string;
  try {
    text = await req.text();
  } catch {
    return { ok: false, status: 400, error: 'bad_request', message: 'Не удалось прочитать тело запроса' };
  }
  if (text.length > maxBytes) {
    return { ok: false, status: 413, error: 'payload_too_large', message: 'Тело запроса слишком большое' };
  }
  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: 'invalid_json', message: 'Некорректное JSON-тело запроса' };
  }
}
