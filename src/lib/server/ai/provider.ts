/**
 * provider.ts — единый интерфейс эмбеддингов «Читальни».
 *
 * - HttpEmbeddingProvider: POST {EMBEDDINGS_URL}/embed, таймаут
 *   EMBEDDINGS_TIMEOUT_MS (10 с), 1 повтор; любые ошибки → EmbeddingUnavailableError.
 * - StubEmbeddingProvider: детерминированная заглушка для разработки —
 *   384-мерный bag-of-words (слово → индекс по хэшу, TF-вес, L2-нормировка),
 *   model='stub-hash-v1', без сети.
 *
 * Выбор: env EMBEDDINGS_PROVIDER = http|stub (по умолчанию http).
 * Прямые вызовы Python-сервиса из другого кода запрещены — только через провайдер.
 */

export interface EmbeddingVector {
  vectors: number[][];
  model: string;
  dim: number;
}

export interface EmbeddingProvider {
  /** 'embeddings' — HTTP-сервис, 'stub' — заглушка (см. AiMeta.provider). */
  readonly name: 'embeddings' | 'stub';
  embed(texts: string[], kind: 'query' | 'passage'): Promise<EmbeddingVector>;
}

/** Сервис эмбеддингов недоступен (таймаут/сеть/5xx/кривой ответ). */
export class EmbeddingUnavailableError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'EmbeddingUnavailableError';
  }
}

/* ---------- конфигурация HTTP-провайдера ---------- */

export interface HttpProviderConfig {
  url: string;
  timeoutMs: number;
}

/** Базовый URL сервиса и таймаут из env (значения по умолчанию — по контракту). */
export function httpProviderConfig(): HttpProviderConfig {
  const url = (process.env.EMBEDDINGS_URL || 'http://127.0.0.1:8001').trim().replace(/\/+$/, '');
  const rawTimeout = Number(process.env.EMBEDDINGS_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(rawTimeout) && rawTimeout > 0 ? Math.floor(rawTimeout) : 10_000;
  return { url, timeoutMs };
}

/* ---------- HTTP-провайдер ---------- */

function validateEmbedResponse(data: unknown, expectedCount: number): EmbeddingVector {
  if (typeof data !== 'object' || data === null) {
    throw new Error('ответ не является объектом');
  }
  const { vectors, model, dim } = data as { vectors?: unknown; model?: unknown; dim?: unknown };
  if (!Array.isArray(vectors) || vectors.length !== expectedCount) {
    throw new Error(`ожидалось ${expectedCount} векторов, получено ${Array.isArray(vectors) ? vectors.length : 'не массив'}`);
  }
  const first = vectors[0];
  if (!Array.isArray(first)) {
    throw new Error('вектор не является массивом');
  }
  const d = typeof dim === 'number' && dim > 0 ? Math.floor(dim) : first.length;
  const out: number[][] = [];
  for (const v of vectors) {
    if (!Array.isArray(v) || v.length !== d) {
      throw new Error('размерность вектора не совпадает с dim');
    }
    const nums = v.map((x) => {
      if (typeof x !== 'number' || !Number.isFinite(x)) {
        throw new Error('в векторе нечисловое значение');
      }
      return x;
    });
    out.push(nums);
  }
  if (typeof model !== 'string' || model.length === 0) {
    throw new Error('в ответе нет model');
  }
  return { vectors: out, model, dim: d };
}

export class HttpEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'embeddings' as const;
  private readonly url: string;
  private readonly timeoutMs: number;

  constructor(config: HttpProviderConfig = httpProviderConfig()) {
    this.url = config.url.replace(/\/+$/, '');
    this.timeoutMs = Math.max(1, Math.floor(config.timeoutMs));
  }

  async embed(texts: string[], kind: 'query' | 'passage'): Promise<EmbeddingVector> {
    if (texts.length === 0) return { vectors: [], model: '', dim: 0 };
    let lastError: unknown = null;
    // 1 повтор: сервис может подниматься/перегружаться
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        return await this.embedOnce(texts, kind);
      } catch (err) {
        lastError = err;
      }
    }
    throw new EmbeddingUnavailableError(`Сервис эмбеддингов недоступен: ${this.url}/embed`, {
      cause: lastError,
    });
  }

  private async embedOnce(texts: string[], kind: 'query' | 'passage'): Promise<EmbeddingVector> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(`${this.url}/embed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ texts, kind }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: unknown = await res.json();
      return validateEmbedResponse(data, texts.length);
    } finally {
      clearTimeout(timer);
    }
  }
}

/* ---------- Заглушка для разработки ---------- */

export const STUB_DIM = 384;
export const STUB_MODEL = 'stub-hash-v1';

/** FNV-1a: детерминированный хэш слова → индекс bag-of-words. */
function hashWord(word: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < word.length; i++) {
    h ^= word.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export class StubEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'stub' as const;
  readonly model = STUB_MODEL;

  async embed(texts: string[], _kind: 'query' | 'passage'): Promise<EmbeddingVector> {
    return { vectors: texts.map((t) => this.embedOne(t)), model: this.model, dim: STUB_DIM };
  }

  private embedOne(text: string): number[] {
    const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
    const counts = new Float64Array(STUB_DIM);
    for (const w of words) counts[hashWord(w) % STUB_DIM] += 1;

    const vec = new Array<number>(STUB_DIM).fill(0);
    let norm = 0;
    for (let i = 0; i < STUB_DIM; i++) {
      if (counts[i] > 0) {
        // сублинейный TF: повтор слова не должен задавить остальные
        vec[i] = 1 + Math.log(counts[i]);
        norm += vec[i] * vec[i];
      }
    }
    norm = Math.sqrt(norm);
    if (norm > 0) {
      for (let i = 0; i < STUB_DIM; i++) vec[i] /= norm;
    }
    return vec;
  }
}

/* ---------- выбор провайдера ---------- */

let providerInstance: EmbeddingProvider | null = null;

/** Текущий провайдер: env EMBEDDINGS_PROVIDER (http|stub), по умолчанию http. */
export function getProvider(): EmbeddingProvider {
  if (providerInstance) return providerInstance;
  const configured = process.env.EMBEDDINGS_PROVIDER?.trim().toLowerCase();
  providerInstance = configured === 'stub' ? new StubEmbeddingProvider() : new HttpEmbeddingProvider();
  return providerInstance;
}

/** Сброс закэшированного провайдера (для тестов и смены env). */
export function resetProvider(): void {
  providerInstance = null;
}
