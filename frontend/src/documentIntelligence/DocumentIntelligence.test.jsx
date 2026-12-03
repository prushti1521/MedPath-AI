import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DocumentIntelligence from "./DocumentIntelligence.jsx";
import { askDocuments, fetchReportStatus, fetchReportText, processReportRequest } from "./api.js";

vi.mock("./api.js", () => ({
  askDocuments: vi.fn(),
  fetchReportStatus: vi.fn(),
  fetchReportText: vi.fn(),
  processReportRequest: vi.fn(),
}));

const readyReport = {
  id: "report-1",
  original_name: "fictional-lab.pdf",
  report_type: "lab",
  uploaded_at: "2026-10-25T12:00:00Z",
  processing_status: "completed",
};
const secondReport = { ...readyReport, id: "report-2", original_name: "fictional-discharge.pdf" };
const processingReport = { ...readyReport, processing_status: "processing" };
const onReportUpdate = vi.fn();

function renderPanel(reports = [readyReport]) {
  return render(<DocumentIntelligence reports={reports} authToken="test-jwt" onReportUpdate={onReportUpdate} />);
}

beforeEach(() => {
  vi.useRealTimers();
  onReportUpdate.mockReset();
  fetchReportText.mockResolvedValue({
    status: "completed",
    pages: [{ page_number: 3, text: "Fictional test result: 6.1 percent." }],
  });
  fetchReportStatus.mockResolvedValue({ status: "completed", pageCount: 1 });
  processReportRequest.mockResolvedValue({ status: "processing" });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("DocumentIntelligence", () => {
  it("keeps the informational-use disclaimer visible when no report is ready", () => {
    renderPanel([]);
    expect(screen.getByText(/For informational use only/)).toBeInTheDocument();
    expect(screen.getByText("No processed reports are ready yet. Your reports will become selectable when processing completes.")).toBeInTheDocument();
  });

  it("shows processing status, upload date, clear failure details, and retry only for supported states", async () => {
    const failed = { ...readyReport, id: "failed", original_name: "failed-image.pdf", processing_status: "failed", processing_error: "OCR could not read this file." };
    const { rerender } = renderPanel([processingReport, failed]);
    expect(await screen.findByText("Processing")).toBeInTheDocument();
    expect(screen.getByText("OCR could not read this file.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry processing failed-image.pdf" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry processing fictional-lab.pdf" })).not.toBeInTheDocument();

    rerender(<DocumentIntelligence reports={[readyReport]} authToken="test-jwt" onReportUpdate={onReportUpdate} />);
    expect(screen.queryByRole("button", { name: /Retry processing/ })).not.toBeInTheDocument();
  });

  it("shows a clear warning when report text is ready but embeddings are incomplete", () => {
    renderPanel([{
      ...readyReport,
      extraction_warnings: ["Semantic indexing is incomplete (0/4 chunks embedded). Lexical retrieval remains available."],
    }]);
    const reportStatus = screen.getByRole("region", { name: "Report processing status" });
    expect(within(reportStatus).getByRole("status")).toHaveTextContent(/Semantic indexing is incomplete/);
    expect(within(reportStatus).getByRole("status")).toHaveTextContent(/Lexical retrieval remains available/);
  });

  it("polls while processing and updates the report; clears polling on unmount", async () => {
    vi.useFakeTimers();
    renderPanel([processingReport]);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(fetchReportStatus).toHaveBeenCalledWith("report-1", "test-jwt");
    expect(onReportUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: "report-1", processing_status: "completed" }));
    cleanup();
    const calls = fetchReportStatus.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(fetchReportStatus).toHaveBeenCalledTimes(calls);
  });

  it("loads the page-aware extracted text preview", async () => {
    renderPanel();
    expect(await screen.findByText("Fictional test result: 6.1 percent.")).toBeInTheDocument();
    expect(screen.getByText("Page 3")).toBeInTheDocument();
    expect(fetchReportText).toHaveBeenCalledWith("report-1", "test-jwt", expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it("aborts the previous text request when the selected report changes", async () => {
    const user = userEvent.setup();
    renderPanel([readyReport, secondReport]);
    await screen.findByText("Fictional test result: 6.1 percent.");
    const selector = screen.getByRole("combobox", { name: "Choose a report to preview" });
    await user.selectOptions(selector, "report-2");
    await waitFor(() => expect(fetchReportText).toHaveBeenCalledWith("report-2", "test-jwt", expect.any(Object)));
    const firstOptions = fetchReportText.mock.calls.find(([id]) => id === "report-1")[2];
    expect(firstOptions.signal.aborted).toBe(true);
  });

  it("shows extraction errors and a retry action", async () => {
    fetchReportText.mockResolvedValue({ status: "failed", error: "Unsupported document format.", pages: [] });
    const failed = { ...readyReport, processing_status: "failed", processing_error: "Unsupported document format." };
    renderPanel([failed]);
    expect(await screen.findByText("Unsupported document format.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry processing fictional-lab.pdf" }));
    expect(processReportRequest).toHaveBeenCalledWith("report-1", "test-jwt");
  });

  it("selects documents and submits a question with accessible loading state", async () => {
    const user = userEvent.setup();
    let finish;
    askDocuments.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    renderPanel([readyReport, secondReport]);

    await user.click(screen.getByRole("checkbox", { name: "Use fictional-lab.pdf for questions" }));
    await user.click(screen.getByRole("checkbox", { name: "Use fictional-discharge.pdf for questions" }));
    await user.type(screen.getByRole("textbox", { name: "Your question" }), "What test result is listed?");
    await user.click(screen.getByRole("button", { name: "Ask about selected reports" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Searching document passages");
    expect(screen.getByRole("button", { name: "Checking documents…" })).toBeDisabled();
    expect(askDocuments).toHaveBeenCalledWith(
      { reportIds: ["report-1", "report-2"], question: "What test result is listed?" },
      "test-jwt",
    );
    await act(async () => finish({ status: "not_found", answer: "The selected documents do not say.", citations: [], missing: ["test date"], disclaimer: "For informational use only." }));
    expect(await screen.findByRole("region", { name: "Information not found" })).toBeInTheDocument();
  });

  it("renders evidence only from verified backend citations", async () => {
    const user = userEvent.setup();
    askDocuments.mockResolvedValue({
      status: "answered",
      answer: "The report lists a fictional value of 6.1 percent.",
      citations: [{ sourceId: "S1", documentName: "fictional-lab.pdf", page: 3, passage: "Fictional test result: 6.1 percent." }],
      disclaimer: "Not diagnosis or treatment advice.",
    });
    renderPanel();
    await user.click(screen.getByRole("checkbox", { name: "Use fictional-lab.pdf for questions" }));
    await user.type(screen.getByRole("textbox", { name: "Your question" }), "What result is listed?");
    await user.click(screen.getByRole("button", { name: "Ask about selected reports" }));

    expect(await screen.findByRole("region", { name: "Document-supported answer" })).toBeInTheDocument();
    const evidence = screen.getByRole("region", { name: "Supporting evidence" });
    expect(within(evidence).getByText("fictional-lab.pdf")).toBeInTheDocument();
    expect(within(evidence).getByText("Page 3")).toBeInTheDocument();
    expect(within(evidence).getByText("“Fictional test result: 6.1 percent.”")).toBeInTheDocument();
    expect(screen.getByText("Not diagnosis or treatment advice.")).toBeInTheDocument();
  });

  it("clearly renders missing, conflicting, and unverified outcomes without claiming confirmation", async () => {
    const user = userEvent.setup();
    const { rerender } = renderPanel();
    await user.click(screen.getByRole("checkbox", { name: "Use fictional-lab.pdf for questions" }));
    const question = screen.getByRole("textbox", { name: "Your question" });
    await user.type(question, "What result is listed?");
    const askButton = screen.getByRole("button", { name: "Ask about selected reports" });

    askDocuments.mockResolvedValueOnce({ status: "conflicting", answer: "Two values appear.", conflicts: [{ summary: "6.1 and 7.2 percent are both listed." }], citations: [{ sourceId: "S1", documentName: "fictional-lab.pdf", page: 3, passage: "source evidence" }] });
    await user.click(askButton);
    expect(await screen.findByRole("region", { name: "Conflicting information found" })).toBeInTheDocument();

    askDocuments.mockResolvedValueOnce({ status: "unverified", answer: "No verified answer." });
    await user.click(askButton);
    expect(await screen.findByText(/not confirmed by the document/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("Supporting evidence")).not.toBeInTheDocument();
    expect(screen.getByText("This response is not confirmed by the document. Do not rely on it as medical information.")).toBeInTheDocument();

    rerender(<DocumentIntelligence reports={[readyReport]} authToken="test-jwt" onReportUpdate={onReportUpdate} />);
    expect(screen.getByText("Ask questions with evidence")).toBeInTheDocument();
  });

  it("handles unauthorized and not-ready API errors explicitly", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByRole("checkbox", { name: "Use fictional-lab.pdf for questions" }));
    await user.type(screen.getByRole("textbox", { name: "Your question" }), "What result is listed?");
    askDocuments.mockRejectedValueOnce(Object.assign(new Error("not authorized"), { status: 401 }));
    await user.click(screen.getByRole("button", { name: "Ask about selected reports" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your session has expired or you are not authorized");

    askDocuments.mockRejectedValueOnce(Object.assign(new Error("not ready"), { status: 409 }));
    await user.click(screen.getByRole("button", { name: "Ask about selected reports" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("still processing");
  });

  it("prevents duplicate submissions while a question is in flight", async () => {
    const user = userEvent.setup();
    let finish;
    askDocuments.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    renderPanel();
    await user.click(screen.getByRole("checkbox", { name: "Use fictional-lab.pdf for questions" }));
    await user.type(screen.getByRole("textbox", { name: "Your question" }), "What result is listed?");
    await user.click(screen.getByRole("button", { name: "Ask about selected reports" }));
    const submit = screen.getByRole("button", { name: "Checking documents…" });
    fireEvent.click(submit);
    expect(askDocuments).toHaveBeenCalledTimes(1);
    await act(async () => finish({ status: "not_found", answer: "Missing." }));
  });
});
