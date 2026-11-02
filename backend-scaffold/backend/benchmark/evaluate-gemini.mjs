import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";
import { chunkPages } from "../node-api/src/documents/chunker.js";
import { bm25Rank } from "../node-api/src/documents/retrieval.js";
import { generateJson, geminiModels } from "../node-api/src/documents/gemini.js";
import { answerFromChunks } from "../node-api/src/documents/qa.js";
import { rate, percentile } from "./metrics.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..", "..");
const envFile = path.join(root, "backend-scaffold", "backend", "node-api", ".env");
const require = createRequire(new URL("../node-api/package.json", import.meta.url));
require("dotenv").config({ path: envFile, override: false });

if (!process.argv.includes("--live-gemini")) {
  console.error("Live Gemini evaluation makes billable API requests. Re-run with --live-gemini to explicitly enable it.");
  process.exitCode = 2;
} else if (!process.env.GEMINI_API_KEY) {
  console.error("Live Gemini evaluation not run: GEMINI_API_KEY is unavailable.");
  process.exitCode = 2;
} else {
  const dataset = JSON.parse(await readFile(path.join(here, "dataset.json"), "utf8"));
  const model = geminiModels()[0];
  const chunksById = new Map(dataset.documents.map((doc) => [
    doc.id,
    chunkPages(doc.pages.map((page) => ({ page_number: page.pageNumber, text: page.text })))
      .map((chunk) => ({ ...chunk, report_id: doc.id, source_name: doc.filename, id: `${doc.id}-${chunk.chunk_index}` })),
  ]));
  const candidates = dataset.questions.length * 2;
  const progress = { complete: 0 };
  const baseline = [];
  const rag = [];
  const start = Date.now();

  const concurrency = Number(process.env.BENCHMARK_GEMINI_CONCURRENCY || 2);
  const jobs = dataset.questions.flatMap((question) => [
    { arm: "baseline", question },
    { arm: "rag", question },
  ]);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      const { question } = job;
      const armStarted = performance.now();
      try {
        let scored;
        if (job.arm === "baseline") {
          const output = await generateJson({
            system: "Answer the user's question from general knowledge only. You have not been given access to any uploaded document. Never claim to have read a document. Do not guess document-specific values. If the question requires unavailable record-specific facts, abstain. Return JSON only: {\"status\":\"answered|not_found|conflicting\",\"answer\":\"...\",\"citations\":[]}.",
            user: question.question,
          }, { models: [model], maxOutputTokens: 1200 });
          const parsed = JSON.parse(output.text);
          scored = scoreAnswer(question, parsed, []);
          baseline.push({ questionId: question.id, ...scored, latencyMs: performance.now() - armStarted });
        } else {
          const selected = question.documentIds.flatMap((id) => chunksById.get(id) || []);
          const top = bm25Rank(selected, question.question).slice(0, 5).map((item) => item.chunk);
          const output = await answerFromChunks({
            question: question.question,
            chunks: top,
            generate: (prompt) => generateJson(prompt, { models: [model], maxOutputTokens: 1200 }),
          });
          scored = scoreAnswer(question, output, top);
          rag.push({ questionId: question.id, ...scored, latencyMs: performance.now() - armStarted });
        }
      } catch (error) {
        const failures = job.arm === "baseline" ? baseline : rag;
        failures.push({ questionId: question.id, status: "error", correct: false, abstained: false, citationSupported: null, unsupportedClaim: null, error: error.message, latencyMs: performance.now() - armStarted });
      } finally {
        progress.complete++;
        if (progress.complete % 10 === 0 || progress.complete === candidates) {
          process.stderr.write(`Gemini evaluation: ${progress.complete}/${candidates} requests complete\r`);
        }
      }
    }
  });
  await Promise.all(workers);
  process.stderr.write("\n");

  const summarize = (rows, includesCitations) => {
    const valid = rows.filter((row) => row.status !== "error");
    const correct = valid.filter((row) => row.correct).length;
    const expectedAbstention = valid.filter((row) => row.abstained && row.expectedAbstain).length;
    const abstentionCases = valid.filter((row) => row.expectedAbstain).length;
    const citations = valid.filter((row) => row.citationSupported !== null);
    return {
      attempted: rows.length,
      successful: valid.length,
      errors: rows.length - valid.length,
      correctness: { value: rate(correct, valid.length), correct, total: valid.length },
      appropriateAbstention: { value: rate(expectedAbstention, abstentionCases), correct: expectedAbstention, total: abstentionCases },
      citationSupportRate: includesCitations
        ? { value: rate(citations.filter((row) => row.citationSupported).length, citations.length), supported: citations.filter((row) => row.citationSupported).length, total: citations.length }
        : { status: "not_applicable", reason: "The no-document baseline has no retrieved evidence to cite." },
      unsupportedClaimRate: {
        status: "gold-mismatch proxy",
        value: rate(valid.filter((row) => row.unsupportedClaim).length, valid.filter((row) => row.unsupportedClaim !== null).length),
        definition: "Non-abstaining answerable response that does not contain its labeled synthetic gold answer; this is a closed-world mismatch proxy, not human factuality annotation.",
      },
      latencyMs: {
        median: percentile(valid.map((row) => row.latencyMs), 50),
        p95: percentile(valid.map((row) => row.latencyMs), 95),
        scope: includesCitations ? "RAG retrieval plus answer generation or deterministic abstention" : "Baseline answer generation",
      },
    };
  };

  const comparison = {
    status: baseline.length === candidates / 2 && rag.length === candidates / 2 && baseline.every((row) => row.status !== "error") && rag.every((row) => row.status !== "error") ? "measured" : "partial",
    model,
    generation: { temperature: 0, maxOutputTokens: 1200, ragTopK: 5 },
    startedAt: new Date(start).toISOString(),
    completedAt: new Date().toISOString(),
    questionCount: dataset.questions.length,
    baselineWithoutDocumentContext: summarize(baseline, false),
    documentRag: summarize(rag, true),
    note: "Answer correctness is scored against synthetic gold labels. Citation support is checked separately against labeled supporting passages; any valid backend quote alone is not considered a correct answer.",
    runs: { baseline, rag },
  };

  const paths = [
    path.join(here, "results.json"),
    path.join(root, "frontend", "src", "evaluation", "results.json"),
  ];
  for (const resultPath of paths) {
    const current = JSON.parse(await readFile(resultPath, "utf8"));
    current.modes.geminiBaselineWithoutContext = comparison.status;
    current.modes.geminiWithDocumentRag = comparison.status;
    current.metrics.answerCorrectness = {
      status: comparison.status,
      baseline: comparison.baselineWithoutDocumentContext.correctness,
      rag: comparison.documentRag.correctness,
    };
    current.metrics.citationSupportRate = { status: comparison.status, ...comparison.documentRag.citationSupportRate };
    current.metrics.appropriateAbstentionRate = {
      status: comparison.status,
      baseline: comparison.baselineWithoutDocumentContext.appropriateAbstention,
      rag: comparison.documentRag.appropriateAbstention,
    };
    current.metrics.responseLatencyMs = { status: comparison.status, ...comparison.documentRag.latencyMs, unit: "ms", samples: comparison.documentRag.successful };
    current.metrics.baselineComparison = { status: comparison.status, ...comparison };
    await writeFile(resultPath, `${JSON.stringify(current, null, 2)}\n`, "utf8");
  }
  await writeFile(path.join(here, "gemini-comparison.json"), `${JSON.stringify(comparison, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ status: comparison.status, model, baseline: comparison.baselineWithoutDocumentContext, rag: comparison.documentRag }, null, 2));
}

function scoreAnswer(question, result, retrieved) {
  const expectedAbstain = question.expected === "abstain";
  const abstained = result.status === "not_found";
  const answer = String(result.answer || "").toLowerCase();
  let correct = false;
  if (expectedAbstain) correct = abstained;
  else if (question.expected === "conflict") correct = result.status === "conflicting";
  else correct = result.status === "answered" && answer.includes(String(question.expectedAnswer).toLowerCase());

  let citationSupported = null;
  if (retrieved.length && question.supportingPassages.length) {
    const citations = result.citations || [];
    citationSupported = citations.length > 0 && citations.every((citation) =>
      question.supportingPassages.some((passage) =>
        passage.documentId === citation.reportId
        && passage.page === citation.page
        && passage.text.toLowerCase().includes(String(citation.passage || "").toLowerCase())
      )
    );
  }
  const unsupportedClaim = question.expected === "abstain"
    ? !abstained
    : question.expected === "answer" && result.status === "answered"
      ? !answer.includes(String(question.expectedAnswer).toLowerCase())
      : question.expected === "conflict" && result.status === "answered";
  return {
    status: result.status,
    correct,
    abstained,
    expectedAbstain,
    citationSupported,
    unsupportedClaim,
  };
}
