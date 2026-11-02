import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { evaluateRetrieval, emptyMetric, percentile, rate } from "./metrics.mjs";
import { chunkPages } from "../node-api/src/documents/chunker.js";
import { bm25Rank } from "../node-api/src/documents/retrieval.js";

const datasetPath = fileURLToPath(new URL("./dataset.json", import.meta.url));
const dataset = JSON.parse(await readFile(datasetPath, "utf8"));
const heldoutPath = fileURLToPath(new URL("./retrieval-heldout.json", import.meta.url));
const heldout = JSON.parse(await readFile(heldoutPath, "utf8"));

test("benchmark dataset has 30 fictional documents and 90 uniquely labeled questions", () => {
  assert.equal(dataset.documents.length, 30);
  assert.equal(dataset.questions.length, 90);
  assert.equal(new Set(dataset.questions.map((q) => q.id)).size, 90);
  assert.ok(dataset.documents.every((doc) => doc.id.startsWith("synthetic-")));
  assert.ok(dataset.documents.some((doc) => doc.format === "text_pdf"));
  assert.ok(dataset.documents.some((doc) => doc.format === "scanned_pdf"));
  assert.deepEqual(new Set(dataset.documents.map((doc) => doc.layout)), new Set(["narrative", "table", "two-column"]));
  assert.ok(dataset.documents.every((doc) => doc.pages.length === 10), "documents need more than five passages for a meaningful top-five retrieval test");
  assert.ok(dataset.documents.every((doc) => chunkPages(doc.pages.map((page) => ({ page_number: page.pageNumber, text: page.text }))).length > 5));
});

test("labels have independent evidence, correct pages, abstentions, and conflicting cases", () => {
  assert.equal(dataset.questions.filter((q) => q.category === "exact_numerical_extraction").length, 30);
  assert.equal(dataset.questions.filter((q) => q.expected === "abstain").length, 30);
  assert.equal(dataset.questions.filter((q) => q.category === "conflicting_information").length, 2);
  for (const question of dataset.questions) {
    if (question.expected === "abstain") {
      assert.equal(question.expectedAnswer, null);
      assert.equal(question.supportingPassages.length, 0);
    } else {
      assert.ok(question.supportingPassages.length >= (question.expected === "conflict" ? 2 : 1));
      for (const evidence of question.supportingPassages) {
        const document = dataset.documents.find((doc) => doc.id === evidence.documentId);
        assert.ok(document, `unknown supporting document on ${question.id}`);
        assert.ok(document.pages.some((page) => page.pageNumber === evidence.page && page.text.includes(evidence.text)), `evidence mismatch on ${question.id}`);
      }
    }
  }
});

test("separate retrieval holdout labels resolve to exact synthetic page evidence", () => {
  assert.equal(heldout.questions.length, 6);
  for (const question of heldout.questions) {
    for (const evidence of question.supportingPassages) {
      const document = heldout.documents.find((item) => item.id === evidence.documentId);
      assert.ok(document?.pages.some((page) => page.pageNumber === evidence.page && page.text.includes(evidence.text)));
    }
  }
  const corpus = new Map(heldout.documents.map((document) => [
    document.id,
    chunkPages(document.pages.map((page) => ({ page_number: page.pageNumber, text: page.text })))
      .map((chunk) => ({ ...chunk, documentId: document.id })),
  ]));
  const evaluate = (redundancyPenalty) => evaluateRetrieval(heldout, (question) =>
    bm25Rank(question.documentIds.flatMap((id) => corpus.get(id) || []), question.question, { redundancyPenalty })
      .slice(0, 5)
      .map((result) => result.chunk)
  );
  const baseline = evaluate(false);
  const adjusted = evaluate(true);
  assert.equal(baseline.hits, 6);
  assert.equal(adjusted.hits, baseline.hits);
});

test("Recall@5 counts a hit only when a top-five passage contains labeled evidence", () => {
  const small = {
    questions: [
      { expected: "answer", documentIds: ["d1"], supportingPassages: [{ documentId: "d1", page: 2, text: "target evidence" }] },
      { expected: "abstain", documentIds: ["d1"], supportingPassages: [] },
    ],
  };
  small.questions[0].category = "answerable";
  const result = evaluateRetrieval(small, () => [
    { documentId: "d1", page_number: 1, content: "irrelevant" },
    { documentId: "d1", page_number: 2, content: "some target evidence here" },
  ]);
  assert.deepEqual(result, {
    hits: 1,
    total: 1,
    recallAt5: 1,
    byCategory: { answerable: { hits: 1, total: 1, recallAt5: 1 } },
  });
});

test("repeated-line penalty promotes distinct evidence over duplicated lexical boilerplate", () => {
  const question = "Which accession suffix is printed in the supplemental footer?";
  const boilerplate = [
    "SUPPLEMENTAL FOOTER ROUTING NOTE",
    ...Array.from({ length: 6 }, () => "This page describes the printed supplemental footer accession and suffix routing terms, but it contains no accession suffix value."),
  ].join("\n");
  const evidence = "SUPPLEMENTAL NOTES\nPrinted in the supplemental footer: specimen accession suffix ZX-101.";
  const chunks = [
    ...Array.from({ length: 6 }, (_, index) => ({ chunk_index: index, content: boilerplate })),
    { chunk_index: 6, content: evidence },
  ];

  const baseline = bm25Rank(chunks, question, { redundancyPenalty: false }).slice(0, 5);
  const improved = bm25Rank(chunks, question).slice(0, 5);

  assert.ok(!baseline.some(({ chunk }) => chunk.content.includes("ZX-101")));
  assert.ok(improved.some(({ chunk }) => chunk.content.includes("ZX-101")));
});

test("repeated-line penalty preserves non-redundant lexical ordering", () => {
  const chunks = [
    { chunk_index: 0, content: "Fictional marker value: 6.1 units.\nReport date: 2026-10-01." },
    { chunk_index: 1, content: "Fictional marker value is documented.\nReport date is not available." },
    { chunk_index: 2, content: "This passage contains unrelated administrative terms only." },
  ];
  const baseline = bm25Rank(chunks, "What fictional marker value is recorded?", { redundancyPenalty: false }).map(({ chunk }) => chunk.chunk_index);
  const improved = bm25Rank(chunks, "What fictional marker value is recorded?").map(({ chunk }) => chunk.chunk_index);
  assert.deepEqual(improved, baseline);
});

test("percentiles and unavailable metric values are explicit", () => {
  assert.equal(percentile([1, 2, 3, 4], 50), 2);
  assert.equal(percentile([1, 2, 3, 4], 95), 4);
  assert.equal(percentile([], 95), null);
  assert.equal(rate(0, 0), null);
  assert.deepEqual(emptyMetric("unavailable", "missing"), { status: "unavailable", value: null, reason: "missing" });
});
