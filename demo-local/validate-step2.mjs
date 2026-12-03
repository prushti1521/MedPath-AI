// Local live validation (no Gemini): auth -> upload -> OCR -> chunk indexing -> real 384-d embeddings
// -> pgvector retrieval -> ownership. Run only through `demo.ps1 validate` so the demo guard is active.
import { createRequire } from "node:module";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";

if (process.env.MEDPATH_DEMO_ACTIVE !== "1") throw new Error("Run through demo.ps1 so the isolation guard is active.");
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const nodeApi = path.join(root, "backend-scaffold", "backend", "node-api");
const benchmark = path.join(root, "backend-scaffold", "backend", "benchmark");
const require = createRequire(path.join(nodeApi, "package.json"));
const { Client } = require("pg");
const docs = await import(pathToFileURL(path.join(nodeApi, "src", "documents", "retrieval.js")).href);
const emb = await import(pathToFileURL(path.join(nodeApi, "src", "documents", "embeddings.js")).href);

const api = "http://127.0.0.1:4100";
const keep = process.argv.includes("--keep");
const dataset = JSON.parse(await readFile(path.join(benchmark, "dataset.json"), "utf8"));
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim();
const results = { checks: [], failures: [] };
const check = (name, ok, detail = "") => {
  results.checks.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) results.failures.push(name);
};

