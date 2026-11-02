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
  const ocrRun = spawnSync(python, [path.join(here, "evaluate_ocr.py"), "--json"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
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
  evaluatedAt: new Date().toISOString(),
  environment: {
    node: process.version,
    retrievalImplementation: "Production BM25 from node-api/src/documents/retrieval.js",
    chunkingImplementation: "Production chunkPages from node-api/src/documents/chunker.js",
    retrievalParameters: { topK: 5, maxChunkCharacters: 600, mode: "lexical-only", repeatedLinePenalty: "unique non-empty normalized lines / total non-empty lines" },
  },
  showcaseReplay,
  modes: {
    deterministic: "executed",
    databaseIntegration: "run separately with npm run test:benchmark and BENCHMARK_DATABASE_URL pointing to a disposable database",
    scannedOcr: ocr.status,
    embeddings: "not_run",
    pgvector: "unavailable",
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
    semanticRecallAt5: emptyMetric("unavailable", "pgvector extension is not installed in the available PostgreSQL environment."),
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
    baselineComparison: emptyMetric("not_run", "Gemini API access was not used."),
  },
};

const resultsPath = path.join(here, "results.json");
const frontendPath = path.join(root, "frontend", "src", "evaluation", "results.json");
await mkdir(path.dirname(frontendPath), { recursive: true });
await writeFile(resultsPath, `${JSON.stringify(results, null, 2)}\n`, "utf8");
await writeFile(frontendPath, `${JSON.stringify(results, null, 2)}\n`, "utf8");
console.log(JSON.stringify({
  dataset: results.dataset,
  lexicalRecallAt5: results.metrics.lexicalRecallAt5,
  lexicalRecallAt5Baseline: results.metrics.lexicalRecallAt5Baseline,
  lexicalRecallAt5Heldout: results.metrics.lexicalRecallAt5Heldout,
  textLayerFieldAccuracy: results.metrics.textLayerFieldAccuracy,
  scannedOcrFieldAccuracy: results.metrics.ocrFieldAccuracy,
  lexicalRetrievalLatencyMs: results.metrics.lexicalRetrievalLatencyMs,
  resultsPath,
}, null, 2));
