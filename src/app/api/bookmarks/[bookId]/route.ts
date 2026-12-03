/**
 * DELETE /api/bookmarks/:bookId — снять закладку (идемпотентно:
 * ответ 200 и removed:false, если закладки уже не было).
 */
import { bookExists, removeBookmark } from '@/lib/server/db';
import { CACHE_NO_STORE, errorResponse, jsonResponse } from '@/lib/server/http';
import { readReaderToken, setReaderTokenCookie } from '@/lib/server/token';

export const dynamic = 'force-dynamic';

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ bookId: string }> },
): Promise<Response> {
  const { bookId: raw } = await params;
  const bookId = Number(raw);
  const token = readReaderToken(req);

  if (!Number.isInteger(bookId) || bookId < 1) {
    const res = errorResponse(400, 'invalid_id', 'Некорректный идентификатор книги');
    setReaderTokenCookie(res, token);
    return res;
  }

  if (!bookExists(bookId)) {
    const res = errorResponse(404, 'not_found', 'Книга не найдена');
    setReaderTokenCookie(res, token);
    return res;
  }

  const removed = removeBookmark(token.value, bookId);
  const res = jsonResponse({ ok: true, bookId, removed }, { cacheControl: CACHE_NO_STORE });
  setReaderTokenCookie(res, token);
  return res;
}
