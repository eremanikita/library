/**
 * token.ts — анонимная идентификация читателя по cookie `reader_token`.
 *
 * Токен — uuid; создаётся при первом обращении к /api/bookmarks* и
 * /api/reading-progress (в т.ч. GET — чтобы «полка» работала до первой
 * мутации). Cookie: httpOnly, sameSite=lax, path=/, maxAge 180 дней.
 * Выставляется идемпотентно в каждый ответ этих роутов.
 */
import { randomUUID } from 'node:crypto';

export const READER_TOKEN_COOKIE = 'reader_token';
/** 180 дней в секундах. */
export const READER_TOKEN_MAX_AGE = 180 * 24 * 60 * 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ReaderToken {
  value: string;
  /** true — токен только что сгенерирован (новый пользователь). */
  isNew: boolean;
}

/** Значение cookie из заголовка cookie (простой разбор, без зависимостей). */
function cookieValue(cookieHeader: string, name: string): string | null {
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      return part.slice(eq + 1).trim();
    }
  }
  return null;
}

/**
 * Токен из запроса; если cookie нет или значение не uuid — генерируется новый.
 */
export function readReaderToken(req: Request): ReaderToken {
  const header = req.headers.get('cookie');
  const existing = header ? cookieValue(header, READER_TOKEN_COOKIE) : null;
  if (existing && UUID_RE.test(existing)) {
    return { value: existing, isNew: false };
  }
  return { value: randomUUID(), isNew: true };
}

/** Добавляет Set-Cookie в ответ (повторная установка того же значения безвредна). */
export function setReaderTokenCookie(res: Response, token: ReaderToken): void {
  res.headers.append(
    'set-cookie',
    `${READER_TOKEN_COOKIE}=${token.value}; Max-Age=${READER_TOKEN_MAX_AGE}; Path=/; HttpOnly; SameSite=Lax`,
  );
}
