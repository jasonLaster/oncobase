import { Tiktoken } from "js-tiktoken/lite";
import cl100k_base from "js-tiktoken/ranks/cl100k_base";

// text-embedding-3-* caps each input at 8192 tokens. Stay safely under that
// for the input itself plus any tokenizer drift between js-tiktoken and
// OpenAI's server.
export const EMBEDDING_MAX_TOKENS = 7_500;
const CODE_BLOCK_MAX_CHARS = 2_000;

let encoder: Tiktoken | null = null;
function getEncoder() {
  if (!encoder) encoder = new Tiktoken(cl100k_base);
  return encoder;
}

/**
 * Strip embedding-irrelevant noise. The full markdown still goes to the
 * publish pipeline — only the embedding input is cleaned. The big offender
 * is base64-encoded inline images, where each char is ~1 token.
 */
export function prepareForEmbedding(text: string): string {
  return text
    .replace(/data:[^)\s"']+/g, "[inline-asset]")
    .replace(/<svg[\s\S]*?<\/svg>/gi, "[svg]")
    .replace(/```[\s\S]*?```/g, (block) =>
      block.length > CODE_BLOCK_MAX_CHARS
        ? "```\n[code block omitted]\n```"
        : block,
    );
}

export function countEmbeddingTokens(text: string): number {
  return getEncoder().encode(prepareForEmbedding(text)).length;
}

export function chunkByTokens(text: string, maxTokens = EMBEDDING_MAX_TOKENS): string[] {
  const enc = getEncoder();
  const tokens = enc.encode(text);
  if (tokens.length <= maxTokens) return [text];
  const chunks: string[] = [];
  for (let i = 0; i < tokens.length; i += maxTokens) {
    chunks.push(enc.decode(tokens.slice(i, i + maxTokens)));
  }
  return chunks;
}

function meanPool(vectors: number[][]): number[] {
  const dim = vectors[0].length;
  const sum = new Array<number>(dim).fill(0);
  for (const vector of vectors) {
    for (let i = 0; i < dim; i++) sum[i] += vector[i];
  }
  for (let i = 0; i < dim; i++) sum[i] /= vectors.length;
  let mag = 0;
  for (const value of sum) mag += value * value;
  mag = Math.sqrt(mag) || 1;
  return sum.map((value) => value / mag);
}

/**
 * Adapter callable supplied by the host. Receives one or more
 * pre-chunked, prepared text inputs and returns one embedding vector per
 * input. The host owns the OpenAI / Vercel AI Gateway client and is
 * responsible for picking the embedding model.
 */
export type EmbeddingsCreate = (input: string | string[]) => Promise<number[][]>;

/**
 * Generate a single embedding vector for arbitrary-length text. Long inputs
 * are chunked on token boundaries and mean-pooled into one vector. Inline
 * base64 assets and oversized code blocks are stripped before tokenization
 * to keep the input under the model's max-token cap.
 */
export async function embedWithChunking(
  text: string,
  createEmbeddings: EmbeddingsCreate,
): Promise<number[]> {
  const prepared = prepareForEmbedding(text);
  const chunks = chunkByTokens(prepared, EMBEDDING_MAX_TOKENS);
  const vectors = await createEmbeddings(chunks);
  if (vectors.length === 0) {
    throw new Error("Embedding host returned no vectors");
  }
  return vectors.length === 1 ? vectors[0] : meanPool(vectors);
}

/** The one embedding model every host uses; vectors from different models
 * are not comparable, so the CLI, the app server and the Convex queue share it. */
export const EMBEDDING_MODEL = "text-embedding-3-small";

/** OpenAI's token rate-limit headers, as numbers. Absent or malformed values
 * are undefined. `resetMs` parses durations such as "6m0s", "1.5s", "20ms". */
export type EmbeddingRateLimit = { limit?: number; remaining?: number; resetMs?: number };

type HeaderSource = { get(name: string): string | null } | Record<string, string | undefined> | undefined | null;

function header(headers: HeaderSource, name: string): string | undefined {
  if (!headers) return undefined;
  if (typeof (headers as { get?: unknown }).get === "function") return (headers as { get(name: string): string | null }).get(name) ?? undefined;
  const record = headers as Record<string, string | undefined>;
  return record[name] ?? record[name.toLowerCase()];
}

export function parseRateLimitDuration(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const text = raw.trim();
  if (/^\d+(\.\d+)?$/.test(text)) return Number.parseFloat(text) * 1000;
  let total = 0, matched = "";
  for (const part of text.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    const value = Number.parseFloat(part[1]);
    total += part[2] === "ms" ? value : part[2] === "s" ? value * 1000 : part[2] === "m" ? value * 60_000 : value * 3_600_000;
    matched += part[0];
  }
  return matched === text && Number.isFinite(total) ? total : undefined;
}

export function readEmbeddingRateLimit(headers: HeaderSource): EmbeddingRateLimit {
  const int = (name: string) => {
    const raw = header(headers, name);
    if (raw === undefined || raw.trim() === "") return undefined;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : undefined;
  };
  const limit = int("x-ratelimit-limit-tokens");
  const remaining = int("x-ratelimit-remaining-tokens");
  const resetMs = parseRateLimitDuration(header(headers, "x-ratelimit-reset-tokens"));
  return { ...(limit ? { limit } : {}), ...(remaining !== undefined ? { remaining } : {}), ...(resetMs !== undefined ? { resetMs } : {}) };
}

/** How long a 429 asks the caller to wait: `retry-after-ms`, `retry-after`
 * (seconds or an HTTP date), else the token reset window. */
export function retryAfterMs(headers: HeaderSource, now = Date.now()): number | undefined {
  const ms = Number.parseFloat(header(headers, "retry-after-ms") ?? "");
  if (Number.isFinite(ms) && ms > 0) return ms;
  const raw = header(headers, "retry-after");
  if (raw) {
    const seconds = Number.parseFloat(raw);
    if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
    const date = Date.parse(raw);
    if (Number.isFinite(date)) return Math.max(0, date - now);
  }
  return readEmbeddingRateLimit(headers).resetMs;
}
