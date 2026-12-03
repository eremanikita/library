/**
 * GET /api/books — каталог: поиск/фильтры/сортировка/пагинация.
 *
 * Параметры (все необязательные): q, lang=ru|en, genre, sort=popular|title,
 * page (≥1), limit (1..48, по умолчанию 24). Ответ — BooksListResponse,
 * включая genres — уникальные жанры всей библиотеки для фильтра UI.
 */
import { z, ZodError } from 'zod';
import { listBooks } from '@/lib/server/db';
import {
  CACHE_LIST,
  errorResponse,
  jsonResponse,
  searchParamsToObject,
  zodFirstMessage,
} from '@/lib/server/http';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  q: z.string().trim().min(1).max(200).optional(),
  lang: z.enum(['ru', 'en']).optional(),
  genre: z.string().trim().min(1).max(80).optional(),
  sort: z.enum(['popular', 'title']).default('popular'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  limit: z.coerce.number().int().min(1).max(48).default(24),
});

export async function GET(req: Request): Promise<Response> {
  let query: z.infer<typeof querySchema>;
  try {
    query = querySchema.parse(searchParamsToObject(new URL(req.url).searchParams));
  } catch (err) {
    if (err instanceof ZodError) {
      return errorResponse(400, 'bad_request', zodFirstMessage(err));
    }
    throw err;
  }

  return jsonResponse(listBooks(query), { cacheControl: CACHE_LIST });
}
