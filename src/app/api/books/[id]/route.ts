/**
 * GET /api/books/:id — BookDetail (404, если книги нет).
 */
import { getBook } from '@/lib/server/db';
import { CACHE_STABLE, errorResponse, jsonResponse } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  const bookId = Number(id);
  if (!Number.isInteger(bookId) || bookId < 1) {
    return errorResponse(400, 'invalid_id', 'Некорректный идентификатор книги');
  }

  const book = getBook(bookId);
  if (!book) {
    return errorResponse(404, 'not_found', `Книга ${id} не найдена`);
  }
  return jsonResponse(book, { cacheControl: CACHE_STABLE });
}