async function http(endpoint, { token, method = "GET", json, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (json) headers["Content-Type"] = "application/json";
  const response = await fetch(api + endpoint, { method, headers, body: form ?? (json ? JSON.stringify(json) : undefined) });
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function account(email, passwordFile) {
  let password;
  try { password = readFileSync(passwordFile, "utf8").trim(); } catch { password = null; }
  if (password) {
    const login = await http("/auth/login", { method: "POST", json: { email, password } });
    if (login.status === 200) return { token: login.body.token, id: login.body.user.id, created: false };
  }
  password = crypto.randomBytes(18).toString("base64url");
  const registered = await http("/auth/register", { method: "POST", json: { email, password, fullName: "Demo Judge (fictional)" } });
  if (registered.status !== 201) throw new Error(`Registration failed with ${registered.status}`);
  const { writeFileSync } = await import("node:fs");
  writeFileSync(passwordFile, password + "\n", { mode: 0o600 });
  return { token: registered.body.token, id: registered.body.user.id, created: true };
}

const secretsDir = path.join(homedir(), ".medpath-demo");
const owner = await account("synthetic.demo@example.test", path.join(secretsDir, "demo-account.txt"));
const stranger = await account("synthetic.intruder@example.test", path.join(secretsDir, "intruder-account.txt"));
check("synthetic accounts authenticate through /auth", Boolean(owner.token && stranger.token), owner.created ? "owner account created" : "owner account reused");

const unauth = await http("/reports");
check("unauthenticated request rejected", unauth.status === 401, `status ${unauth.status}`);

// Start from a clean slate for this synthetic account (disposable database only).
const existing = await http("/reports", { token: owner.token });
for (const report of Array.isArray(existing.body) ? existing.body : existing.body?.reports || []) {
  await http(`/reports/${report.id}`, { token: owner.token, method: "DELETE" });
}

const fixtureDir = await mkdtemp(path.join(tmpdir(), "medpath-step2-"));
const python = process.env.MEDPATH_DEMO_PYTHON || "python";
const fx = spawnSync(python, [path.join(benchmark, "fixtures.py"), "--output-dir", fixtureDir], { encoding: "utf8" });
if (fx.status !== 0) throw new Error(`fixture generation failed: ${fx.stderr}`);

// A single-process CPU service times out when ~30 uploads arrive at once (observed), so upload in small waves.
const WAVE = Number(process.env.MEDPATH_DEMO_WAVE || 2);
const uploaded = new Map();
const finished = new Map();
const uploadStarted = performance.now();
for (let i = 0; i < dataset.documents.length; i += WAVE) {
  const wave = [];
  for (const doc of dataset.documents.slice(i, i + WAVE)) {
    const form = new FormData();
    form.append("file", new Blob([await readFile(path.join(fixtureDir, doc.filename))], { type: "application/pdf" }), doc.filename);
    form.append("reportType", "other");
    const res = await http("/reports/upload", { token: owner.token, method: "POST", form });
    if (res.status !== 201 && res.status !== 200) throw new Error(`upload ${doc.filename} -> ${res.status} ${JSON.stringify(res.body)}`);
    const item = { reportId: res.body.report.id, doc };
    uploaded.set(doc.id, item);
    wave.push([doc.id, item]);
  }
  const deadline = Date.now() + 5 * 60 * 1000;
  while (wave.some(([id]) => !finished.has(id)) && Date.now() < deadline) {
    for (const [id, item] of wave) {
      if (finished.has(id)) continue;
      const s = await http(`/reports/${item.reportId}/status`, { token: owner.token });
      if (["completed", "failed"].includes(s.body?.status)) finished.set(id, s.body);
    }
    // Keep status polling below the API's shared 300-request/15-minute limit.
    await new Promise((r) => setTimeout(r, 10000));
  }
}
check("30 synthetic PDFs uploaded through authenticated Express API", uploaded.size === 30, `${[...uploaded.values()].filter((u) => u.doc.format === "scanned_pdf").length} scanned, waves of ${WAVE}`);
const processingMs = performance.now() - uploadStarted;
const failed = [...finished].filter(([, s]) => s.status === "failed");
check("all documents finished processing", finished.size === uploaded.size && failed.length === 0, `${finished.size - failed.length}/${uploaded.size} completed in ${(processingMs / 1000).toFixed(1)}s (upload + OCR + chunking + embeddings)`);

// OCR fidelity: every supporting passage should appear in the stored extraction.
const ocrStats = { text_pdf: { total: 0, found: 0 }, scanned_pdf: { total: 0, found: 0 } };
const ocrMisses = [];
const textFetchFailures = [];
const methods = { "text-layer": 0, ocr: 0 };
for (const [id, item] of uploaded) {
  const text = await http(`/reports/${item.reportId}/text`, { token: owner.token });
  const pages = text.body?.pages;
  if (text.status !== 200 || !Array.isArray(pages) || !pages.length) {
    textFetchFailures.push({ id, status: text.status });
    continue;
  }
  for (const p of pages) methods[p.method] = (methods[p.method] || 0) + 1;
  const passages = dataset.questions
    .filter((q) => q.documentIds?.includes(id) || q.documentId === id)
    .flatMap((q) => q.supportingPassages || [])
    .filter((passage) => passage.documentId === id);
  const uniquePassages = new Map(passages.map((passage) => [`${passage.page}:${passage.text}`, passage]));
  for (const passage of uniquePassages.values()) {
    ocrStats[item.doc.format].total++;
    const pageText = pages.find((page) => page.page_number === passage.page)?.text || "";
    if (norm(pageText).includes(norm(passage.text))) ocrStats[item.doc.format].found++;
    else ocrMisses.push({ id, format: item.doc.format, page: passage.page, expected: passage.text });
  }
}
const scannedOcrPages = methods.ocr;
check("report text API returned extracted pages", textFetchFailures.length === 0,
  textFetchFailures.length ? textFetchFailures.map(({ id, status }) => `${id}: HTTP ${status}`).join(", ") : `${uploaded.size}/${uploaded.size} reports`);
console.log(`OCR extraction — text-layer passages ${ocrStats.text_pdf.found}/${ocrStats.text_pdf.total}; scanned (Tesseract) passages ${ocrStats.scanned_pdf.found}/${ocrStats.scanned_pdf.total}; pages by method ${JSON.stringify(methods)}`);
for (const miss of ocrMisses.slice(0, 15)) console.log(`   OCR miss ${miss.id}: "${miss.expected}"`);
check("Tesseract produced page text for scanned PDFs", scannedOcrPages > 0 && ocrStats.scanned_pdf.found > 0, `${scannedOcrPages} pages OCR'd`);
check("supporting passages preserved in extracted report text",
  ocrStats.text_pdf.found + ocrStats.scanned_pdf.found === ocrStats.text_pdf.total + ocrStats.scanned_pdf.total,
  `${ocrStats.text_pdf.found + ocrStats.scanned_pdf.found}/${ocrStats.text_pdf.total + ocrStats.scanned_pdf.total} passages`);

// Database-level checks on real embeddings.
const db = new Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const reportIds = [...uploaded.values()].map((u) => u.reportId);
const counts = (await db.query(
  `SELECT count(*)::int AS chunks, count(embedding)::int AS embedded, min(vector_dims(embedding)) AS min_dim, max(vector_dims(embedding)) AS max_dim
   FROM document_chunks WHERE report_id = ANY($1::uuid[])`, [reportIds])).rows[0];
check("chunks indexed with real 384-dimensional embeddings", counts.chunks > 0 && counts.chunks === counts.embedded && counts.min_dim === 384 && counts.max_dim === 384,
  `${counts.embedded}/${counts.chunks} chunks embedded; vector_dims ${counts.min_dim}-${counts.max_dim}`);
const perReportCoverage = (await db.query(
  `SELECT r.id, count(c.id)::int AS chunks, count(c.embedding)::int AS embedded, r.extraction_warnings
   FROM medical_reports r
   LEFT JOIN document_chunks c ON c.report_id = r.id AND c.user_id = r.user_id
   WHERE r.id = ANY($1::uuid[]) AND r.user_id = $2
   GROUP BY r.id, r.extraction_warnings`,
  [reportIds, owner.id])).rows;
const degradedReports = perReportCoverage.filter((report) => report.chunks > report.embedded);
const degradedWarningsMissing = degradedReports.filter((report) =>
  !Array.isArray(report.extraction_warnings)
  || !report.extraction_warnings.some((warning) => /Semantic indexing is incomplete/.test(warning))
);
const reportIdByDocument = new Map([...uploaded].map(([documentId, item]) => [documentId, item.reportId]));
const reportCoverageById = new Map(perReportCoverage.map((report) => [report.id, report]));
const questionsWithEmbeddings = dataset.questions.filter((question) => question.expected !== "abstain" && question.documentIds
  .some((documentId) => reportCoverageById.get(reportIdByDocument.get(documentId))?.embedded > 0)).length;
const embeddingCoverage = counts.chunks ? counts.embedded / counts.chunks : 0;
console.log(`Embedding coverage — ${counts.embedded}/${counts.chunks} chunks (${(embeddingCoverage * 100).toFixed(1)}%); ${degradedReports.length}/${perReportCoverage.length} reports degraded; ${degradedWarningsMissing.length} missing diagnostic warnings`);
for (const report of degradedReports) {
  const warnings = Array.isArray(report.extraction_warnings) ? report.extraction_warnings : [];
  console.log(`   degraded report: ${report.embedded}/${report.chunks} chunks embedded; report warning=${warnings.some((warning) => /Semantic indexing is incomplete/.test(warning)) ? "present" : "missing"}`);
}
check("incomplete semantic indexing is reported to the user", degradedWarningsMissing.length === 0,
  `${degradedReports.length} degraded reports; ${degradedWarningsMissing.length} without a warning`);

const query = (sql, params) => db.query(sql, params);
const embedQuery = async (q) => (await emb.embedTexts([q]))[0];
const vectorEnabled = (await db.query("SELECT 1 FROM pg_extension WHERE extname='vector'")).rowCount === 1;
check("pgvector extension active", vectorEnabled);

const tiers = {};
const cats = {};
const hit = (chunks, passages) => passages.some((p) => chunks.some((c) => norm(c.content).includes(norm(p.text))));
let sampleTop;
for (const q of dataset.questions) {
  if (q.expected === "abstain") continue;
  const item = uploaded.get(q.documentId);
  const base = { userId: owner.id, reportIds: q.documentIds.map((d) => uploaded.get(d).reportId), question: q.question, k: 5 };
  const lex = await docs.retrieveChunks(base, { query });
  const hyb = await docs.retrieveChunks(base, { query, embedQuery, vectorEnabled });
  const bucket = (cats[q.category] ||= { total: 0, lexical: 0, hybrid: 0, hybridMode: 0 });
  bucket.total++;
  if (hit(lex.chunks, q.supportingPassages)) bucket.lexical++;
  if (hit(hyb.chunks, q.supportingPassages)) bucket.hybrid++;
  if (hyb.mode === "hybrid") bucket.hybridMode++;
  sampleTop ||= { question: q.question, mode: hyb.mode, top: hyb.chunks[0]?.content?.slice(0, 80) };
}
const sum = (key) => Object.values(cats).reduce((a, c) => a + c[key], 0);
console.log("Retrieval Recall@5 on real indexed corpus (per-document scope):");
for (const [cat, c] of Object.entries(cats)) console.log(`   ${cat}: lexical ${c.lexical}/${c.total}, hybrid ${c.hybrid}/${c.total} (hybrid mode used ${c.hybridMode}/${c.total})`);
console.log(`   overall: lexical ${sum("lexical")}/${sum("total")}, hybrid ${sum("hybrid")}/${sum("total")}`);
check("hybrid retrieval coverage matches embedded report scope", sum("hybridMode") === questionsWithEmbeddings,
  `${sum("hybridMode")}/${sum("total")} hybrid; ${sum("total") - sum("hybridMode")} lexical fallback`);

// Pure pgvector cosine query with a real query embedding, owner-scoped.
const probe = dataset.questions.find((q) => q.id === "synthetic-01-q1");
const probeVec = `[${(await embedQuery(probe.question)).join(",")}]`;
const nearest = await db.query(
  `SELECT page_number, left(content, 60) AS c, embedding <=> $3::vector AS d FROM document_chunks
   WHERE user_id = $1 AND report_id = $2 ORDER BY embedding <=> $3::vector LIMIT 3`,
  [owner.id, uploaded.get(probe.documentId).reportId, probeVec]);
check("pgvector cosine query returns ordered results from real embeddings", nearest.rowCount > 0 && nearest.rows.every((r, i, a) => i === 0 || a[i - 1].d <= r.d),
  `top distance ${Number(nearest.rows[0]?.d).toFixed(4)}`);
const crossOwner = await db.query(
  `SELECT count(*)::int AS n FROM document_chunks WHERE user_id = $1 AND report_id = ANY($2::uuid[])`, [stranger.id, reportIds]);
check("owner-scoped SQL returns nothing for another user", crossOwner.rows[0].n === 0);

// Ownership over HTTP (no Gemini involved: these are rejected before generation).
const target = uploaded.get("synthetic-01").reportId;
for (const [label, ep, method, json] of [
  ["status", `/reports/${target}/status`, "GET"],
  ["extracted text", `/reports/${target}/text`, "GET"],
  ["file download", `/reports/${target}/file`, "GET"],
  ["delete", `/reports/${target}`, "DELETE"],
  ["document ask", "/documents/ask", "POST", { reportIds: [target], question: "What marker value is recorded?" }],
]) {
  const res = await http(ep, { token: stranger.token, method, json });
  check(`other user cannot access report (${label})`, [403, 404].includes(res.status), `status ${res.status}`);
}
const stillThere = await http(`/reports/${target}/status`, { token: owner.token });
check("owner report intact after intruder delete attempt", stillThere.status === 200 && stillThere.body.status === "completed");

// Answer generation needs Gemini; with credentials blank it must fail closed without a network call.
const ask = await http("/documents/ask", { token: owner.token, method: "POST", json: { reportIds: [target], question: "What fictional marker value is recorded?" } });
check("/documents/ask fails closed without Gemini (no fabricated answer)", ask.status === 503 && !ask.body?.answer, `status ${ask.status}`);
const invalid = await http("/documents/ask", { token: owner.token, method: "POST", json: { reportIds: [], question: "x" } });
check("/documents/ask validates input", invalid.status === 400, `status ${invalid.status}`);

console.log(JSON.stringify({
  sampleTop,
  uploads: uploaded.size,
  processed: finished.size - failed.length,
  processingMs: Number(processingMs.toFixed(1)),
  chunks: counts.chunks,
  embeddedChunks: counts.embedded,
  embeddingCoverage: Number(embeddingCoverage.toFixed(4)),
  degradedReports: degradedReports.length,
  hybridQueries: sum("hybridMode"),
  lexicalFallbackQueries: sum("total") - sum("hybridMode"),
  lexicalRecallAt5: `${sum("lexical")}/${sum("total")}`,
  hybridRecallAt5: `${sum("hybrid")}/${sum("total")}`,
  embeddingWarnings: degradedReports.length,
  scannedPages: scannedOcrPages,
}));
if (!keep) {
  for (const { reportId } of uploaded.values()) await http(`/reports/${reportId}`, { token: owner.token, method: "DELETE" });
  const left = await db.query("SELECT count(*)::int AS n FROM document_chunks WHERE report_id = ANY($1::uuid[])", [reportIds]);
  check("deletion cleanup removed all chunks", left.rows[0].n === 0, `${left.rows[0].n} chunks remain`);
}
await db.end();
await rm(fixtureDir, { recursive: true, force: true });
console.log(`\n${results.checks.length - results.failures.length}/${results.checks.length} checks passed${results.failures.length ? `; FAILED: ${results.failures.join("; ")}` : ""}`);
process.exitCode = results.failures.length ? 1 : 0;
