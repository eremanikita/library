/**
 * GET /api/books/:id/similar?limit=6 — похожие книги (ИИ).
 *
 * Работает на предвычисленных эмбеддингах — быстро, без живого вызова сервиса.
 * Книга без эмбеддинга → 200, items: [] и note:'not_indexed' (UI показывает
 * «ещё не проиндексировано»). 404 — если книги нет; limit 1..24.
 */
import { z, ZodError } from 'zod';
import { bookExists } from '@/lib/server/db';
import { similarBooks, DEFAULT_SIMILAR_LIMIT } from '@/lib/server/ai/recommend';
import {
  CACHE_LIST,
  errorResponse,
  jsonResponse,
  searchParamsToObject,
  zodFirstMessage,
} from '@/lib/server/http';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(24).default(DEFAULT_SIMILAR_LIMIT),
});

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  const bookId = Number(id);
  if (!Number.isInteger(bookId) || bookId < 1) {
    return errorResponse(400, 'invalid_id', 'Некорректный идентификатор книги');
  }
  if (!bookExists(bookId)) {
    return errorResponse(404, 'not_found', `Книга ${id} не найдена`);
  }

  let limit: number;
  try {
    limit = querySchema.parse(searchParamsToObject(new URL(req.url).searchParams)).limit;
  } catch (err) {
    if (err instanceof ZodError) {
      return errorResponse(400, 'bad_request', zodFirstMessage(err));
    }
    throw err;
  }

  return jsonResponse(similarBooks(bookId, limit), { cacheControl: CACHE_LIST });
}
