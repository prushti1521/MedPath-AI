import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { signToken } from "../middleware/auth.js";

process.env.JWT_SECRET = "test-secret";
process.env.GEMINI_API_KEY = "";
const { default: router, deps } = await import("./documents.routes.js");
const { resetDocumentSchemaCache } = await import("../documents/schema.js");
const { GeminiError } = await import("../documents/gemini.js");

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const A_DOC = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const A_PENDING = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const B_DOC = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const reports = [
  { id: A_DOC, user_id: ALICE, processing_status: "completed" },
  { id: A_PENDING, user_id: ALICE, processing_status: "pending" },
  { id: B_DOC, user_id: BOB, processing_status: "completed" },
];
const chunks = [
  { id: "c1", report_id: A_DOC, user_id: ALICE, chunk_index: 0, page_number: 2, source_name: "labs.pdf", content: "Hemoglobin A1c: 6.1 %\nReference range 4.0 - 5.6 %" },
  { id: "c2", report_id: B_DOC, user_id: BOB, chunk_index: 0, page_number: 1, source_name: "bob.pdf", content: "Hemoglobin A1c: 9.9 % for Bob" },
];
let sqlLog;
let generated;

deps.logger = { info() {}, warn() {}, error() {} };
deps.embedQuery = async () => { throw new Error("no embeddings"); };
deps.query = async (sql, params) => {
  sqlLog.push({ sql, params });
  if (/CREATE|ALTER/.test(sql)) return { rows: [], rowCount: 0 };
  if (/FROM medical_reports/.test(sql)) {
    const rows = reports.filter((r) => r.user_id === params[0] && params[1].includes(r.id));
    return { rows, rowCount: rows.length };
  }
  if (/FROM document_chunks/.test(sql)) {
    const rows = chunks.filter((c) => c.user_id === params[0] && params[1].includes(c.report_id));
    return { rows, rowCount: rows.length };
  }
  throw new Error(`Unexpected SQL: ${sql}`);
};

let server;
let base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/documents", router);
  app.use((err, req, res, next) => res.status(500).json({ error: "Internal server error" }));
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const ask = (user, body) => fetch(`${base}/documents/ask`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: `Bearer ${signToken({ id: user, email: "x@example.com" })}` },
  body: JSON.stringify(body),
});
const reset = (modelOutput) => {
  sqlLog = [];
  resetDocumentSchemaCache();
  generated = 0;
  deps.generate = async () => {
    generated++;
    if (modelOutput instanceof Error) throw modelOutput;
    return { text: JSON.stringify(modelOutput), model: "test-model", latencyMs: 1 };
  };
};

test("requires authentication", async () => {
  const res = await fetch(`${base}/documents/ask`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(res.status, 401);
});

test("validates input", async () => {
  reset({});
  assert.equal((await ask(ALICE, { reportIds: [], question: "What is my A1c?" })).status, 400);
  assert.equal((await ask(ALICE, { reportIds: ["nope"], question: "What is my A1c?" })).status, 400);
  assert.equal((await ask(ALICE, { reportIds: [A_DOC], question: "hi" })).status, 400);
});

test("another user's report is a 404 and nothing is retrieved or generated", async () => {
  reset({});
  const res = await ask(ALICE, { reportIds: [B_DOC], question: "What is the A1c?" });
  assert.equal(res.status, 404);
  assert.equal(generated, 0);
  assert.equal(sqlLog.some((e) => /FROM document_chunks/.test(e.sql)), false);
});

test("a nonexistent report looks identical to a foreign one", async () => {
  reset({});
  const foreign = await ask(ALICE, { reportIds: [B_DOC], question: "What is the A1c?" });
  const missing = await ask(ALICE, { reportIds: ["99999999-9999-4999-8999-999999999999"], question: "What is the A1c?" });
  assert.equal(missing.status, foreign.status);
  assert.deepEqual(await missing.json(), await foreign.json());
});

test("mixing an owned and a foreign report is rejected", async () => {
  reset({});
  assert.equal((await ask(ALICE, { reportIds: [A_DOC, B_DOC], question: "What is the A1c?" })).status, 404);
});

test("unfinished documents return 409", async () => {
  reset({});
  assert.equal((await ask(ALICE, { reportIds: [A_PENDING], question: "What is the A1c?" })).status, 409);
});

test("every retrieval query is scoped to the user", async () => {
  reset({ status: "not_found", answer: "x" });
  await ask(ALICE, { reportIds: [A_DOC], question: "What is the A1c?" });
  const retrievals = sqlLog.filter((e) => /FROM document_chunks/.test(e.sql));
  assert.ok(retrievals.length > 0);
  for (const { sql, params } of retrievals) {
    assert.match(sql, /user_id = \$1/);
    assert.equal(params[0], ALICE);
  }
});

test("returns a verified answer with server-derived citation metadata", async () => {
  reset({ status: "answered", answer: "Your A1c was 6.1 %.", citations: [{ source: "S1", quote: "Hemoglobin A1c: 6.1 %", documentName: "fake.pdf", page: 99 }] });
  const res = await ask(ALICE, { reportIds: [A_DOC], question: "What was the hemoglobin A1c?" });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.status, "answered");
  assert.equal(body.citations[0].documentName, "labs.pdf");
  assert.equal(body.citations[0].page, 2);
  assert.ok(body.disclaimer);
  assert.ok(!JSON.stringify(body).includes("Bob"));
});

test("fabricated quotes are downgraded to an unverified response", async () => {
  reset({ status: "answered", answer: "A1c is 5.0 %.", citations: [{ source: "S1", quote: "Hemoglobin A1c: 5.0 % normal" }] });
  const body = await (await ask(ALICE, { reportIds: [A_DOC], question: "What was the hemoglobin A1c?" })).json();
  assert.equal(body.status, "unverified");
  assert.deepEqual(body.citations, []);
});

test("question with no relevant passages abstains without calling Gemini", async () => {
  reset({});
  const body = await (await ask(ALICE, { reportIds: [A_DOC], question: "Does the patient smoke cigarettes?" })).json();
  assert.equal(body.status, "not_found");
  assert.equal(generated, 0);
});

test("Gemini failure returns 503 and no fabricated answer", async () => {
  reset(new GeminiError("down", { status: 503 }));
  const res = await ask(ALICE, { reportIds: [A_DOC], question: "What was the hemoglobin A1c?" });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).answer, undefined);
});
