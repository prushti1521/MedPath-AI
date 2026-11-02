import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DemoShowcase from "./DemoShowcase.jsx";
import { askDocuments, fetchReports } from "../documentIntelligence/api.js";
import scenarios from "./scenarios.json";
import dataset from "../../../backend-scaffold/backend/benchmark/dataset.json";
import benchmark from "../evaluation/results.json";

vi.mock("../documentIntelligence/api.js", () => ({
  askDocuments: vi.fn(),
  fetchReports: vi.fn(),
}));

const report = {
  id: "owned-report-1",
  original_name: "fictional-upload.pdf",
  processing_status: "completed",
};

beforeEach(() => {
  askDocuments.mockReset();
  fetchReports.mockReset();
  fetchReports.mockResolvedValue({ reports: [report] });
});

afterEach(cleanup);

describe("DemoShowcase", () => {
  it("starts in clearly labeled benchmark replay and does not call live APIs", () => {
    render(<DemoShowcase authToken="test-token" />);
    expect(screen.getByRole("heading", { name: /MedPath AI — Evidence-Grounded Healthcare Document Intelligence/ })).toBeInTheDocument();
    expect(screen.getByText(/Benchmark gold-label replay · not a live model answer/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Benchmark replay result" })).toBeInTheDocument();
    expect(screen.getByText("synthetic-01.pdf")).toBeInTheDocument();
    expect(fetchReports).not.toHaveBeenCalled();
    expect(askDocuments).not.toHaveBeenCalled();
  });

  it("selects the missing-information scenario and explicitly abstains without citations", async () => {
    const user = userEvent.setup();
    render(<DemoShowcase authToken="test-token" />);
    await user.click(screen.getByRole("button", { name: /Missing information/ }));
    const replay = screen.getByRole("region", { name: "Benchmark replay result" });
    expect(within(replay).getByText(/Gold label: abstain/)).toBeInTheDocument();
    expect(within(replay).getByText("No citation was returned for this response.")).toBeInTheDocument();
  });

  it("shows both exact labeled source excerpts for the conflicting case", async () => {
    const user = userEvent.setup();
    render(<DemoShowcase authToken="test-token" />);
    await user.click(screen.getByRole("button", { name: /Conflicting evidence/ }));
    const replay = screen.getByRole("region", { name: "Benchmark replay result" });
    const evidence = within(replay).getByLabelText("Verified source evidence");
    expect(within(evidence).getByText("synthetic-15.pdf")).toBeInTheDocument();
    expect(within(evidence).getByText("synthetic-16.pdf")).toBeInTheDocument();
    expect(within(evidence).getAllByText("Page 2")).toHaveLength(2);
    expect(within(evidence).getByText(/SampleDrug 500 mg twice daily/)).toBeInTheDocument();
    expect(within(evidence).getByText(/SampleDrug 1000 mg twice daily/)).toBeInTheDocument();
  });

  it("loads the user's completed reports and renders backend-verified live citations", async () => {
    const user = userEvent.setup();
    askDocuments.mockResolvedValue({
      status: "answered",
      answer: "The selected report records a fictional value.",
      citations: [{
        reportId: report.id,
        documentName: report.original_name,
        page: 4,
        passage: "Fictional marker value: 6.1 units.",
      }],
      retrieval: { mode: "lexical", passages: 1 },
      latencyMs: 16,
    });
    render(<DemoShowcase authToken="test-token" />);
    await user.click(screen.getByRole("button", { name: "Live with my reports" }));

    expect(await screen.findByLabelText("fictional-upload.pdf")).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "fictional-upload.pdf" }));
    await user.clear(screen.getByRole("textbox", { name: "Ask a question about selected reports" }));
    await user.type(screen.getByRole("textbox", { name: "Ask a question about selected reports" }), "What value is recorded?");
    await user.click(screen.getByRole("button", { name: "Ask selected reports" }));

    expect(askDocuments).toHaveBeenCalledWith(
      { reportIds: [report.id], question: "What value is recorded?" },
      "test-token",
    );
    const answer = await screen.findByRole("region", { name: "Live document-supported answer" });
    expect(within(answer).getByText("fictional-upload.pdf")).toBeInTheDocument();
    expect(within(answer).getByText("Page 4")).toBeInTheDocument();
    expect(within(answer).getByText("“Fictional marker value: 6.1 units.”")).toBeInTheDocument();
    expect(screen.getByText(/Informational use only/)).toBeInTheDocument();
  });

  it("does not render citations from a live answer the backend marked unverified", async () => {
    const user = userEvent.setup();
    askDocuments.mockResolvedValue({
      status: "unverified",
      answer: "No verified answer.",
      citations: [{ documentName: "invented.pdf", page: 99, passage: "unverified text" }],
    });
    render(<DemoShowcase authToken="test-token" />);
    await user.click(screen.getByRole("button", { name: "Live with my reports" }));
    await screen.findByLabelText("fictional-upload.pdf");
    await user.click(screen.getByRole("checkbox", { name: "fictional-upload.pdf" }));
    await user.type(screen.getByRole("textbox", { name: "Ask a question about selected reports" }), "What is in this report?");
    await user.click(screen.getByRole("button", { name: "Ask selected reports" }));

    const answer = await screen.findByRole("region", { name: "Live answer could not be verified" });
    expect(within(answer).getByText(/Do not rely on it as medical information/)).toBeInTheDocument();
    expect(within(answer).queryByLabelText("Verified source evidence")).not.toBeInTheDocument();
    expect(within(answer).queryByText("invented.pdf")).not.toBeInTheDocument();
  });

  it("reports unavailable report and question services without presenting a success response", async () => {
    const user = userEvent.setup();
    fetchReports.mockRejectedValueOnce(new Error("Report service unavailable."));
    render(<DemoShowcase authToken="test-token" />);
    await user.click(screen.getByRole("button", { name: "Live with my reports" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Report service unavailable.");

    fetchReports.mockResolvedValueOnce({ reports: [report] });
    await user.click(screen.getByRole("button", { name: "Benchmark replay" }));
    await user.click(screen.getByRole("button", { name: "Live with my reports" }));
    await screen.findByLabelText("fictional-upload.pdf");
    askDocuments.mockRejectedValueOnce(new Error("AI answer service unavailable."));
    await user.click(screen.getByRole("checkbox", { name: "fictional-upload.pdf" }));
    await user.type(screen.getByRole("textbox", { name: "Ask a question about selected reports" }), "What does this report state?");
    await user.click(screen.getByRole("button", { name: "Ask selected reports" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("AI answer service unavailable.");
    expect(screen.queryByRole("region", { name: "Live document-supported answer" })).not.toBeInTheDocument();
  });

  it("uses the same generated labeled scenario evidence as the source dataset", () => {
    expect(scenarios.sourceDatasetSha256).toBe(createHash("sha256").update(`${JSON.stringify(dataset, null, 2)}\n`).digest("hex"));
    for (const scenario of scenarios.scenarios) {
      const sourceQuestion = dataset.questions.find((question) => question.id === scenario.id);
      expect(scenario.expected).toBe(sourceQuestion.expected);
      expect(scenario.citations.map(({ documentId, page, passage }) => ({ documentId, page, text: passage })))
        .toEqual(sourceQuestion.supportingPassages);
    }
  });

  it("uses captured production lexical retrieval outputs without claiming a captured model answer", () => {
    const cases = benchmark.showcaseReplay.cases;
    expect(benchmark.showcaseReplay.mode).toMatch(/no answer-generation call/);
    expect(cases.find((item) => item.questionId === "synthetic-01-q1").verifiedExcerpts).toHaveLength(1);
    expect(cases.find((item) => item.questionId === "synthetic-01-q2").verifiedExcerpts).toHaveLength(0);
    expect(cases.find((item) => item.questionId === "synthetic-15-q3").verifiedExcerpts).toHaveLength(2);
    expect(cases.every((item) => item.retrieved.length > 0)).toBe(true);
  });

  it("shows evaluation date and the measured retrieval configuration in the showcase", () => {
    render(<DemoShowcase authToken="" />);
    expect(screen.getByText(/Dataset \/ evaluation run/)).toBeInTheDocument();
    expect(screen.getByText(/top five · 600-character chunks · adjusted BM25 score/)).toBeInTheDocument();
  });
});
