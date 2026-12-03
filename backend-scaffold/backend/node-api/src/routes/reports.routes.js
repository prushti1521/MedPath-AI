import fs from "fs";
import path from "path";
import multer from "multer";
import { Router } from "express";
import { query as dbQuery } from "../db/pool.js";
import { requireAuth } from "../middleware/auth.js";
import { extractDocument } from "../documents/ocrClient.js";
import { processReport, PROCESSING_STALE_MINUTES } from "../documents/processor.js";
import { indexReportChunks } from "../documents/indexer.js";

// Swappable in tests so ownership and processing logic run without a database or AI service.
export const deps = {
  query: dbQuery,
  extract: extractDocument,
  afterExtract: (job) => indexReportChunks(job, { query: (...args) => deps.query(...args) }),
};
const query = (...args) => deps.query(...args);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REPORT_COLUMNS = `id, user_id, original_name, file_mime_type, report_type, extracted_summary, uploaded_at,
  processing_status, processing_error, page_count`;

const router = Router();
router.use(requireAuth);

const uploadDir = path.join("src", "uploads", "reports");
fs.mkdirSync(uploadDir, { recursive: true });
let originalNameMigration;
async function ensureOriginalNameColumn() {
  if (!originalNameMigration) {
    originalNameMigration = (async () => {
      await query("ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS original_name TEXT");
      await query("ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS file_mime_type TEXT");
      await query("ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS file_data BYTEA");
      await query("ALTER TABLE medical_reports ALTER COLUMN file_url DROP NOT NULL");
      // Additive, nullable columns: existing rows and records are untouched.
      await query("ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS processing_status TEXT");
      await query("ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS processing_error TEXT");
      await query("ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS processing_started_at TIMESTAMPTZ");
      await query("ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS processed_at TIMESTAMPTZ");
      await query("ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS page_count INTEGER");
      await query("ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS extracted_pages JSONB");
      await query("ALTER TABLE medical_reports ADD COLUMN IF NOT EXISTS extraction_warnings JSONB");
    })().catch((error) => {
      originalNameMigration = null;
      throw error;
    });
  }
  await originalNameMigration;
}

function runProcessing(reportId, userId) {
  return processReport({ reportId, userId }, { query, extract: (file) => deps.extract(file), afterExtract: deps.afterExtract })
    .catch((error) => console.error(`Unexpected processing error for report ${reportId}:`, error.message));
}

const GEMINI_REPORT_MODELS = [...new Set([
  process.env.GEMINI_OCR_MODEL || process.env.GEMINI_MODEL || "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
])];
const REPORT_UPLOAD_LIMIT = 10 * 1024 * 1024;
const REPORT_MIME_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
const REPORT_EXTRACTION_PROMPT = `Read this medical report and return only valid JSON with this shape:
{"key_findings":[],"diagnoses":[],"medications":[],"abnormal_values":[],"follow_up_questions":[]}
Extract only information clearly stated in the document. Do not diagnose, infer a condition, or recommend treatment. Keep key_findings concise and plain-language. Include 2-4 useful questions the patient can ask their clinician. Use empty arrays when a section is not present.`;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: REPORT_UPLOAD_LIMIT },
  fileFilter(_req, file, callback) {
    if (REPORT_MIME_TYPES.has(file.mimetype)) return callback(null, true);
    const error = new Error("Upload a PDF, JPEG, PNG, or WebP report.");
    error.code = "UNSUPPORTED_REPORT_FILE_TYPE";
    callback(error);
  },
});

function handleReportUploadError(error, _req, res, next) {
  if (error?.code === "UNSUPPORTED_REPORT_FILE_TYPE") {
    return res.status(415).json({ error: error.message });
  }
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "The file must be 10 MB or smaller." });
  }
  next(error);
}

