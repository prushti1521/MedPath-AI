import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataset = JSON.parse(await readFile(path.join(here, "dataset.json"), "utf8"));
const requiredDocuments = ["synthetic-01", "synthetic-15", "synthetic-16"];
const apiBase = process.env.MEDPATH_LIVE_SMOKE_API_URL;
const token = process.env.MEDPATH_LIVE_SMOKE_TOKEN;
const allowDisposable = process.env.MEDPATH_LIVE_SMOKE_DISPOSABLE === "1";
const processingTimeoutMs = Number(process.env.MEDPATH_LIVE_SMOKE_PROCESSING_TIMEOUT_MS || 180000);

function configurationError() {
  if (!allowDisposable) return "Set MEDPATH_LIVE_SMOKE_DISPOSABLE=1 only after confirming the local API uses a disposable database.";
  if (!apiBase || !token) return "Set MEDPATH_LIVE_SMOKE_API_URL and MEDPATH_LIVE_SMOKE_TOKEN; credentials are read from the environment and never printed.";
  let url;
  try {
    url = new URL(apiBase);
  } catch {
    return "MEDPATH_LIVE_SMOKE_API_URL must be a valid loopback URL.";
  }
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(url.hostname)
    || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    return "Refusing to run unless MEDPATH_LIVE_SMOKE_API_URL is an HTTP localhost or 127.0.0.1 root URL.";
  }
  if (!Number.isFinite(processingTimeoutMs) || processingTimeoutMs < 1000) {
    return "MEDPATH_LIVE_SMOKE_PROCESSING_TIMEOUT_MS must be at least 1000.";
  }
  return null;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function request(endpoint, options = {}) {
  const response = await fetch(new URL(endpoint, apiBase), {
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      Authorization: `Bearer ${token}`,
      ...options.headers,
    },
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`${options.method || "GET"} ${endpoint} returned ${response.status}: ${body?.error || body?.detail || "request failed"}`);
  }
  return body;
}

