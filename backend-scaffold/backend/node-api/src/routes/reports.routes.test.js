import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { signToken } from "../middleware/auth.js";
import { DocumentProcessingError } from "../documents/ocrClient.js";

// Set before importing the router so dotenv cannot load real keys into tests.
process.env.JWT_SECRET = "test-secret";
process.env.GEMINI_API_KEY = "";
const { default: router, deps } = await import("./reports.routes.js");
deps.afterExtract = null; // indexing is covered in documents tests

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const OLD_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const DONE_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const MISSING_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";

let rows;
let nextId;
const pages = [{ page_number: 1, text: "Fictional lab text", method: "text-layer", confidence: null }];

function reset() {
  nextId = 1;
  rows = [
    // Uploaded before OCR existed: new columns are NULL.
    { id: OLD_ID, user_id: ALICE, original_name: "old.pdf", file_mime_type: "application/pdf", file_data: Buffer.from("%PDF-old"), report_type: "lab", extracted_summary: { key_findings: ["kept"] }, uploaded_at: "2025-01-01", processing_status: null },
    { id: DONE_ID, user_id: ALICE, original_name: "done.pdf", file_mime_type: "application/pdf", file_data: Buffer.from("%PDF-"), processing_status: "completed", extracted_pages: pages, page_count: 1, extraction_warnings: [] },
  ];
}

const owned = (id, userId) => rows.find((r) => r.id === id && r.user_id === userId);

deps.query = async (sql, params) => {
  if (/^\s*ALTER TABLE/.test(sql)) return { rows: [], rowCount: 0 };
  if (/INSERT INTO medical_reports/.test(sql)) {
    const [userId, name, mime, data, type] = params;
    const row = { id: `00000000-0000-4000-8000-${String(nextId++).padStart(12, "0")}`, user_id: userId, original_name: name, file_mime_type: mime, file_data: data, report_type: type, processing_status: "pending", uploaded_at: "now" };
    rows.push(row);
    return { rows: [row], rowCount: 1 };
  }
  if (/SET processing_status = 'processing'/.test(sql)) {
    const row = owned(params[0], params[1]);
    if (!row || row.processing_status === "processing") return { rows: [], rowCount: 0 };
    Object.assign(row, { processing_status: "processing", processing_error: null, processing_started_at: new Date().toISOString() });
    return { rows: [row], rowCount: 1 };
  }
  if (/processing_status = 'completed'/.test(sql)) {
    const row = owned(params[0], params[1]);
    Object.assign(row, { processing_status: "completed", extracted_pages: JSON.parse(params[2]), page_count: params[3], extraction_warnings: JSON.parse(params[4]) });
    return { rows: [], rowCount: 1 };
  }
  if (/processing_status = 'failed'/.test(sql)) {
    Object.assign(owned(params[0], params[1]), { processing_status: "failed", processing_error: params[2] });
    return { rows: [], rowCount: 1 };
  }
  if (/FROM medical_reports WHERE id = \$1 AND user_id = \$2/.test(sql) && /extracted_pages/.test(sql)) {
    const row = owned(params[0], params[1]);
    return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
  }
  if (/SELECT file_url, original_name, file_mime_type, file_data/.test(sql)) {
    const row = owned(params[0], params[1]);
    return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
  }
  if (/WHERE user_id = \$1\s+ORDER BY uploaded_at/.test(sql)) {
    const list = rows.filter((r) => r.user_id === params[0]);
    return { rows: list, rowCount: list.length };
  }
  if (/DELETE FROM medical_reports/.test(sql)) {
    const row = owned(params[0], params[1]);
    if (row) rows = rows.filter((r) => r !== row);
    return { rows: row ? [{ file_url: null }] : [], rowCount: row ? 1 : 0 };
  }
  if (/UPDATE medical_reports\s+SET extracted_summary/.test(sql)) return { rows: [], rowCount: 0 };
  throw new Error(`Unexpected query: ${sql}`);
};

let server;
let base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/reports", router);
  app.use((err, _req, res, _next) => res.status(500).json({ error: "Something went wrong." }));
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));

const auth = (userId) => ({ Authorization: `Bearer ${signToken({ id: userId, role: "patient" })}` });
const call = (path, userId, init = {}) => fetch(`${base}/reports${path}`, { ...init, headers: { ...(userId ? auth(userId) : {}), ...(init.headers || {}) } });

async function waitForStatus(id, userId, wanted) {
  for (let i = 0; i < 50; i++) {
    const body = await (await call(`/${id}/status`, userId)).json();
    if (body.status === wanted) return body;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`status never became ${wanted}`);
}

test("owner can read status and page-aware text of a completed report", async () => {
  reset();
  const status = await (await call(`/${DONE_ID}/status`, ALICE)).json();
  assert.equal(status.status, "completed");
  assert.equal(status.pageCount, 1);
  const text = await (await call(`/${DONE_ID}/text`, ALICE)).json();
  assert.equal(text.pages[0].page_number, 1);
  assert.equal(text.pages[0].text, "Fictional lab text");
});

