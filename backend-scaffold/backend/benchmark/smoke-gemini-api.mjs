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
const reuseDemoReports = process.env.MEDPATH_LIVE_SMOKE_REUSE_DEMO === "1";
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

function assertVerifiedCitations(answer, expectedReportIds, expectedPassages = [], minimum = 1) {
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
  for (const expected of expectedPassages) {
    const normalizedExpected = expected.toLowerCase().replace(/\s+/g, " ").trim();
    assert(
      answer.citations.some((citation) => citation.passage.toLowerCase().replace(/\s+/g, " ").includes(normalizedExpected)),
      "A required supporting passage was not quoted by the returned citations."
    );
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
  let fixtureDirectory = null;
  if (!reuseDemoReports) {
    fixtureDirectory = await mkdtemp(path.join(tmpdir(), "medpath-live-smoke-"));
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
  }

  const uploaded = [];
  let failure;
  try {
    const health = await fetch(new URL("/health", apiBase));
    assert(health.ok, `Local Express health check returned ${health.status}.`);

    if (reuseDemoReports) {
      const listing = await request("/reports");
      const reports = Array.isArray(listing) ? listing : listing?.reports;
      assert(Array.isArray(reports), "Could not enumerate the authenticated user's local demo reports.");
      const requiredFiles = [
        "01_supported_lab_report.pdf",
        "02_followup_summary.pdf",
        "03_conflicting_medication_draft.pdf",
        "04_scanned_lab_report.pdf",
      ];
      for (const filename of requiredFiles) {
        const report = reports.find((item) => item.original_name === filename);
        assert(report?.id, `The prepared demo account is missing ${filename}.`);
        await pollReport(report.id);
        uploaded.push({ syntheticId: filename, reportId: report.id, filename });
      }
    } else {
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
    }

    const processingStarted = performance.now();
    if (!reuseDemoReports) {
      for (const report of uploaded) {
        const status = await pollReport(report.reportId);
        console.log(`OCR/indexing: ${report.filename} completed (${status.pageCount} pages).`);
      }
    }
    const extractionAndIndexingMs = performance.now() - processingStarted;

    const reportId = (id) => uploaded.find((item) => item.syntheticId === id)?.reportId;
    const benchmarkQuestion = (id) => {
      const question = dataset.questions.find((item) => item.id === id);
      assert(question, `Missing synthetic question ${id}.`);
      return question;
    };
    const demoByFilename = (filename) => uploaded.find((item) => item.filename === filename)?.reportId;
    const scenarios = reuseDemoReports
      ? [
        {
          name: "supported evidence",
          reportIds: [demoByFilename("01_supported_lab_report.pdf")],
          question: "What fictional demo marker result is recorded?",
          expectedStatus: "answered",
          expectedPassages: ["Fictional demo marker result: 6.4 units."],
        },
        {
          name: "missing evidence",
          reportIds: [demoByFilename("01_supported_lab_report.pdf")],
          question: "What blood type is recorded in this report?",
          expectedStatus: "not_found",
          expectedPassages: [],
        },
        {
          name: "conflicting evidence",
          reportIds: [
            demoByFilename("02_followup_summary.pdf"),
            demoByFilename("03_conflicting_medication_draft.pdf"),
          ],
          question: "What ExampleDrug dose is listed across these two fictional reports?",
          expectedStatus: "conflicting",
          expectedPassages: [
            "Current fictional medication list: ExampleDrug 250 mg once daily.",
            "Draft fictional medication entry: ExampleDrug 500 mg once daily.",
          ],
        },
        {
          name: "scanned report evidence",
          reportIds: [demoByFilename("04_scanned_lab_report.pdf")],
          question: "What fictional demo marker result is recorded in the scanned report?",
          expectedStatus: "answered",
          expectedPassages: ["Fictional demo marker result: 7.2 units."],
        },
      ]
      : [
        { name: "supported evidence", id: "synthetic-01-q1", reportIds: ["synthetic-01"], expectedStatus: "answered" },
        { name: "missing evidence", id: "synthetic-01-q2", reportIds: ["synthetic-01"], expectedStatus: "not_found" },
        { name: "conflicting evidence", id: "synthetic-15-q3", reportIds: ["synthetic-15", "synthetic-16"], expectedStatus: "conflicting" },
        { name: "scanned report evidence", id: "synthetic-15-q1", reportIds: ["synthetic-15"], expectedStatus: "answered" },
      ].map((scenario) => {
        const question = benchmarkQuestion(scenario.id);
        return {
          ...scenario,
          question: question.question,
          expectedPassages: question.supportingPassages.map((passage) => passage.text),
          reportIds: scenario.reportIds.map(reportId),
        };
      });
    const measurements = [];
    for (const scenario of scenarios) {
      assert(scenario.reportIds.every(Boolean), `A report selection is missing for ${scenario.name}.`);
      const requestStarted = performance.now();
      const answer = await request("/documents/ask", {
        method: "POST",
        body: JSON.stringify({ reportIds: scenario.reportIds, question: scenario.question }),
      });
      const wallLatencyMs = performance.now() - requestStarted;
      assert(answer.status === scenario.expectedStatus, `${scenario.name} returned ${answer.status}, expected ${scenario.expectedStatus}.`);
      if (scenario.expectedStatus === "answered") {
        assertVerifiedCitations(answer, scenario.reportIds, scenario.expectedPassages);
      } else if (scenario.expectedStatus === "not_found") {
        assert(!answer.citations?.length, "Missing-evidence answer unexpectedly returned citations.");
      } else {
        assertVerifiedCitations(answer, scenario.reportIds, scenario.expectedPassages, 2);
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
      mode: reuseDemoReports
        ? "live authenticated Express API; reuses prepared synthetic demo reports"
        : "live authenticated Express API; generated synthetic reports only",
      modelResponses: measurements,
      extractionAndIndexingMs: Number(extractionAndIndexingMs.toFixed(1)),
      totalWorkflowWallMs: Number((performance.now() - startedAt).toFixed(1)),
    }, null, 2));
  } catch (error) {
    failure = error;
  } finally {
    const cleanupFailures = [];
    for (const report of reuseDemoReports ? [] : uploaded) {
      try {
        await request(`/reports/${report.reportId}`, { method: "DELETE" });
      } catch (error) {
        cleanupFailures.push(`${report.filename}: ${error.message}`);
      }
    }
    if (fixtureDirectory) await rm(fixtureDirectory, { recursive: true, force: true });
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
