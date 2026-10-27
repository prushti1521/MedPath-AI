export const EMBEDDING_DIM = 384; // must match ai-service/rag.py EMBEDDING_DIM (all-MiniLM-L6-v2)

let schemaPromise;

/**
 * Idempotent, additive schema for per-user document chunks. This is separate from
 * the general knowledge base (knowledge_chunks) so the two retrieval systems never mix.
 * pgvector is optional: without it, retrieval is lexical-only.
 */
export function ensureDocumentSchema(query) {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await query(`
        CREATE TABLE IF NOT EXISTS document_chunks (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          report_id UUID NOT NULL REFERENCES medical_reports(id) ON DELETE CASCADE,
          user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          chunk_index INTEGER NOT NULL,
          page_number INTEGER NOT NULL,
          content TEXT NOT NULL,
          source_name TEXT,
          extraction_method TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE (report_id, chunk_index)
        )`);
      await query("CREATE INDEX IF NOT EXISTS idx_document_chunks_owner ON document_chunks(user_id, report_id)");
      let vectorEnabled = false;
      try {
        await query("CREATE EXTENSION IF NOT EXISTS vector");
        await query(`ALTER TABLE document_chunks ADD COLUMN IF NOT EXISTS embedding vector(${EMBEDDING_DIM})`);
        vectorEnabled = true;
      } catch (error) {
        console.warn("pgvector is unavailable; document retrieval will be lexical-only:", error.message);
      }
      return { vectorEnabled };
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}

export function resetDocumentSchemaCache() {
  schemaPromise = null;
}
