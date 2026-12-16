import OpenAI from "openai";
import {
  countEmbeddingTokens,
  EMBEDDING_MODEL,
  embedWithChunking,
  prepareForEmbedding,
  readEmbeddingRateLimit,
} from "@oncobase/wiki-content/embeddings";

// Preparation, token chunking and mean-pooling are shared with the app server
// and the Convex embedding queue (@oncobase/wiki-content/embeddings), so a
// vector computed here matches one the server computes for the same text.
export { countEmbeddingTokens, prepareForEmbedding };

let client: OpenAI | null = null;

function getClient() {
  if (client) return client;

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is not configured.");
  }

  client = new OpenAI({ apiKey });
  return client;
}

let observedTokenLimit: number | undefined;
/** The account's tokens-per-minute limit, as OpenAI last reported it. */
export function reportedEmbeddingTokenLimit() {
  return observedTokenLimit;
}

export async function embed(text: string): Promise<number[]> {
  return embedWithChunking(text, async (input) => {
    const { data: res, response } = await getClient().embeddings.create({
      model: EMBEDDING_MODEL,
      input,
    }).withResponse();
    const { limit } = readEmbeddingRateLimit(response.headers);
    if (limit && Number.isInteger(limit)) observedTokenLimit = limit;
    return res.data.map((d) => d.embedding);
  });
}

export async function embedBatch(texts: string[]): Promise<number[][]> {
  return Promise.all(texts.map((t) => embed(t)));
}
