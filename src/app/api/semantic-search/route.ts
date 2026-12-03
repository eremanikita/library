/**
 * POST /api/semantic-search { "query": "..." } — семантический поиск (ИИ).
 *
 * - rate-limit: 30 запросов/мин/IP (env RATE_LIMIT_AI_PER_MIN), скользящее окно;
 *   превышение → 429 + Retry-After.
 * - query: непустая строка ≤ 300 символов (zod) → 400 при нарушении.
 * - Недоступность сервиса эмбеддингов → 200 c degraded:true и сообщением
 *   «ИИ-сервис недоступен, попробуйте позже» (основной сценарий жив).
 * - Ответ: SemanticSearchResponse, tookMs — время обработки запроса.
 * - ?limit=1..24 (по умолчанию 12) — размер выдачи.
 */
import { z, ZodError } from 'zod';
import { checkRateLimit, rateLimitKey } from '@/lib/server/rate-limit';
import { semanticSearch, DEFAULT_SEARCH_LIMIT } from '@/lib/server/ai/recommend';
import type { SemanticSearchResponse } from '@/types';
import {
  CACHE_NO_STORE,
  errorResponse,
  jsonResponse,
  readJsonBody,
  searchParamsToObject,
  zodFirstMessage,
} from '@/lib/server/http';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  query: z
    .string()
    .trim()
    .min(1, 'Запрос не может быть пустым')
    .max(300, 'Запрос длиннее 300 символов'),
});

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(24).default(DEFAULT_SEARCH_LIMIT),
});

export async function POST(req: Request): Promise<Response> {
  const rate = checkRateLimit(rateLimitKey(req));
  if (!rate.allowed) {
    return errorResponse(
      429,
      'rate_limited',
      'Слишком много запросов к ИИ-поиску, подождите немного и попробуйте снова',
      { 'retry-after': String(rate.retryAfterSeconds) },
    );
  }

  const body = await readJsonBody(req);
  if (!body.ok) return errorResponse(body.status, body.error, body.message);

  let query: string;
  try {
    query = bodySchema.parse(body.data).query;
  } catch (err) {
    if (err instanceof ZodError) {
      return errorResponse(400, 'bad_request', zodFirstMessage(err));
    }
    throw err;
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

  const startedAt = Date.now();
  const result = await semanticSearch(query, limit);
  const payload: SemanticSearchResponse = { ...result, tookMs: Date.now() - startedAt };

  return jsonResponse(payload, { cacheControl: CACHE_NO_STORE });
}
