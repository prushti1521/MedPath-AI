import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import EvaluationPage from "./EvaluationPage.jsx";

afterEach(cleanup);

describe("EvaluationPage", () => {
  it("shows measured dataset and lexical results from generated benchmark output", () => {
    render(<EvaluationPage />);
    expect(screen.getByRole("heading", { name: "AI evaluation dashboard" })).toBeInTheDocument();
    expect(screen.getByText("Lexical-only")).toBeInTheDocument();
    expect(screen.getByText("30")).toBeInTheDocument();
    expect(screen.getByText("90")).toBeInTheDocument();
    expect(screen.getByText("53.3%")).toBeInTheDocument();
    expect(screen.getByText(/32 \/ 60 labeled cases · 32\/60 answerable labels had at least one evidence-containing passage/)).toBeInTheDocument();
  });

  it("does not display unrun OCR, semantic, model, or end-to-end metrics as numbers", () => {
    render(<EvaluationPage />);
    expect(screen.getAllByText("Scanned OCR field accuracy").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Semantic Recall@5").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Unavailable").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Not evaluated").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/NOT RUN\. No live Gemini baseline or document-RAG calls were made/).length).toBeGreaterThan(0);
  });

  it("renders a chart from the measured answerable Recall@5 categories", () => {
    render(<EvaluationPage />);
    expect(screen.getAllByLabelText("Bar chart showing measured lexical Recall at five by answerable question category").length).toBeGreaterThan(0);
    expect(screen.getByText(/conflicting information: 2\/2 \(100\.0%\)/)).toBeInTheDocument();
    expect(screen.getByText(/difficult retrieval: 0\/28 \(0\.0%\)/)).toBeInTheDocument();
  });
});
