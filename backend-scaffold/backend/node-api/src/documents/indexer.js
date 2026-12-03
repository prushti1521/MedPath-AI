import { chunkPages } from "./chunker.js";
import { embedTexts, toVectorLiteral } from "./embeddings.js";
import { ensureDocumentSchema } from "./schema.js";

/**
 * Re-indexes one report's chunks (and embeddings when available) after OCR.
 * Embedding failures retain lexical chunks and return an explicit degraded status.
 */
export async function indexReportChunks(
  { reportId, userId, pages, filename },
  { query, embed = embedTexts, logger = console }
) {
  const { vectorEnabled } = await ensureDocumentSchema(query);
  const chunks = chunkPages(pages);

  let vectors = null;
  let embeddingError = null;
  if (vectorEnabled && chunks.length) {
    try {
      vectors = await embed(chunks.map((c) => c.content));
      if (!Array.isArray(vectors) || vectors.length !== chunks.length) {
        throw new Error("Embedding service returned an incomplete batch.");
      }
    } catch (error) {
      embeddingError = error;
      vectors = null;
      logger.warn("Semantic indexing degraded; retaining lexical chunks.", {
        reportId,
        totalChunks: chunks.length,
        status: Number.isInteger(error?.status) ? error.status : null,
        attempts: Number.isInteger(error?.attempts) ? error.attempts : 1,
        batch: Number.isInteger(error?.batch) ? error.batch : null,
      });
    }
  }

  const embeddedChunkCount = vectors?.length || 0;
  const embeddingStatus = !chunks.length
    ? "not_applicable"
    : !vectorEnabled
      ? "unavailable"
      : embeddingError
        ? "degraded"
        : "complete";

  await query("DELETE FROM document_chunks WHERE report_id = $1 AND user_id = $2", [reportId, userId]);
  for (const [i, chunk] of chunks.entries()) {
    const base = [reportId, userId, chunk.chunk_index, chunk.page_number, chunk.content, filename || null, chunk.extraction_method];
    if (vectors) {
      await query(
        `INSERT INTO document_chunks (report_id, user_id, chunk_index, page_number, content, source_name, extraction_method, embedding)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::vector)`,
        [...base, toVectorLiteral(vectors[i])]
      );
    } else {
      await query(
        `INSERT INTO document_chunks (report_id, user_id, chunk_index, page_number, content, source_name, extraction_method)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        base
      );
    }
  }
  return {
    chunkCount: chunks.length,
    embedded: Boolean(vectors),
    embeddedChunkCount,
    embeddingStatus,
    vectorEnabled,
    embeddingAttempts: Number.isInteger(embeddingError?.attempts) ? embeddingError.attempts : 1,
    embeddingHttpStatus: Number.isInteger(embeddingError?.status) ? embeddingError.status : null,
    failedEmbeddingBatch: Number.isInteger(embeddingError?.batch) ? embeddingError.batch : null,
  };
}
