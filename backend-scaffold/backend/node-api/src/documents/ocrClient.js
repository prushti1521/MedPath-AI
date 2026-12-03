const METHODS = new Set(["text-layer", "ocr"]);
const MAX_PAGE_CHARS = 100000;
const MAX_PAGES = 100;

export class DocumentProcessingError extends Error {
  constructor(message, { status, retryable = false, attempts = 1, batch } = {}) {
    super(message);
    this.name = "DocumentProcessingError";
    this.status = status;
    this.retryable = retryable;
    this.attempts = attempts;
    this.batch = batch;
  }
}

/** Validate and normalise the AI service response; never trust its shape. */
export function normalizeExtraction(data) {
  if (!data || !Array.isArray(data.pages) || data.pages.length === 0 || data.pages.length > MAX_PAGES) {
    throw new DocumentProcessingError("The document service returned an unexpected response.");
  }
  const pages = data.pages.map((page) => {
    const pageNumber = Number(page?.page_number);
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || typeof page?.text !== "string") {
      throw new DocumentProcessingError("The document service returned an unexpected response.");
    }
    const confidence = Number.isFinite(page.confidence) ? Math.max(0, Math.min(100, page.confidence)) : null;
    return {
      page_number: pageNumber,
      text: page.text.slice(0, MAX_PAGE_CHARS),
      method: METHODS.has(page.method) ? page.method : "ocr",
      confidence,
    };
  });
  const warnings = Array.isArray(data.warnings)
    ? data.warnings.filter((w) => typeof w === "string").map((w) => w.slice(0, 300)).slice(0, 20)
    : [];
  return { pages, warnings };
}

export async function extractDocument(
  { buffer, filename },
  {
    fetchImpl = fetch,
    baseUrl = process.env.AI_SERVICE_URL || "http://localhost:8000",
    token = process.env.AI_SERVICE_TOKEN,
    timeoutMs = 120000,
  } = {}
) {
  if (!token) throw new DocumentProcessingError("Document processing is not configured on this server.");

  const form = new FormData();
  form.append("file", new Blob([buffer]), filename || "document");

  let response;
  try {
    response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/documents/extract`, {
      method: "POST",
      headers: { "X-Internal-Token": token },
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
    throw new DocumentProcessingError(
      timedOut ? "Document processing timed out. Try a smaller document." : "The document processing service is unavailable. Try again later."
    );
  }

  const body = await response.json().catch(() => null);
  if (!response.ok) {
    // The service authors 4xx/503 messages for document problems; 401 and 5xx stay generic.
    const showDetail = (response.status >= 400 && response.status < 500 && response.status !== 401) || response.status === 503;
    const detail = showDetail && typeof body?.detail === "string" ? body.detail.slice(0, 300) : null;
    throw new DocumentProcessingError(detail || "Document processing failed. Try again later.", { status: response.status });
  }
  return normalizeExtraction(body);
}