async function extractReportSummary(file, reportType) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const bytes = file.buffer;
  let lastError;
  for (const [index, model] of GEMINI_REPORT_MODELS.entries()) {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        contents: [{
          role: "user",
          parts: [
            { text: reportType === "prescription" ? PRESCRIPTION_EXTRACTION_PROMPT : REPORT_EXTRACTION_PROMPT },
            { inlineData: { mimeType: file.mimetype, data: bytes.toString("base64") } },
          ],
        }],
        generationConfig: { maxOutputTokens: 1200, responseMimeType: "application/json" },
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok) {
      const text = data.candidates?.[0]?.content?.parts
        ?.map((part) => part.text || "")
        .join("")
        .trim();
      try {
        if (!text) throw new Error("Gemini returned no report summary.");
        return JSON.parse(text);
      } catch (error) {
        lastError = error;
      }
    } else {
      lastError = new Error(data?.error?.message || `Gemini returned ${response.status}.`);
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || index === GEMINI_REPORT_MODELS.length - 1) throw lastError;
      console.warn(`Gemini report model ${model} returned ${response.status}; retrying with ${GEMINI_REPORT_MODELS[index + 1]}.`);
      continue;
    }

    if (index === GEMINI_REPORT_MODELS.length - 1) throw lastError;
    console.warn(`Gemini report model ${model} returned an unreadable summary; retrying with ${GEMINI_REPORT_MODELS[index + 1]}.`);
  }
  throw lastError || new Error("Unable to extract report summary.");
}

router.get("/", async (req, res) => {
  await ensureOriginalNameColumn();
  const result = await query(
    `SELECT id, file_url, original_name, report_type, extracted_summary, uploaded_at,
            processing_status, processing_error, page_count, extraction_warnings
     FROM medical_reports
     WHERE user_id = $1
     ORDER BY uploaded_at DESC
     LIMIT 20`,
    [req.user.id]
  );
  res.json({ reports: result.rows });
});

