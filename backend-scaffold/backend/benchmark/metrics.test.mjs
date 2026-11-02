import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { evaluateRetrieval, emptyMetric, percentile, rate } from "./metrics.mjs";
import { chunkPages } from "../node-api/src/documents/chunker.js";

const datasetPath = fileURLToPath(new URL("./dataset.json", import.meta.url));
const dataset = JSON.parse(await readFile(datasetPath, "utf8"));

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

test("percentiles and unavailable metric values are explicit", () => {
  assert.equal(percentile([1, 2, 3, 4], 50), 2);
  assert.equal(percentile([1, 2, 3, 4], 95), 4);
  assert.equal(percentile([], 95), null);
  assert.equal(rate(0, 0), null);
  assert.deepEqual(emptyMetric("unavailable", "missing"), { status: "unavailable", value: null, reason: "missing" });
});