test("another user cannot read status, text, or trigger processing", async () => {
  reset();
  for (const [path, method] of [[`/${DONE_ID}/status`, "GET"], [`/${DONE_ID}/text`, "GET"], [`/${DONE_ID}/process`, "POST"]]) {
    const res = await call(path, BOB, { method });
    assert.equal(res.status, 404, `${method} ${path}`);
    assert.doesNotMatch(JSON.stringify(await res.json()), /Fictional/);
  }
});

test("foreign, nonexistent, and malformed report IDs are indistinguishable", async () => {
  reset();
  const results = await Promise.all([DONE_ID, MISSING_ID, "not-a-uuid"].map(async (id) => {
    const res = await call(`/${id}/text`, BOB);
    return [res.status, await res.json()];
  }));
  assert.deepEqual(results[0], results[1]);
  assert.deepEqual(results[0], results[2]);
});

test("unauthenticated requests are rejected", async () => {
  reset();
  assert.equal((await call(`/${DONE_ID}/status`)).status, 401);
  assert.equal((await call("/")).status, 401);
});

test("unsupported report uploads return an actionable error without storing the file", async () => {
  reset();
  const form = new FormData();
  form.append("file", new Blob(["synthetic invalid upload"], { type: "text/markdown" }), "notes.md");
  const response = await call("/upload", ALICE, { method: "POST", body: form });
  assert.equal(response.status, 415);
  assert.deepEqual(await response.json(), { error: "Upload a PDF, JPEG, PNG, or WebP report." });
  assert.equal(rows.length, 2);
});

test("listing never includes other users' reports", async () => {
  reset();
  assert.equal((await (await call("/", BOB)).json()).reports.length, 0);
  const alice = (await (await call("/", ALICE)).json()).reports;
  assert.deepEqual(alice.map((r) => r.id).sort(), [DONE_ID, OLD_ID].sort());
});

test("legacy reports report not_processed and keep their summary", async () => {
  reset();
  const status = await (await call(`/${OLD_ID}/status`, ALICE)).json();
  assert.equal(status.status, "not_processed");
  const text = await (await call(`/${OLD_ID}/text`, ALICE)).json();
  assert.deepEqual(text.pages, []);
  const list = (await (await call("/", ALICE)).json()).reports.find((r) => r.id === OLD_ID);
  assert.deepEqual(list.extracted_summary, { key_findings: ["kept"] });
});

test("processing a legacy report completes through the existing file bytes", async () => {
  reset();
  deps.extract = async ({ buffer }) => { assert.ok(buffer.length > 0); return { pages, warnings: [] }; };
  const res = await call(`/${OLD_ID}/process`, ALICE, { method: "POST" });
  assert.equal(res.status, 202);
  const done = await waitForStatus(OLD_ID, ALICE, "completed");
  assert.equal(done.pageCount, 1);
});

test("a failed extraction exposes a clear error and can be retried", async () => {
  reset();
  deps.extract = async () => { throw new DocumentProcessingError("This PDF is password-protected."); };
  await call(`/${OLD_ID}/process`, ALICE, { method: "POST" });
  const failed = await waitForStatus(OLD_ID, ALICE, "failed");
  assert.match(failed.error, /password-protected/);
  deps.extract = async () => ({ pages, warnings: [] });
  await call(`/${OLD_ID}/process`, ALICE, { method: "POST" });
  await waitForStatus(OLD_ID, ALICE, "completed");
});

test("uploading through the existing endpoint starts OCR and completes", async () => {
  reset();
  deps.extract = async () => ({ pages, warnings: [] });
  const form = new FormData();
  form.append("file", new Blob(["%PDF-1.4 fictional"], { type: "application/pdf" }), "scan.pdf");
  form.append("reportType", "lab");
  const res = await call("/upload", ALICE, { method: "POST", body: form });
  assert.equal(res.status, 201);
  const { report } = await res.json();
  assert.equal(report.original_name, "scan.pdf");
  assert.ok(["pending", "processing", "completed"].includes(report.processing_status));
  await waitForStatus(report.id, ALICE, "completed");
  assert.equal((await call(`/${report.id}/status`, BOB)).status, 404);
});

test("upload stays successful when the OCR service is down", async () => {
  reset();
  deps.extract = async () => { throw new DocumentProcessingError("The document processing service is unavailable. Try again later."); };
  const form = new FormData();
  form.append("file", new Blob(["%PDF-1.4"], { type: "application/pdf" }), "a.pdf");
  const res = await call("/upload", ALICE, { method: "POST", body: form });
  assert.equal(res.status, 201);
  const { report } = await res.json();
  const failed = await waitForStatus(report.id, ALICE, "failed");
  assert.match(failed.error, /unavailable/);
});

test("existing download and delete remain owner-scoped", async () => {
  reset();
  assert.equal((await call(`/${DONE_ID}/file`, ALICE)).status, 200);
  assert.equal((await call(`/${DONE_ID}/file`, BOB)).status, 404);
  assert.equal((await call(`/${DONE_ID}`, BOB, { method: "DELETE" })).status, 404);
  assert.equal(rows.length, 2);
  assert.equal((await call(`/${DONE_ID}`, ALICE, { method: "DELETE" })).status, 204);
  assert.equal(rows.length, 1);
});
