/**
 * GET /api/books/:id/content?page=N — страница читалки (ReaderPage).
 *
 * page по умолчанию 1; вне диапазона 1..totalPages → 400
 * (книга не найдена → 404). Текст вырезается по page_offsets.
 */
import { z, ZodError } from 'zod';
import { getReaderPage } from '@/lib/server/db';
import {
  CACHE_STABLE,
  errorResponse,
  jsonResponse,
  searchParamsToObject,
  zodFirstMessage,
} from '@/lib/server/http';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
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

  let page: number;
  try {
    page = querySchema.parse(searchParamsToObject(new URL(req.url).searchParams)).page;
  } catch (err) {
    if (err instanceof ZodError) {
      return errorResponse(400, 'bad_request', zodFirstMessage(err));
    }
    throw err;
  }

  const result = getReaderPage(bookId, page);
  if (result.ok) {
    return jsonResponse(result.data, { cacheControl: CACHE_STABLE });
  }
  if (result.reason === 'not_found') {
    return errorResponse(404, 'not_found', `Книга ${id} не найдена`);
  }
  return errorResponse(
    400,
    'page_out_of_range',
    `Страница ${page} вне диапазона 1–${result.totalPages}`,
  );
}
