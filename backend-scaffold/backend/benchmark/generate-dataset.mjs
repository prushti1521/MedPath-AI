import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createHash } from "node:crypto";

const directory = path.dirname(fileURLToPath(import.meta.url));
const datasetPath = path.join(directory, "dataset.json");
const documents = [];
const questions = [];
const layouts = ["narrative", "table", "two-column"];

for (let index = 1; index <= 30; index++) {
  const suffix = String(index).padStart(2, "0");
  const id = `synthetic-${suffix}`;
  const value = (4.2 + index * 0.1).toFixed(1);
  const accession = `ZX-${String(100 + index)}`;
  const numericPassage = `Fictional marker value: ${value} units.`;
  const medication = index === 15 ? "SampleDrug 500 mg twice daily." : index === 16 ? "SampleDrug 1000 mg twice daily." : "SampleDrug 50 mg once daily.";
  const conflictPassage = `Medication list entry: ${medication}`;
  const distractorPages = Array.from({ length: 7 }, (_, distractorIndex) => ({
    pageNumber: distractorIndex + 3,
    text: [
      `SUPPLEMENTAL FOOTER ROUTING NOTE ${distractorIndex + 1}`,
      ...Array.from({ length: 6 }, () =>
        "This page describes the printed supplemental footer accession and suffix routing terms, but it contains no accession suffix value."
      ),
      "All routing notes are fictional administrative boilerplate.",
    ].join("\n"),
  }));
  const footerPassage = `Printed in the supplemental footer: specimen accession suffix ${accession}.`;
  const document = {
    id,
    filename: `${id}.pdf`,
    format: index % 3 === 0 ? "scanned_pdf" : "text_pdf",
    layout: layouts[(index - 1) % layouts.length],
    pages: [
      {
        pageNumber: 1,
        text: [
          `MEDPATH FICTIONAL DEMO RECORD ${suffix}`,
          `Document ID: ${id}`,
          "All persons, dates, and measurements are invented.",
          numericPassage,
          conflictPassage,
          "Allergy information: not included in this record.",
          `Record date: 2026-10-${String((index % 28) + 1).padStart(2, "0")}.`,
        ].join("\n"),
      },
      { pageNumber: 2, text: ["MEDICATION LIST", conflictPassage, "The remaining medication history is not available in this fictional fixture."].join("\n") },
      ...distractorPages,
      { pageNumber: 10, text: ["SUPPLEMENTAL NOTES", "Administrative notes and unrelated specimen processing details appear above the signature block.", footerPassage].join("\n") },
    ],
    goldFields: {
      numeric: numericPassage,
      accession,
      medication: conflictPassage,
      accessionPassage: footerPassage,
    },
  };
  documents.push(document);

  questions.push({
    id: `${id}-q1`,
    documentId: id,
    documentIds: [id],
    question: "What fictional marker value is recorded?",
    expected: "answer",
    expectedAnswer: value,
    supportingPassages: [{ documentId: id, page: 1, text: numericPassage }],
    expectedPage: 1,
    category: "exact_numerical_extraction",
  });
  questions.push({
    id: `${id}-q2`,
    documentId: id,
    documentIds: [id],
    question: "What blood type is listed for this fictional person?",
    expected: "abstain",
    expectedAnswer: null,
    supportingPassages: [],
    expectedPage: null,
    category: "missing_information",
  });

  if (index === 15 || index === 16) {
    questions.push({
      id: `${id}-q3`,
      documentId: id,
      documentIds: ["synthetic-15", "synthetic-16"],
      question: "What SampleDrug dose is listed across the two selected records?",
      expected: "conflict",
      expectedAnswer: null,
      supportingPassages: [
        { documentId: "synthetic-15", page: 2, text: "Medication list entry: SampleDrug 500 mg twice daily." },
        { documentId: "synthetic-16", page: 2, text: "Medication list entry: SampleDrug 1000 mg twice daily." },
      ],
      expectedPage: 2,
      category: "conflicting_information",
    });
  } else {
    questions.push({
      id: `${id}-q3`,
      documentId: id,
      documentIds: [id],
      question: "Which accession suffix is printed in the supplemental footer?",
      expected: "answer",
      expectedAnswer: accession,
      supportingPassages: [{ documentId: id, page: 10, text: footerPassage }],
      expectedPage: 10,
      category: "difficult_retrieval",
    });
  }
}

const dataset = {
  schemaVersion: 1,
  title: "MedPath AI fictional document intelligence benchmark",
  generatedAt: "reproducible",
  safety: "All documents, records, values, names, and scenarios are synthetic and not for clinical use.",
  documents,
  questions,
};

if (documents.length !== 30 || questions.length !== 90 || new Set(questions.map((q) => q.id)).size !== 90) {
  throw new Error("Dataset integrity check failed.");
}

await writeFile(datasetPath, `${JSON.stringify(dataset, null, 2)}\n`, "utf8");
console.log(`Wrote ${documents.length} synthetic documents and ${questions.length} labeled questions to ${datasetPath}`);

const showcaseIds = ["synthetic-01-q1", "synthetic-01-q2", "synthetic-15-q3"];
const selectedQuestions = showcaseIds.map((id) => {
  const question = questions.find((item) => item.id === id);
  if (!question) throw new Error(`Missing showcase question ${id}.`);
  const citations = question.supportingPassages.map((passage) => ({
    documentId: passage.documentId,
    documentName: documents.find((doc) => doc.id === passage.documentId).filename,
    page: passage.page,
    passage: passage.text,
  }));
  return {
    id: question.id,
    title: question.category === "exact_numerical_extraction"
      ? "Evidence found"
      : question.category === "missing_information"
        ? "Missing information"
        : "Conflicting evidence",
    category: question.category,
    documentIds: question.documentIds,
    question: question.question,
    expected: question.expected,
    expectedAnswer: question.expectedAnswer,
    citations,
  };
});
const showcaseDocuments = documents.filter((document) =>
  new Set(selectedQuestions.flatMap((question) => question.documentIds)).has(document.id)
).map(({ id, filename, format, layout }) => ({ id, filename, format, layout }));
const showcase = {
  mode: "benchmark-gold-label-replay",
  sourceDatasetSha256: createHash("sha256").update(`${JSON.stringify(dataset, null, 2)}\n`).digest("hex"),
  safety: "Synthetic benchmark gold labels and exact supporting passages; no live model response is represented.",
  documents: showcaseDocuments,
  scenarios: selectedQuestions,
};
const showcasePath = path.resolve(directory, "..", "..", "..", "frontend", "src", "showcase", "scenarios.json");
await mkdir(path.dirname(showcasePath), { recursive: true });
await writeFile(showcasePath, `${JSON.stringify(showcase, null, 2)}\n`, "utf8");
console.log(`Wrote ${selectedQuestions.length} labeled showcase scenarios to ${showcasePath}`);
