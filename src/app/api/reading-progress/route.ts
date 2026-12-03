/**
 * GET /api/reading-progress — позиции чтения пользователя (по cookie reader_token).
 * PUT /api/reading-progress { bookId, page } — сохранить позицию (upsert).
 *
 * Ответы персональные: no-store; cookie выставляется на любое обращение.
 */
import { z, ZodError } from 'zod';
import { getProgress, setProgress } from '@/lib/server/db';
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
  const res = jsonResponse(getProgress(token.value), { cacheControl: CACHE_NO_STORE });
  setReaderTokenCookie(res, token);
  return res;
}

const bodySchema = z.object({
  bookId: z.coerce.number().int().min(1, 'bookId должен быть положительным целым').max(1_000_000_000),
  page: z.coerce.number().int().min(1, 'Страница должна быть ≥ 1').max(1_000_000),
});

export async function PUT(req: Request): Promise<Response> {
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

  const result = setProgress(token.value, parsed.bookId, parsed.page);
  if (!result.ok && result.reason === 'book_not_found') {
    const res = errorResponse(404, 'not_found', 'Книга не найдена');
    setReaderTokenCookie(res, token);
    return res;
  }
  if (!result.ok && result.reason === 'page_out_of_range') {
    const res = errorResponse(
      400,
      'page_out_of_range',
      `Страница ${parsed.page} вне диапазона 1–${result.totalPages}`,
    );
    setReaderTokenCookie(res, token);
    return res;
  }

  const res = jsonResponse(
    { ok: true, bookId: parsed.bookId, page: parsed.page },
    { cacheControl: CACHE_NO_STORE },
  );
  setReaderTokenCookie(res, token);
  return res;
}