router.post("/", async (req, res) => {
  await ensureOriginalNameColumn();
  const { fileUrl, originalName, reportType, extractedSummary } = req.body;
  if (!fileUrl) return res.status(400).json({ error: "fileUrl is required." });

  const inserted = await query(
    `INSERT INTO medical_reports (user_id, file_url, original_name, report_type, extracted_summary)
     VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [req.user.id, fileUrl, originalName || null, reportType || null, extractedSummary ? JSON.stringify(extractedSummary) : null]
  );
  res.status(201).json({ report: inserted.rows[0] });
});

router.post("/upload", upload.single("file"), handleReportUploadError, async (req, res) => {
  await ensureOriginalNameColumn();
  if (!req.file) return res.status(400).json({ error: "File upload is required." });
  const { reportType, category } = req.body;
  const originalName = path.basename(req.file.originalname.replaceAll("\\", "/")) || "medical-report";

  const inserted = await query(
    `INSERT INTO medical_reports (user_id, original_name, file_mime_type, file_data, report_type, extracted_summary, processing_status)
     VALUES ($1, $2, $3, $4, $5, NULL, 'pending')
     RETURNING ${REPORT_COLUMNS}`,
    [req.user.id, originalName, req.file.mimetype, req.file.buffer, reportType || null]
  );

  // OCR runs in the background so the upload responds immediately; clients poll /:id/status.
  void runProcessing(inserted.rows[0].id, req.user.id);

  let extractedSummary = null;
  try {
    extractedSummary = await extractReportSummary(req.file, reportType);
  } catch (err) {
    console.error(`Gemini report extraction failed for report ${inserted.rows[0].id}:`, err.message);
  }

  let report = inserted.rows[0];
  if (extractedSummary) {
    const updated = await query(
      `UPDATE medical_reports
       SET extracted_summary = $1
       WHERE id = $2 AND user_id = $3
       RETURNING ${REPORT_COLUMNS}`,
      [JSON.stringify(extractedSummary), report.id, req.user.id]
    );
    report = updated.rows[0];
  }

  res.status(201).json({ report, uploadedFile: { originalName, reportType, extractedSummary } });
});

function isStale(row) {
  return row.processing_status === "processing" && row.processing_started_at
    && Date.now() - new Date(row.processing_started_at).getTime() > PROCESSING_STALE_MINUTES * 60 * 1000;
}

function statusPayload(row) {
  const stale = isStale(row);
  return {
    id: row.id,
    status: stale ? "failed" : row.processing_status || "not_processed",
    error: stale ? "Processing did not finish. Try again." : row.processing_error || null,
    pageCount: row.page_count ?? null,
    warnings: Array.isArray(row.extraction_warnings) ? row.extraction_warnings : [],
    processedAt: row.processed_at || null,
  };
}

// Same 404 for malformed, missing, and other users' reports.
async function loadOwnedStatus(req, res) {
  if (!UUID_PATTERN.test(req.params.id)) { res.status(404).json({ error: "Report not found." }); return null; }
  await ensureOriginalNameColumn();
  const result = await query(
    `SELECT id, processing_status, processing_error, processing_started_at, processed_at, page_count, extraction_warnings, extracted_pages
     FROM medical_reports WHERE id = $1 AND user_id = $2`,
    [req.params.id, req.user.id]
  );
  if (!result.rowCount) { res.status(404).json({ error: "Report not found." }); return null; }
  return result.rows[0];
}

router.get("/:id/status", async (req, res, next) => {
  try {
    const row = await loadOwnedStatus(req, res);
    if (row) res.json(statusPayload(row));
  } catch (err) { next(err); }
});

router.get("/:id/text", async (req, res, next) => {
  try {
    const row = await loadOwnedStatus(req, res);
    if (!row) return;
    const payload = statusPayload(row);
    const pages = payload.status === "completed" && Array.isArray(row.extracted_pages) ? row.extracted_pages : [];
    res.json({ ...payload, pages });
  } catch (err) { next(err); }
});

// Retry a failed extraction or process a report uploaded before OCR existed.
router.post("/:id/process", async (req, res, next) => {
  try {
    const row = await loadOwnedStatus(req, res);
    if (!row) return;
    if (row.processing_status === "processing" && !isStale(row)) {
      return res.status(202).json(statusPayload(row));
    }
    void runProcessing(req.params.id, req.user.id);
    res.status(202).json({ ...statusPayload(row), status: "processing", error: null });
  } catch (err) { next(err); }
});

router.get("/:id/file", async (req, res) => {
  await ensureOriginalNameColumn();
  const result = await query(
    "SELECT file_url, original_name, file_mime_type, file_data FROM medical_reports WHERE id = $1 AND user_id = $2",
    [req.params.id, req.user.id]
  );
  if (!result.rowCount) return res.status(404).json({ error: "Report not found." });

  const report = result.rows[0];
  const mimeType = report.file_mime_type || "application/octet-stream";
  const extensions = { "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };
  const downloadName = path.basename(String(report.original_name || `medical-report-${req.params.id}${extensions[mimeType] || ""}`).replaceAll("\\", "/"));

  if (report.file_data) return res.type(mimeType).attachment(downloadName).send(report.file_data);

  const fileName = path.basename(String(report.file_url || "").replaceAll("\\", "/"));
  if (!fileName) return res.status(404).json({ error: "Report file not found." });
  const filePath = path.join(uploadDir, fileName);
  try {
    await fs.promises.access(filePath);
  } catch {
    return res.status(404).json({ error: "Report file is no longer available." });
  }
  res.download(filePath, downloadName);
});

router.delete("/:id", async (req, res) => {
  const deleted = await query(
    "DELETE FROM medical_reports WHERE id = $1 AND user_id = $2 RETURNING file_url",
    [req.params.id, req.user.id]
  );
  if (!deleted.rowCount) return res.status(404).json({ error: "Report not found." });

  const fileUrl = deleted.rows[0].file_url || "";
  const prefix = "/uploads/reports/";
  if (fileUrl.startsWith(prefix)) {
    const fileName = path.basename(fileUrl.slice(prefix.length));
    if (fileName) {
      await fs.promises.unlink(path.join(uploadDir, fileName)).catch((err) => {
        if (err.code !== "ENOENT") console.error("Unable to remove report file:", err.message);
      });
    }
  }
  res.status(204).end();
});

export default router;
