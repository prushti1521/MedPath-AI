import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { chunkPages } from "../node-api/src/documents/chunker.js";
import { bm25Rank } from "../node-api/src/documents/retrieval.js";
import { emptyMetric, evaluateRetrieval, percentile } from "./metrics.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", "..");
const datasetPath = path.join(here, "dataset.json");
const datasetBytes = await readFile(datasetPath);
const datasetHash = createHash("sha256").update(datasetBytes).digest("hex");
const dataset = JSON.parse(datasetBytes.toString("utf8"));
const retrievalSourceFiles = [
  "backend-scaffold/backend/node-api/src/documents/retrieval.js",
  "backend-scaffold/backend/node-api/src/documents/chunker.js",
  "backend-scaffold/backend/node-api/src/documents/embeddings.js",
  "backend-scaffold/backend/node-api/src/documents/indexer.js",
  "backend-scaffold/backend/node-api/src/routes/documents.routes.js",
  "backend-scaffold/backend/ai-service/main.py",
  "backend-scaffold/backend/ai-service/rag.py",
];
const retrievalSourceHash = createHash("sha256");
for (const file of retrievalSourceFiles) {
  retrievalSourceHash.update(`${file}\0`);
  retrievalSourceHash.update(await readFile(path.join(root, file)));
}
const retrievalSourceSha256 = retrievalSourceHash.digest("hex");
const resultsPath = path.join(here, "results.json");
const frontendPath = path.join(root, "frontend", "src", "evaluation", "results.json");
async function readPreviousResults(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
const previousResults = await readPreviousResults(resultsPath);
const previousFrontendResults = await readPreviousResults(frontendPath);
const compatiblePreviousResults = [previousResults, previousFrontendResults].find((result) =>
  result?.dataset?.sha256 === datasetHash
  && result?.environment?.documentRetrievalSourceSha256 === retrievalSourceSha256
);
const evaluatedAt = new Date().toISOString();
const preserveMeasuredMetric = (name, reason) => {
  const metric = compatiblePreviousResults?.metrics?.[name];
  return metric?.status === "measured" ? metric : emptyMetric("not_run", reason);
};
const preservedModeRunAt = (mode) => compatiblePreviousResults?.environment?.modeEvaluatedAt?.[mode]
  || compatiblePreviousResults?.evaluatedAt
  || null;
const heldout = JSON.parse(await readFile(path.join(here, "retrieval-heldout.json"), "utf8"));
if (dataset.documents.length !== 30 || dataset.questions.length !== 90) {
  throw new Error(`Expected 30 documents and 90 questions, found ${dataset.documents.length} and ${dataset.questions.length}.`);
}

const passageCorpus = new Map(dataset.documents.map((doc) => [
  doc.id,
  chunkPages(doc.pages.map((page) => ({ page_number: page.pageNumber, text: page.text })))
    .map((chunk) => ({ ...chunk, documentId: doc.id })),
]));
const retrievalLatency = [];
const baselineLatency = [];
const rank = (question, redundancyPenalty) => {
  const candidates = question.documentIds.flatMap((id) => passageCorpus.get(id) || []);
  const start = performance.now();
  const ranked = bm25Rank(candidates, question.question, { redundancyPenalty }).slice(0, 5).map((result) => result.chunk);
  (redundancyPenalty ? retrievalLatency : baselineLatency).push(performance.now() - start);
  return ranked;
};
const retrievalBaseline = evaluateRetrieval(dataset, (question) => rank(question, false));
const retrieval = evaluateRetrieval(dataset, (question) => rank(question, true));
const heldoutCorpus = new Map(heldout.documents.map((doc) => [
  doc.id,
  chunkPages(doc.pages.map((page) => ({ page_number: page.pageNumber, text: page.text })))
    .map((chunk) => ({ ...chunk, documentId: doc.id })),
]));
const rankHeldout = (question, redundancyPenalty) => {
  const candidates = question.documentIds.flatMap((id) => heldoutCorpus.get(id) || []);
  return bm25Rank(candidates, question.question, { redundancyPenalty }).slice(0, 5).map((result) => result.chunk);
};
const heldoutBaseline = evaluateRetrieval(heldout, (question) => rankHeldout(question, false));
const heldoutAdjusted = evaluateRetrieval(heldout, (question) => rankHeldout(question, true));
const showcaseQuestionIds = ["synthetic-01-q1", "synthetic-01-q2", "synthetic-15-q3"];
const showcaseReplay = {
  sourceDatasetSha256: datasetHash,
  capturedAt: new Date().toISOString(),
  mode: "production BM25 lexical top-five replay; no answer-generation call",
  cases: showcaseQuestionIds.map((questionId) => {
    const question = dataset.questions.find((item) => item.id === questionId);
    const docs = new Map(dataset.documents.map((document) => [document.id, document]));
    const candidates = question.documentIds.flatMap((id) => passageCorpus.get(id) || []);
    const retrieved = bm25Rank(candidates, question.question).slice(0, 5).map(({ chunk, score }) => ({
      documentId: chunk.documentId,
      documentName: docs.get(chunk.documentId).filename,
      page: chunk.page_number,
      passage: chunk.content,
      score,
      hasLabeledSupport: question.supportingPassages.some((support) =>
        support.documentId === chunk.documentId
        && support.page === chunk.page_number
        && chunk.content.includes(support.text)
      ),
    }));
    const verifiedExcerpts = question.supportingPassages.flatMap((support) => {
      const retrievedPassage = retrieved.find((passage) =>
        passage.documentId === support.documentId
        && passage.page === support.page
        && passage.passage.includes(support.text)
      );
      return retrievedPassage ? [{
        documentId: retrievedPassage.documentId,
        documentName: retrievedPassage.documentName,
        page: retrievedPassage.page,
        passage: support.text,
      }] : [];
    });
    return {
      questionId,
      question: question.question,
      expected: question.expected,
      expectedAnswer: question.expectedAnswer,
      retrieved,
      verifiedExcerpts,
      expectedSupportCount: question.supportingPassages.length,
    };
  }),
};

const categoryCounts = Object.fromEntries([...new Set(dataset.questions.map((q) => q.category))]
  .map((category) => [category, dataset.questions.filter((q) => q.category === category).length]));
const formatCounts = Object.fromEntries([...new Set(dataset.documents.map((doc) => doc.format))]
  .map((format) => [format, dataset.documents.filter((doc) => doc.format === format).length]));
const layoutCounts = Object.fromEntries([...new Set(dataset.documents.map((doc) => doc.layout))]
  .map((layout) => [layout, dataset.documents.filter((doc) => doc.layout === layout).length]));

let ocr = emptyMetric("not_evaluated", "Run `python benchmark/evaluate_ocr.py`; scanned OCR requires Tesseract.");
try {
  const { spawnSync } = await import("node:child_process");
  const python = process.env.PYTHON || "python";
  const ocrPath = process.platform === "win32" ? "C:\\Program Files\\Tesseract-OCR" : null;
  const currentPath = process.env.Path || process.env.PATH || "";
  const childPath = ocrPath && !currentPath.split(path.delimiter).includes(ocrPath)
    ? `${ocrPath}${path.delimiter}${currentPath}`
    : currentPath;
  const ocrRun = spawnSync(python, [path.join(here, "evaluate_ocr.py"), "--json"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, Path: childPath, PATH: childPath, PYTHONDONTWRITEBYTECODE: "1" },
  });
  if (ocrRun.status === 0) ocr = JSON.parse(ocrRun.stdout);
  else ocr = emptyMetric("unavailable", ocrRun.stderr.trim() || `OCR evaluation exited ${ocrRun.status}.`);
} catch (error) {
  ocr = emptyMetric("unavailable", error.message);
}

