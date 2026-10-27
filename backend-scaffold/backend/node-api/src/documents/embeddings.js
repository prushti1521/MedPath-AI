import { DocumentProcessingError } from "./ocrClient.js";
import { EMBEDDING_DIM } from "./schema.js";

/** Embeds texts through the internal AI service (same model for chunks and questions). */
export async function embedTexts(
  texts,
  {
    fetchImpl = fetch,
    baseUrl = process.env.AI_SERVICE_URL || "http://localhost:8000",
    token = process.env.AI_SERVICE_TOKEN,
    timeoutMs = 60000,
  } = {}
) {
  if (!token) throw new DocumentProcessingError("Embeddings are not configured.");
  let response;
  try {
    response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/documents/embed`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Internal-Token": token },
      body: JSON.stringify({ texts }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new DocumentProcessingError("Embedding service unavailable.");
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new DocumentProcessingError("Embedding service failed.");
  const vectors = body?.embeddings;
  const valid = Array.isArray(vectors) && vectors.length === texts.length
    && vectors.every((v) => Array.isArray(v) && v.length === EMBEDDING_DIM && v.every(Number.isFinite));
  if (!valid) throw new DocumentProcessingError("Embedding service returned an unexpected response.");
  return vectors;
}

export const toVectorLiteral = (vector) => `[${vector.join(",")}]`;
