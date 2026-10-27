import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { query as dbQuery } from "../db/pool.js";
import { requireAuth } from "../middleware/auth.js";
import { ensureDocumentSchema } from "../documents/schema.js";
import { retrieveChunks } from "../documents/retrieval.js";
import { embedTexts } from "../documents/embeddings.js";
import { generateJson, GeminiError } from "../documents/gemini.js";
import { answerFromChunks, DISCLAIMER } from "../documents/qa.js";

// Swappable in tests so ownership and answer validation run without a database or Gemini.
export const deps = {
  query: dbQuery,
  generate: (prompt) => generateJson(prompt),
  embedQuery: async (text) => (await embedTexts([text]))[0],
  logger: console,
};
const query = (...args) => deps.query(...args);

const askSchema = z.object({
  reportIds: z.array(z.string().uuid()).min(1).max(5),
  question: z.string().trim().min(3).max(500),
});

const router = Router();
router.use(requireAuth);

const askLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.DOCUMENT_ASK_RATE_LIMIT || 20),
  keyGenerator: (req) => `user:${req.user?.id}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many questions. Please wait a minute and try again." },
});

router.post("/ask", askLimiter, async (req, res, next) => {
  const started = Date.now();
  try {
    const parsed = askSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Provide 1-5 report ids and a question of 3-500 characters." });
    const { question } = parsed.data;
    const reportIds = [...new Set(parsed.data.reportIds)];

    const owned = await query(
      "SELECT id, processing_status FROM medical_reports WHERE user_id = $1 AND id = ANY($2::uuid[])",
      [req.user.id, reportIds]
    );
    // Same response for missing and foreign reports so existence is not revealed.
    if (owned.rows.length !== reportIds.length) return res.status(404).json({ error: "Document not found." });
    if (owned.rows.some((r) => r.processing_status !== "completed")) {
      return res.status(409).json({ error: "One or more documents have not finished processing." });
    }

    const { vectorEnabled } = await ensureDocumentSchema(query);
    const retrieval = await retrieveChunks(
      { userId: req.user.id, reportIds, question, k: 5 },
      { query, embedQuery: deps.embedQuery, vectorEnabled, logger: deps.logger }
    );

    let result;
    try {
      result = await answerFromChunks({ question, chunks: retrieval.chunks, generate: deps.generate });
    } catch (error) {
      deps.logger.error("Document answer generation failed:", error.message);
      const unavailable = error instanceof GeminiError;
      return res.status(unavailable ? 503 : 500).json({ error: "The AI answer service is unavailable. Please try again shortly." });
    }

    const latencyMs = Date.now() - started;
    deps.logger.info(JSON.stringify({ event: "document_ask", status: result.status, retrievalMode: retrieval.mode, retrieved: retrieval.chunks.length, citations: result.citations.length, latencyMs }));
    res.json({
      status: result.status,
      answer: result.answer,
      citations: result.citations,
      conflicts: result.conflicts,
      missing: result.missing,
      retrieval: { mode: retrieval.mode, candidates: retrieval.candidateCount, passages: retrieval.chunks.length },
      model: result.model,
      latencyMs,
      disclaimer: DISCLAIMER,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