const results = {
  schemaVersion: 1,
  dataset: {
    title: dataset.title,
    version: dataset.schemaVersion,
    sha256: datasetHash,
    documentCount: dataset.documents.length,
    questionCount: dataset.questions.length,
    formatCounts,
    layoutCounts,
    categoryCounts,
    safety: dataset.safety,
  },
  evaluatedAt,
  environment: {
    node: process.version,
    retrievalImplementation: "Production BM25 from node-api/src/documents/retrieval.js",
    chunkingImplementation: "Production chunkPages from node-api/src/documents/chunker.js",
    documentRetrievalSourceSha256: retrievalSourceSha256,
    modeEvaluatedAt: {
      lexical: evaluatedAt,
      semantic: preservedModeRunAt("semantic"),
      hybrid: preservedModeRunAt("hybrid"),
    },
    retrievalParameters: {
      topK: 5,
      maxChunkCharacters: 600,
      mode: compatiblePreviousResults
        ? "lexical-only refreshed; compatible semantic and hybrid results preserved"
        : "lexical-only",
      repeatedLinePenalty: "unique non-empty normalized lines / total non-empty lines",
      hybridFusion: compatiblePreviousResults?.environment?.retrievalParameters?.hybridFusion,
    },
  },
  showcaseReplay,
  modes: {
    deterministic: "executed",
    databaseIntegration: compatiblePreviousResults?.modes?.databaseIntegration
      || "not_run by the lexical-only runner; use the guarded local database integration workflow",
    scannedOcr: ocr.status,
    embeddings: compatiblePreviousResults?.modes?.embeddings || "not_run by the lexical-only runner",
    pgvector: compatiblePreviousResults?.modes?.pgvector || "not_run by the lexical-only runner",
    geminiBaselineWithoutContext: "not_run",
    geminiWithDocumentRag: "not_run",
  },
  metrics: {
    ocrFieldAccuracy: ocr.scannedOcrFieldAccuracy || emptyMetric(ocr.status || "unavailable", ocr.reason || "Run `python benchmark/evaluate_ocr.py`."),
    textLayerFieldAccuracy: ocr.textLayerFieldAccuracy || emptyMetric("not_evaluated", "Run `python benchmark/evaluate_ocr.py`."),
    lexicalRecallAt5: { status: "measured", value: retrieval.recallAt5, hits: retrieval.hits, total: retrieval.total, byCategory: retrieval.byCategory },
    lexicalRecallAt5Baseline: { status: "measured", value: retrievalBaseline.recallAt5, hits: retrievalBaseline.hits, total: retrievalBaseline.total, byCategory: retrievalBaseline.byCategory },
    lexicalRecallAt5Heldout: {
      status: "measured",
      description: heldout.description,
      baseline: { value: heldoutBaseline.recallAt5, hits: heldoutBaseline.hits, total: heldoutBaseline.total },
      adjusted: { value: heldoutAdjusted.recallAt5, hits: heldoutAdjusted.hits, total: heldoutAdjusted.total },
    },
    semanticRecallAt5: preserveMeasuredMetric(
      "semanticRecallAt5",
      "The lexical-only runner did not measure semantic Recall@5; no compatible vector benchmark result was available to preserve."
    ),
    hybridRecallAt5: preserveMeasuredMetric(
      "hybridRecallAt5",
      "The lexical-only runner did not measure hybrid Recall@5; no compatible vector benchmark result was available to preserve."
    ),
    answerCorrectness: emptyMetric("not_evaluated", "Live Gemini evaluation was not run."),
    citationSupportRate: emptyMetric("not_evaluated", "No live model citations were generated for this benchmark run."),
    appropriateAbstentionRate: emptyMetric("not_evaluated", "Live Gemini evaluation was not run."),
    endToEndSuccessRate: emptyMetric("not_evaluated", "The OCR, embedding, Gemini, and disposable database services were not run as one benchmark workflow."),
    responseLatencyMs: {
      status: "not_evaluated",
      median: null,
      p95: null,
      reason: "No live model response was generated.",
    },
    lexicalRetrievalLatencyMs: {
      status: "measured",
      median: percentile(retrievalLatency, 50),
      p95: percentile(retrievalLatency, 95),
      unit: "ms",
      samples: retrievalLatency.length,
    },
    lexicalRetrievalBaselineLatencyMs: {
      status: "measured",
      median: percentile(baselineLatency, 50),
      p95: percentile(baselineLatency, 95),
      unit: "ms",
      samples: baselineLatency.length,
    },
    semanticRetrievalLatencyMs: preserveMeasuredMetric(
      "semanticRetrievalLatencyMs",
      "The lexical-only runner did not measure semantic retrieval latency; no compatible vector benchmark result was available to preserve."
    ),
    hybridRetrievalLatencyMs: preserveMeasuredMetric(
      "hybridRetrievalLatencyMs",
      "The lexical-only runner did not measure hybrid retrieval latency; no compatible vector benchmark result was available to preserve."
    ),
    baselineComparison: emptyMetric("not_run", "Gemini API access was not used."),
  },
};

await mkdir(path.dirname(frontendPath), { recursive: true });
await writeFile(resultsPath, `${JSON.stringify(results, null, 2)}\n`, "utf8");
await writeFile(frontendPath, `${JSON.stringify(results, null, 2)}\n`, "utf8");
console.log(JSON.stringify({
  dataset: results.dataset,
  lexicalRecallAt5: results.metrics.lexicalRecallAt5,
  lexicalRecallAt5Baseline: results.metrics.lexicalRecallAt5Baseline,
  lexicalRecallAt5Heldout: results.metrics.lexicalRecallAt5Heldout,
  semanticRecallAt5: results.metrics.semanticRecallAt5,
  hybridRecallAt5: results.metrics.hybridRecallAt5,
  textLayerFieldAccuracy: results.metrics.textLayerFieldAccuracy,
  scannedOcrFieldAccuracy: results.metrics.ocrFieldAccuracy,
  lexicalRetrievalLatencyMs: results.metrics.lexicalRetrievalLatencyMs,
  semanticRetrievalLatencyMs: results.metrics.semanticRetrievalLatencyMs,
  hybridRetrievalLatencyMs: results.metrics.hybridRetrievalLatencyMs,
  resultsPath,
}, null, 2));
