import test from "node:test";
import assert from "node:assert/strict";
import { DocumentProcessingError, extractDocument, normalizeExtraction } from "./ocrClient.js";
import { processReport } from "./processor.js";

const goodPayload = { pages: [{ page_number: 1, text: "Hello", method: "text-layer", confidence: null }], warnings: [] };
const jsonResponse = (status, body) => ({ ok: status < 400, status, json: async () => body });
const opts = (fetchImpl) => ({ fetchImpl, baseUrl: "http://ai:8000/", token: "tok", timeoutMs: 1000 });

test("normalizeExtraction clamps values and rejects malformed pages", () => {
  const { pages } = normalizeExtraction({ pages: [{ page_number: 2, text: "x", method: "weird", confidence: 150 }] });
  assert.equal(pages[0].method, "ocr");
  assert.equal(pages[0].confidence, 100);
  assert.throws(() => normalizeExtraction({ pages: [] }), DocumentProcessingError);
  assert.throws(() => normalizeExtraction({ pages: [{ page_number: 0, text: "x" }] }), DocumentProcessingError);
  assert.throws(() => normalizeExtraction({ pages: [{ page_number: 1, text: 5 }] }), DocumentProcessingError);
  assert.throws(() => normalizeExtraction(null), DocumentProcessingError);
});

test("extractDocument sends the internal token and returns normalized pages", async () => {
  let seen;
  const result = await extractDocument({ buffer: Buffer.from("%PDF-"), filename: "a.pdf" }, opts(async (url, init) => {
    seen = { url, token: init.headers["X-Internal-Token"] };
    return jsonResponse(200, goodPayload);
  }));
  assert.equal(seen.url, "http://ai:8000/documents/extract");
  assert.equal(seen.token, "tok");
  assert.equal(result.pages[0].text, "Hello");
});

test("extractDocument fails clearly when not configured", async () => {
  await assert.rejects(
    extractDocument({ buffer: Buffer.from("x") }, { token: "", fetchImpl: async () => assert.fail("must not call") }),
    /not configured/
  );
});

test("extractDocument maps service failures to safe messages", async () => {
  const run = (impl) => extractDocument({ buffer: Buffer.from("x"), filename: "a.pdf" }, opts(impl));
  await assert.rejects(run(async () => { throw new TypeError("connect ECONNREFUSED 10.0.0.5"); }), (e) => {
    assert.match(e.message, /unavailable/);
    assert.doesNotMatch(e.message, /10\.0\.0\.5/);
    return true;
  });
  await assert.rejects(run(async () => jsonResponse(422, { detail: "This PDF is password-protected." })), /password-protected/);
  await assert.rejects(run(async () => jsonResponse(401, { detail: "Invalid service token." })), /failed. Try again/);
  await assert.rejects(run(async () => jsonResponse(500, { detail: "Traceback secret" })), (e) => !/secret/.test(e.message));
  await assert.rejects(run(async () => jsonResponse(200, { nope: true })), /unexpected response/);
});

test("extractDocument turns service timeouts into an actionable error", async () => {
  const timeout = new Error("internal timeout");
  timeout.name = "TimeoutError";
  await assert.rejects(
    extractDocument({ buffer: Buffer.from("x"), filename: "a.pdf" }, opts(async () => { throw timeout; })),
    /processing timed out/
  );
});

function makeProcessorDeps({ claimRows, extract, afterExtract }) {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/SET processing_status = 'processing'/.test(sql)) return { rowCount: claimRows.length, rows: claimRows };
      return { rowCount: 1, rows: [] };
    },
    extract,
    afterExtract,
    logger: { error() {} },
  };
}

test("processReport completes and stores pages scoped to the user", async () => {
  const d = makeProcessorDeps({ claimRows: [{ original_name: "a.pdf", file_data: Buffer.from("x") }], extract: async () => ({ pages: goodPayload.pages, warnings: ["w"] }) });
  const result = await processReport({ reportId: "r1", userId: "u1" }, d);
  assert.deepEqual(result, {
    claimed: true,
    status: "completed",
    pageCount: 1,
    chunkCount: 0,
    embeddedChunkCount: 0,
    embeddingStatus: "not_applicable",
  });
  const done = d.calls.at(-1);
  assert.match(done.sql, /processing_status = 'completed'/);
  assert.match(done.sql, /user_id = \$2/);
  assert.equal(done.params[1], "u1");
});

test("processReport exposes lexical-only completion when embeddings fail", async () => {
  const d = makeProcessorDeps({
    claimRows: [{ original_name: "a.pdf", file_data: Buffer.from("x") }],
    extract: async () => ({ pages: goodPayload.pages, warnings: [] }),
    afterExtract: async () => ({
      chunkCount: 4,
      embeddedChunkCount: 0,
      embeddingStatus: "degraded",
      vectorEnabled: true,
      embeddingAttempts: 3,
      embeddingHttpStatus: 503,
    }),
  });
  const result = await processReport({ reportId: "r1", userId: "u1" }, d);
  assert.deepEqual(result, {
    claimed: true,
    status: "completed",
    pageCount: 1,
    chunkCount: 4,
    embeddedChunkCount: 0,
    embeddingStatus: "degraded",
  });
  const done = d.calls.at(-1);
  assert.deepEqual(JSON.parse(done.params[4]), [
    "Semantic indexing is incomplete (0/4 chunks embedded after 3 attempts (HTTP 503)). Lexical retrieval remains available.",
  ]);
});

test("processReport does nothing when the report is not owned or already processing", async () => {
  const d = makeProcessorDeps({ claimRows: [], extract: async () => assert.fail("must not extract") });
  assert.deepEqual(await processReport({ reportId: "r1", userId: "other" }, d), { claimed: false });
  assert.equal(d.calls.length, 1);
});

test("processReport records a clear error when extraction fails", async () => {
  const d = makeProcessorDeps({
    claimRows: [{ original_name: "a.pdf", file_data: Buffer.from("x") }],
    extract: async () => { throw new DocumentProcessingError("This PDF is password-protected."); },
  });
  const result = await processReport({ reportId: "r1", userId: "u1" }, d);
  assert.equal(result.status, "failed");
  assert.match(result.error, /password-protected/);
  assert.match(d.calls.at(-1).sql, /processing_status = 'failed'/);
});

test("processReport hides unexpected internal errors from the stored message", async () => {
  const d = makeProcessorDeps({
    claimRows: [{ original_name: "a.pdf", file_data: Buffer.from("x") }],
    extract: async () => { throw new Error("db password=hunter2"); },
  });
  const result = await processReport({ reportId: "r1", userId: "u1" }, d);
  assert.doesNotMatch(result.error, /hunter2/);
});

test("processReport fails gracefully for legacy reports without stored file data", async () => {
  const d = makeProcessorDeps({ claimRows: [{ original_name: "old.pdf", file_data: null }], extract: async () => assert.fail("no file") });
  const result = await processReport({ reportId: "r1", userId: "u1" }, d);
  assert.equal(result.status, "failed");
  assert.match(result.error, /no longer stored/);
});

test("processReport marks failure when indexing hook throws", async () => {
  const d = makeProcessorDeps({
    claimRows: [{ original_name: "a.pdf", file_data: Buffer.from("x") }],
    extract: async () => ({ pages: goodPayload.pages, warnings: [] }),
    afterExtract: async () => { throw new Error("index down"); },
  });
  const result = await processReport({ reportId: "r1", userId: "u1" }, d);
  assert.equal(result.status, "failed");
});