async function pollReport(reportId) {
  const deadline = Date.now() + processingTimeoutMs;
  while (Date.now() < deadline) {
    const status = await request(`/reports/${reportId}/status`);
    if (status.status === "completed") return status;
    if (status.status === "failed") throw new Error(`Synthetic report ${reportId} processing failed: ${status.error || "unknown extraction error"}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Synthetic report ${reportId} did not finish within ${processingTimeoutMs} ms.`);
}

function assertVerifiedCitations(answer, expectedReportIds, minimum = 1) {
  assert(Array.isArray(answer.citations) && answer.citations.length >= minimum, "Expected verified citations were not returned.");
  for (const citation of answer.citations) {
    assert(expectedReportIds.includes(citation.reportId), "Citation references a report outside the selected synthetic reports.");
    assert(typeof citation.documentName === "string" && citation.documentName.length > 0, "Citation is missing its backend document name.");
    assert(Number.isInteger(citation.page) && citation.page > 0, "Citation is missing a valid page number.");
    assert(typeof citation.passage === "string" && citation.passage.length >= 8, "Citation is missing its exact supporting excerpt.");
    const normalizedContext = String(citation.context || "").toLowerCase().replace(/\s+/g, " ");
    const normalizedPassage = citation.passage.toLowerCase().replace(/\s+/g, " ").trim();
    assert(normalizedContext.includes(normalizedPassage), "Citation excerpt is not present in the returned source context.");
  }
}

async function run() {
  const configurationIssue = configurationError();
  if (configurationIssue) {
    console.error(`NOT RUN: ${configurationIssue}`);
    process.exitCode = 2;
    return;
  }

  const startedAt = performance.now();
  const fixtureDirectory = await mkdtemp(path.join(tmpdir(), "medpath-live-smoke-"));
  const python = process.env.PYTHON || "python";
  const fixtureResult = spawnSync(python, [
    path.join(here, "fixtures.py"),
    "--output-dir",
    fixtureDirectory,
  ], { encoding: "utf8", windowsHide: true });
  if (fixtureResult.error || fixtureResult.status !== 0) {
    await rm(fixtureDirectory, { recursive: true, force: true });
    throw new Error(`Could not generate fictional PDF fixtures: ${fixtureResult.error?.message || fixtureResult.stderr || `exit ${fixtureResult.status}`}`);
  }

  const uploaded = [];
  let failure;
  try {
    const health = await fetch(new URL("/health", apiBase));
    assert(health.ok, `Local Express health check returned ${health.status}.`);

    for (const id of requiredDocuments) {
      const document = dataset.documents.find((item) => item.id === id);
      assert(document, `Missing synthetic document ${id}.`);
      const bytes = await readFile(path.join(fixtureDirectory, document.filename));
      const form = new FormData();
      form.append("file", new Blob([bytes], { type: "application/pdf" }), document.filename);
      form.append("reportType", "other");
      const result = await request("/reports/upload", { method: "POST", body: form });
      assert(result.report?.id, `Upload did not return a report ID for ${document.filename}.`);
      uploaded.push({ syntheticId: id, reportId: result.report.id, filename: document.filename });
    }

    const processingStarted = performance.now();
    for (const report of uploaded) {
      const status = await pollReport(report.reportId);
      console.log(`OCR/indexing: ${report.filename} completed (${status.pageCount} pages).`);
    }
    const extractionAndIndexingMs = performance.now() - processingStarted;

    const supportedReport = uploaded.find((item) => item.syntheticId === "synthetic-01");
    const missingReport = supportedReport;
    const conflictReports = uploaded.filter((item) => ["synthetic-15", "synthetic-16"].includes(item.syntheticId));
    const scenarios = [
      {
        name: "supported evidence",
        reportIds: [supportedReport.reportId],
        question: "What fictional marker value is recorded?",
        expectedStatus: "answered",
      },
      {
        name: "missing evidence",
        reportIds: [missingReport.reportId],
        question: "What blood type is listed for this fictional person?",
        expectedStatus: "not_found",
      },
      {
        name: "conflicting evidence",
        reportIds: conflictReports.map((item) => item.reportId),
        question: "What SampleDrug dose is listed across the two selected records?",
        expectedStatus: "conflicting",
      },
    ];
    const measurements = [];
    for (const scenario of scenarios) {
      const requestStarted = performance.now();
      const answer = await request("/documents/ask", {
        method: "POST",
        body: JSON.stringify({ reportIds: scenario.reportIds, question: scenario.question }),
      });
      const wallLatencyMs = performance.now() - requestStarted;
      assert(answer.status === scenario.expectedStatus, `${scenario.name} returned ${answer.status}, expected ${scenario.expectedStatus}.`);
      if (scenario.expectedStatus === "answered") {
        assertVerifiedCitations(answer, scenario.reportIds);
      } else if (scenario.expectedStatus === "not_found") {
        assert(!answer.citations?.length, "Missing-evidence answer unexpectedly returned citations.");
      } else {
        assertVerifiedCitations(answer, scenario.reportIds, 2);
        assert(new Set(answer.citations.map((citation) => citation.reportId)).size >= 2, "Conflict citations do not cover both selected reports.");
      }
      measurements.push({
        scenario: scenario.name,
        status: answer.status,
        serverLatencyMs: answer.latencyMs,
        requestWallLatencyMs: Number(wallLatencyMs.toFixed(1)),
        citationCount: answer.citations?.length || 0,
        retrievalMode: answer.retrieval?.mode || "unknown",
      });
    }

    console.log(JSON.stringify({
      status: "passed",
      mode: "live authenticated Express API; synthetic reports only",
      modelResponses: measurements,
      extractionAndIndexingMs: Number(extractionAndIndexingMs.toFixed(1)),
      totalWorkflowWallMs: Number((performance.now() - startedAt).toFixed(1)),
    }, null, 2));
  } catch (error) {
    failure = error;
  } finally {
    const cleanupFailures = [];
    for (const report of uploaded) {
      try {
        await request(`/reports/${report.reportId}`, { method: "DELETE" });
      } catch (error) {
        cleanupFailures.push(`${report.filename}: ${error.message}`);
      }
    }
    await rm(fixtureDirectory, { recursive: true, force: true });
    if (cleanupFailures.length) {
      failure = new Error([failure?.message, `Synthetic report cleanup failed: ${cleanupFailures.join("; ")}`].filter(Boolean).join("\n"));
    }
  }

  if (failure) throw failure;
}

run().catch((error) => {
  console.error(`FAILED: ${error.message}`);
  process.exitCode = 1;
});
