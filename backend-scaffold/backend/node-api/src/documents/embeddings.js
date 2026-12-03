import { DocumentProcessingError } from "./ocrClient.js";
import { EMBEDDING_DIM } from "./schema.js";

const MAX_BATCH_SIZE = 128;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 250;

/** Embeds texts through the internal AI service (same model for chunks and questions). */
export async function embedTexts(
  texts,
  {
    fetchImpl = fetch,
    baseUrl = process.env.AI_SERVICE_URL || "http://localhost:8000",
    token = process.env.AI_SERVICE_TOKEN,
    timeoutMs = 60000,
    batchSize = MAX_BATCH_SIZE,
    maxAttempts = MAX_ATTEMPTS,
    retryDelayMs = RETRY_DELAY_MS,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = {}
) {
  if (!token) throw new DocumentProcessingError("Embeddings are not configured.");
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 256) {
    throw new RangeError("Embedding batch size must be between 1 and 256.");
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) {
    throw new RangeError("Embedding attempt count must be between 1 and 5.");
  }

  const batches = [];
  for (let offset = 0; offset < texts.length; offset += batchSize) {
    batches.push(texts.slice(offset, offset + batchSize));
  }
  const vectors = [];
  for (const [batchIndex, batch] of batches.entries()) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/documents/embed`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Internal-Token": token },
          body: JSON.stringify({ texts: batch }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) {
          const retryable = response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500;
          throw new DocumentProcessingError(
            retryable ? "Embedding service is temporarily unavailable." : "Embedding service rejected the request.",
            { status: response.status, retryable }
          );
        }
        const body = await response.json().catch(() => null);
        const batchVectors = body?.embeddings;
        const valid = body?.dimension === EMBEDDING_DIM
          && Array.isArray(batchVectors)
          && batchVectors.length === batch.length
          && batchVectors.every((vector) => Array.isArray(vector) && vector.length === EMBEDDING_DIM && vector.every(Number.isFinite));
        if (!valid) throw new DocumentProcessingError("Embedding service returned an unexpected response.");
        vectors.push(...batchVectors);
        break;
      } catch (error) {
        const failure = error instanceof DocumentProcessingError
          ? error
          : new DocumentProcessingError(
            error?.name === "TimeoutError" || error?.name === "AbortError"
              ? "Embedding request timed out."
              : "Embedding service is unavailable.",
            { retryable: true }
          );
        failure.attempts = attempt;
        failure.batch = batchIndex + 1;
        if (!failure.retryable || attempt === maxAttempts) throw failure;
        await sleep(retryDelayMs * (2 ** (attempt - 1)));
      }
    }
  }
  return vectors;
}

export const toVectorLiteral = (vector) => `[${vector.join(",")}]`;
