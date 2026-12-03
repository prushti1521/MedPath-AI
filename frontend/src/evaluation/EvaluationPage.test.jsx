import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import EvaluationPage from "./EvaluationPage.jsx";

afterEach(cleanup);

describe("EvaluationPage", () => {
  it("shows measured dataset and lexical results from generated benchmark output", () => {
    render(<EvaluationPage />);
    expect(screen.getByRole("heading", { name: "AI evaluation dashboard" })).toBeInTheDocument();
    expect(screen.getByText("Lexical + vector")).toBeInTheDocument();
    expect(screen.getByText("30")).toBeInTheDocument();
    expect(screen.getByText("90")).toBeInTheDocument();
    expect(screen.getAllByText("100.0%")).toHaveLength(4);
    expect(screen.getAllByText("53.3%")).toHaveLength(2);
    expect(screen.getAllByText(/60 \/ 60 labeled cases/)).toHaveLength(2);
  });

  it("shows measured semantic and hybrid results while keeping model metrics unrun", () => {
    render(<EvaluationPage />);
    expect(screen.getAllByText("Scanned OCR field accuracy").length).toBeGreaterThan(0);
    expect(screen.getAllByText("1/1 scanned fields matched exactly.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Semantic Recall@5").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Hybrid Recall@5").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/32 \/ 60 labeled cases/)).toHaveLength(2);
    expect(screen.getAllByText("Not evaluated").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/NOT RUN\. No live Gemini baseline or document-RAG calls were made/).length).toBeGreaterThan(0);
  });

  it("renders a chart from the measured answerable Recall@5 categories", () => {
    render(<EvaluationPage />);
    expect(screen.getAllByLabelText("Bar chart showing measured lexical Recall at five by answerable question category").length).toBeGreaterThan(0);
    expect(screen.getByText(/conflicting information: 2\/2 \(100\.0%\)/)).toBeInTheDocument();
    expect(screen.getByText(/difficult retrieval: 28\/28 \(100\.0%\)/)).toBeInTheDocument();
  });
});
