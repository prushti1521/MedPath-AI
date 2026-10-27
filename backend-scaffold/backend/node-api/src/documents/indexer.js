import { chunkPages } from "./chunker.js";
import { embedTexts, toVectorLiteral } from "./embeddings.js";
import { ensureDocumentSchema } from "./schema.js";

/**
 * Re-indexes one report's chunks (and embeddings when available) after OCR.
 * Embedding failures degrade gracefully to lexical-only retrieval; they never fail processing.
 */
export async function indexReportChunks(
  { reportId, userId, pages, filename },
  { query, embed = embedTexts, logger = console }
) {
  const { vectorEnabled } = await ensureDocumentSchema(query);
  const chunks = chunkPages(pages);

  let vectors = null;
  if (vectorEnabled && chunks.length) {
    try {
      vectors = await embed(chunks.map((c) => c.content));
    } catch (error) {
      logger.warn(`Embeddings skipped for report ${reportId}: ${error.message}`);
    }
  }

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
  return { chunkCount: chunks.length, embedded: Boolean(vectors) };
}
