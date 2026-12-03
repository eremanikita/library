/**
 * GET /api/bookmarks  — закладки анонимного пользователя (по cookie reader_token).
 * POST /api/bookmarks { bookId } — поставить закладку (идемпотентно).
 *
 * Cookie reader_token выставляется в любой ответ (в т.ч. GET и ошибки),
 * httpOnly/sameSite=lax/path=/, maxAge 180 дней — «полка» работает до первой мутации.
 * Ответы персональные: no-store.
 */
import { z, ZodError } from 'zod';
import { addBookmark, listBookmarks } from '@/lib/server/db';
import {
  CACHE_NO_STORE,
  errorResponse,
  jsonResponse,
  readJsonBody,
  zodFirstMessage,
} from '@/lib/server/http';
import { readReaderToken, setReaderTokenCookie } from '@/lib/server/token';

export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const token = readReaderToken(req);
  const res = jsonResponse(listBookmarks(token.value), { cacheControl: CACHE_NO_STORE });
  setReaderTokenCookie(res, token);
  return res;
}

const bodySchema = z.object({
  bookId: z.coerce.number().int().min(1, 'bookId должен быть положительным целым').max(1_000_000_000),
});

export async function POST(req: Request): Promise<Response> {
  const token = readReaderToken(req);

  const body = await readJsonBody(req);
  if (!body.ok) {
    const res = errorResponse(body.status, body.error, body.message);
    setReaderTokenCookie(res, token);
    return res;
  }

  let parsed: z.infer<typeof bodySchema>;
  try {
    parsed = bodySchema.parse(body.data);
  } catch (err) {
    if (err instanceof ZodError) {
      const res = errorResponse(400, 'bad_request', zodFirstMessage(err));
      setReaderTokenCookie(res, token);
      return res;
    }
    throw err;
  }

  const result = addBookmark(token.value, parsed.bookId);
  if (!result.ok) {
    const res = errorResponse(404, 'not_found', 'Книга не найдена');
    setReaderTokenCookie(res, token);
    return res;
  }

  const res = jsonResponse(
    { ok: true, bookId: parsed.bookId, created: result.changed },
    { cacheControl: CACHE_NO_STORE },
  );
  setReaderTokenCookie(res, token);
  return res;
}
