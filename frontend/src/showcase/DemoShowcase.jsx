import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle, ArrowDown, ArrowRight, BookOpen, Database,
  FileCheck2, FlaskConical, GitCompare, LoaderCircle, Play, ShieldCheck,
} from "lucide-react";
import { T } from "../theme.js";
import { askDocuments, fetchReports } from "../documentIntelligence/api.js";
import scenarios from "./scenarios.json";
import benchmark from "../evaluation/results.json";

const cardStyle = {
  background: "#fff",
  border: `1px solid ${T.line}`,
  borderRadius: 14,
  padding: 18,
};

function CitationList({ citations }) {
  if (!citations?.length) return <p style={{ color: T.inkSoft, fontSize: 13 }}>No citation was returned for this response.</p>;
  return (
    <div aria-label="Verified source evidence" style={{ display: "grid", gap: 10, marginTop: 14 }}>
      {citations.map((citation, index) => (
        <blockquote key={`${citation.documentId || citation.reportId}-${citation.page}-${index}`} style={{ margin: 0, borderLeft: `3px solid ${T.teal}`, background: T.paper, borderRadius: "0 9px 9px 0", padding: "12px 14px" }}>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 6, color: T.inkSoft, fontSize: 12, marginBottom: 7 }}>
            <strong style={{ color: T.tealDeep }}>{citation.documentName}</strong>
            {Number.isInteger(citation.page) && <span>Page {citation.page}</span>}
          </div>
          <p style={{ color: T.ink, fontSize: 13.5, lineHeight: 1.55, margin: 0 }}>“{citation.passage}”</p>
        </blockquote>
      ))}
    </div>
  );
}

function ReplayResult({ scenario, recorded }) {
  const status = scenario.expected === "answer" ? "Expected answer" : scenario.expected === "conflict" ? "Expected conflict" : "Expected abstention";
  const tone = scenario.expected === "answer" ? T.sage : scenario.expected === "conflict" ? T.amber : T.blue;
  const message = scenario.expected === "answer"
    ? `Gold label: ${scenario.expectedAnswer}. The captured lexical top-five contains a labeled supporting passage.`
    : scenario.expected === "conflict"
      ? "Gold label: conflicting evidence; the captured lexical top-five contains both labeled passages. The differing values must remain separate."
      : `Gold label: abstain. None of the ${recorded?.retrieved?.length || 0} captured top-five passages matches labeled supporting evidence.`;
  return (
    <section aria-label="Benchmark replay result" style={{ border: `1px solid ${tone}55`, background: `${tone}09`, borderRadius: 12, padding: 15, marginTop: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, color: tone, fontWeight: 700, fontSize: 14 }}>
        {scenario.expected === "answer" ? <ShieldCheck size={17} aria-hidden="true" /> : scenario.expected === "conflict" ? <GitCompare size={17} aria-hidden="true" /> : <AlertCircle size={17} aria-hidden="true" />}
        {status}
      </div>
      <p style={{ color: T.ink, fontSize: 14, lineHeight: 1.6, margin: "9px 0 0" }}>{message}</p>
      {recorded ? (
        <p style={{ color: T.inkSoft, fontSize: 11.5, lineHeight: 1.5, margin: "8px 0 0" }}>
          Captured {new Date(benchmark.showcaseReplay.capturedAt).toLocaleString()} · production lexical top-five plus benchmark gold label; no answer-generation call was made.
        </p>
      ) : <p role="alert" style={{ color: T.red, fontSize: 12 }}>Captured retrieval output is unavailable; this case is not shown as a completed replay.</p>}
      <CitationList citations={recorded?.verifiedExcerpts || []} />
    </section>
  );
}

function LiveResult({ result }) {
  if (!result) return null;
  const hasCitations = ["answered", "conflicting"].includes(result.status);
  const labels = {
    answered: { title: "Live document-supported answer", tone: T.sage },
    conflicting: { title: "Live conflicting evidence", tone: T.amber },
    not_found: { title: "Live insufficient-evidence response", tone: T.blue },
    unverified: { title: "Live answer could not be verified", tone: T.red },
  };
  const display = labels[result.status] || labels.unverified;
  return (
    <section aria-label={display.title} style={{ border: `1px solid ${display.tone}55`, background: `${display.tone}09`, borderRadius: 12, padding: 15, marginTop: 14 }}>
      <h3 style={{ color: display.tone, fontSize: 14, margin: 0 }}>{display.title}</h3>
      <p style={{ color: T.ink, fontSize: 14, lineHeight: 1.6, margin: "9px 0 0" }}>{result.answer}</p>
      {result.status === "unverified" && <p style={{ color: T.red, fontSize: 12.5, fontWeight: 700 }}>This answer is not confirmed by the document. Do not rely on it as medical information.</p>}
      {result.status === "not_found" && result.missing?.length > 0 && <p style={{ color: T.inkSoft, fontSize: 13 }}>Missing: {result.missing.join("; ")}</p>}
      {hasCitations && <CitationList citations={result.citations} />}
      <p style={{ color: T.inkSoft, fontSize: 11.5, margin: "12px 0 0" }}>
        Retrieval: {result.retrieval?.mode || "not reported"} · {Number.isFinite(result.latencyMs) ? `${result.latencyMs} ms total` : "latency not reported"}
      </p>
    </section>
  );
}

function ArchitectureNode({ icon: Icon, title, detail, status }) {
  const tone = status === "Verified in current test environment" ? T.sage : status === "Unavailable here" ? T.amber : T.blue;
  return (
    <article style={{ minWidth: 0, background: "#fff", border: `1px solid ${T.line}`, borderRadius: 12, padding: 14 }}>
      <Icon aria-hidden="true" size={18} color={T.teal} />
      <h3 style={{ color: T.ink, fontSize: 13.5, margin: "8px 0 4px" }}>{title}</h3>
      <p style={{ color: T.inkSoft, fontSize: 12, lineHeight: 1.5, margin: 0 }}>{detail}</p>
      <p style={{ color: tone, fontSize: 10.5, fontWeight: 700, lineHeight: 1.4, margin: "8px 0 0" }}>{status}</p>
    </article>
  );
}

export default function DemoShowcase({ authToken }) {
  const [mode, setMode] = useState("replay");
  const [scenarioId, setScenarioId] = useState(scenarios.scenarios[0].id);
  const [reports, setReports] = useState([]);
  const [selectedReportIds, setSelectedReportIds] = useState([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [reportsError, setReportsError] = useState("");
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState(null);
  const [askError, setAskError] = useState("");
  const [asking, setAsking] = useState(false);
  const inFlight = useRef(false);
  const selectedScenario = scenarios.scenarios.find((scenario) => scenario.id === scenarioId);
  const recordedScenario = benchmark.showcaseReplay?.cases?.find((item) => item.questionId === scenarioId);
  const completedReports = reports.filter((report) => report.processing_status === "completed");
  const retrieval = benchmark.metrics.lexicalRecallAt5;
  const baseline = benchmark.metrics.lexicalRecallAt5Baseline;
  const textExtraction = benchmark.metrics.textLayerFieldAccuracy;
  const retrievalLatency = benchmark.metrics.lexicalRetrievalLatencyMs;
  const evaluationDate = new Date(benchmark.evaluatedAt);

  useEffect(() => {
    if (mode !== "live" || !authToken) return undefined;
    const controller = new AbortController();
    setReportsLoading(true);
    setReportsError("");
    fetchReports(authToken, { signal: controller.signal })
      .then((data) => {
        const ownedReports = Array.isArray(data.reports) ? data.reports : [];
        setReports(ownedReports);
        setSelectedReportIds((current) => current.filter((id) =>
          ownedReports.some((report) => report.id === id && report.processing_status === "completed")
        ));
      })
      .catch((error) => {
        if (error.name !== "AbortError") setReportsError(error.message || "Unable to load your reports.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setReportsLoading(false);
      });
    return () => controller.abort();
  }, [authToken, mode]);

  useEffect(() => {
    setQuestion(mode === "replay" ? selectedScenario.question : "");
    setResult(null);
    setAskError("");
  }, [mode, selectedScenario]);

  const startDemo = () => document.getElementById("showcase-demo")?.scrollIntoView({ behavior: "smooth", block: "start" });

  const submitLiveQuestion = async (event) => {
    event.preventDefault();
    if (inFlight.current || !authToken || !selectedReportIds.length || question.trim().length < 3) return;
    inFlight.current = true;
    setAsking(true);
    setAskError("");
    setResult(null);
    try {
      setResult(await askDocuments({ reportIds: selectedReportIds, question: question.trim() }, authToken));
    } catch (error) {
      setAskError(error.message || "The document question could not be completed.");
    } finally {
      inFlight.current = false;
      setAsking(false);
    }
  };

  const toggleReport = (id) => setSelectedReportIds((current) => {
    if (current.includes(id)) return current.filter((selected) => selected !== id);
    if (current.length >= 5) return current;
    return [...current, id];
  });

  return (
    <main aria-labelledby="showcase-title" style={{ maxWidth: 1140, margin: "0 auto", display: "grid", gap: 20 }}>
      <section style={{ ...cardStyle, background: `linear-gradient(135deg, #fff 0%, ${T.paper} 100%)`, padding: "clamp(20px, 4vw, 36px)" }}>
        <div style={{ color: T.clayDeep, fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase" }}>Demo Day · December 4, 2026</div>
        <h1 id="showcase-title" style={{ color: T.ink, fontFamily: "Fraunces, serif", fontSize: "clamp(28px, 5vw, 42px)", fontWeight: 500, lineHeight: 1.15, margin: "9px 0 12px" }}>
          MedPath AI — Evidence-Grounded Healthcare Document Intelligence
        </h1>
        <p style={{ color: T.inkSoft, fontSize: 15, lineHeight: 1.7, maxWidth: 800, margin: 0 }}>
          Medical reports can be difficult to search, compare, and discuss. MedPath AI extracts page-aware text and helps people ask questions while keeping answers tied to passages in their documents.
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, marginTop: 20 }}>
          <button type="button" onClick={startDemo} style={{ display: "inline-flex", alignItems: "center", gap: 8, border: 0, borderRadius: 9, background: T.teal, color: "#fff", cursor: "pointer", fontWeight: 700, padding: "11px 16px", minHeight: 44 }}>
            <Play size={16} aria-hidden="true" /> Start three-minute demo
          </button>
          <a href="#showcase-results" style={{ color: T.tealDeep, fontSize: 13, fontWeight: 700 }}>Jump to measured results</a>
        </div>
        <p style={{ color: T.inkSoft, fontSize: 12, lineHeight: 1.6, margin: "16px 0 0" }}>
          Informational use only. This demonstration is not a diagnosis or treatment recommendation. All replay scenarios are synthetic and not for clinical use.
        </p>
      </section>

      <section id="showcase-demo" aria-labelledby="demo-heading" style={cardStyle}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
          <div>
            <div style={{ color: T.clayDeep, fontSize: 11, fontWeight: 700, letterSpacing: 0.8, textTransform: "uppercase" }}>1–3 · Choose, ask, inspect evidence</div>
            <h2 id="demo-heading" style={{ color: T.ink, fontSize: 20, margin: "5px 0" }}>Interactive document demo</h2>
          </div>
          <div role="group" aria-label="Demo mode" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button type="button" aria-pressed={mode === "replay"} onClick={() => setMode("replay")} style={modeButton(mode === "replay")}>Benchmark replay</button>
            <button type="button" aria-pressed={mode === "live"} onClick={() => setMode("live")} style={modeButton(mode === "live")}>Live with my reports</button>
          </div>
        </div>

        {mode === "replay" ? (
          <div style={{ marginTop: 14 }}>
            <div role="note" style={{ display: "flex", alignItems: "flex-start", gap: 9, color: T.clayDeep, background: "#C97D4512", borderRadius: 9, padding: 11, fontSize: 12.5, lineHeight: 1.5 }}>
              <FlaskConical size={17} aria-hidden="true" style={{ flex: "0 0 auto" }} />
              <span><strong>Benchmark gold-label replay · not a live model answer.</strong> The expected outcome and excerpts below come from the versioned synthetic dataset and its labeled source passages. No AI request is made.</span>
            </div>
            <div role="group" aria-label="Choose a demonstration scenario" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 8, marginTop: 13 }}>
              {scenarios.scenarios.map((scenario, index) => (
                <button key={scenario.id} type="button" aria-pressed={scenario.id === scenarioId} onClick={() => setScenarioId(scenario.id)} style={scenarioButton(scenario.id === scenarioId)}>
                  <span style={{ display: "block", color: T.inkSoft, fontSize: 10.5, fontWeight: 700, textTransform: "uppercase" }}>Scenario {String.fromCharCode(65 + index)}</span>
                  <span style={{ display: "block", marginTop: 4 }}>{scenario.title}</span>
                </button>
              ))}
            </div>
            <label htmlFor="replay-question" style={{ display: "block", color: T.ink, fontSize: 13, fontWeight: 700, marginTop: 15 }}>Question from the labeled case</label>
            <input id="replay-question" readOnly value={selectedScenario.question} style={fieldStyle} />
            <ReplayResult scenario={selectedScenario} recorded={recordedScenario} />
          </div>
        ) : (
          <form onSubmit={submitLiveQuestion} style={{ marginTop: 14 }}>
            <div role="note" style={{ color: T.inkSoft, background: T.paper, borderRadius: 9, padding: 11, fontSize: 12.5, lineHeight: 1.5 }}>
              Live requests use the authenticated document-question endpoint and only your own completed reports. No synthetic report is added to your account.
            </div>
            {reportsLoading && <p role="status" style={{ color: T.inkSoft }}><LoaderCircle size={15} aria-hidden="true" /> Loading your reports…</p>}
            {reportsError && <p role="alert" style={{ color: T.red, fontSize: 13 }}>{reportsError}</p>}
            {!reportsLoading && !reportsError && completedReports.length === 0 && (
              <p role="status" style={{ color: T.inkSoft, fontSize: 13 }}>No completed reports are available for live questions. You can continue with the labeled benchmark replay.</p>
            )}
            {completedReports.length > 0 && (
              <>
                <fieldset style={{ border: 0, margin: "14px 0", padding: 0 }}>
                  <legend style={{ color: T.ink, fontSize: 13, fontWeight: 700, marginBottom: 8 }}>Choose 1–5 of your completed reports</legend>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8 }}>
                    {completedReports.map((report) => (
                      <label key={report.id} style={{ display: "flex", alignItems: "flex-start", gap: 8, border: `1px solid ${T.line}`, borderRadius: 9, padding: 10, fontSize: 12.5, color: T.ink, cursor: "pointer" }}>
                        <input type="checkbox" checked={selectedReportIds.includes(report.id)} onChange={() => toggleReport(report.id)} disabled={!selectedReportIds.includes(report.id) && selectedReportIds.length >= 5} />
                        <span>{report.original_name || report.report_type || "Medical report"}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <label htmlFor="live-question" style={{ display: "block", color: T.ink, fontSize: 13, fontWeight: 700 }}>Ask a question about selected reports</label>
                <textarea id="live-question" value={question} onChange={(event) => setQuestion(event.target.value)} minLength={3} maxLength={500} required rows={3} placeholder="Ask what the selected reports state…" style={{ ...fieldStyle, resize: "vertical" }} />
                <button type="submit" disabled={asking || !authToken || !selectedReportIds.length || question.trim().length < 3} style={{ display: "inline-flex", alignItems: "center", gap: 8, border: 0, borderRadius: 9, background: asking ? T.inkSoft : T.teal, color: "#fff", cursor: asking ? "wait" : "pointer", fontWeight: 700, padding: "10px 15px", minHeight: 42, marginTop: 10 }}>
                  {asking ? <><LoaderCircle size={16} aria-hidden="true" /> Asking…</> : "Ask selected reports"}
                </button>
                {asking && <p role="status" style={{ color: T.inkSoft, fontSize: 12.5 }}>Requesting a source-grounded response from the authenticated service…</p>}
              </>
            )}
            {askError && <p role="alert" style={{ color: T.red, fontSize: 13 }}>{askError}</p>}
            <LiveResult result={result} />
          </form>
        )}
      </section>

      <section id="showcase-results" aria-labelledby="results-heading" style={cardStyle}>
        <div style={{ color: T.clayDeep, fontSize: 11, fontWeight: 700, letterSpacing: 0.8, textTransform: "uppercase" }}>4 · Inspect measured results</div>
        <h2 id="results-heading" style={{ color: T.ink, fontSize: 20, margin: "5px 0 12px" }}>Evaluation on fictional documents</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 10 }}>
          <ResultCard label="Dataset / evaluation run" value={`${benchmark.dataset.documentCount} docs · ${benchmark.dataset.questionCount} questions`} detail={`${evaluationDate.toLocaleString()} · hash ${benchmark.dataset.sha256.slice(0, 12)}…`} />
          <ResultCard label="Lexical Recall@5 baseline" value={percent(baseline.value)} detail={`${baseline.hits}/${baseline.total} answerable labels · before repeated-line penalty`} />
          <ResultCard label="Lexical Recall@5 adjusted" value={percent(retrieval.value)} detail={`${retrieval.hits}/${retrieval.total} answerable labels · lexical only`} />
          <ResultCard label="Text-PDF extraction" value={`${textExtraction.correct}/${textExtraction.total}`} detail="Exact numeric fields from embedded text; not scanned OCR" />
          <ResultCard label="Lexical retrieval latency" value={`${retrievalLatency.median.toFixed(2)} ms median`} detail={`${retrievalLatency.p95.toFixed(2)} ms p95 · in-process retrieval only`} />
          <ResultCard label="Live model / scanned OCR" value="Not evaluated / unavailable" detail="Gemini calls were not made; Tesseract is not installed." />
        </div>
        <p style={{ color: T.inkSoft, fontSize: 11.5, lineHeight: 1.5, margin: "10px 0 0" }}>
          Same run and labels for both ranks · top five · 600-character chunks · adjusted BM25 score is multiplied by distinct normalized lines divided by all non-empty lines.
        </p>
        <div style={{ marginTop: 12, borderTop: `1px solid ${T.line}`, paddingTop: 11 }}>
          <strong style={{ color: T.ink, fontSize: 12.5 }}>Recall@5 by category · baseline → adjusted</strong>
          <ul style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 5, paddingLeft: 18, color: T.inkSoft, fontSize: 12.5 }}>
            {Object.entries(retrieval.byCategory).map(([category, metric]) => (
              <li key={category}>{category.replaceAll("_", " ")}: {baseline.byCategory[category].hits}/{baseline.byCategory[category].total} → {metric.hits}/{metric.total}</li>
            ))}
          </ul>
        </div>
        <a href="#" onClick={(event) => { event.preventDefault(); document.getElementById("showcase-architecture")?.scrollIntoView({ behavior: "smooth" }); }} style={{ display: "inline-flex", alignItems: "center", gap: 6, color: T.tealDeep, fontSize: 12.5, fontWeight: 700, marginTop: 5 }}>
          Next: inspect architecture <ArrowDown size={14} aria-hidden="true" />
        </a>
      </section>

      <section id="showcase-architecture" aria-labelledby="architecture-heading" style={cardStyle}>
        <div style={{ color: T.clayDeep, fontSize: 11, fontWeight: 700, letterSpacing: 0.8, textTransform: "uppercase" }}>5 · Explore the architecture</div>
        <h2 id="architecture-heading" style={{ color: T.ink, fontSize: 20, margin: "5px 0" }}>The implemented evidence path</h2>
        <p style={{ color: T.inkSoft, fontSize: 12.5, lineHeight: 1.6, margin: "0 0 12px" }}>
          Upload and processing path: React → authenticated Express API → PostgreSQL report storage; Express calls the protected OCR service, then stores page-aware chunks. Question path: authenticated Express → owner-scoped PostgreSQL lexical retrieval → citation validation → Gemini when configured.
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 9, alignItems: "stretch" }}>
          <ArchitectureNode icon={FileCheck2} title="React application" detail="Reports, evidence viewer, evaluation, and showcase." status="Verified in current test environment" />
          <ArchitectureNode icon={ArrowRight} title="Express API" detail="Authenticated report ownership and /documents/ask." status="Verified in current test environment" />
          <ArchitectureNode icon={Database} title="PostgreSQL" detail="Reports and document_chunks; additive schema, ownership, indexing, and cleanup tested on a fresh disposable PostgreSQL database." status="P6 integration passed · pgvector unavailable" />
          <ArchitectureNode icon={FlaskConical} title="Python OCR + indexing" detail="Embedded PDF text and chunk indexing; scanned OCR requires Tesseract." status="Text path tested · scanned OCR unavailable here" />
          <ArchitectureNode icon={BookOpen} title="Lexical retrieval" detail="BM25 with repeated-line redundancy adjustment; no semantic claim." status="Measured on synthetic benchmark" />
          <ArchitectureNode icon={ShieldCheck} title="Grounded answer service" detail="Gemini answer and citation validation are wired; no live benchmark call was made." status="Implemented · live Gemini not evaluated" />
        </div>
        <div role="note" style={{ marginTop: 12, background: T.paper, borderRadius: 9, padding: 10, color: T.inkSoft, fontSize: 12, lineHeight: 1.5 }}>
          pgvector/embeddings were unavailable in the tested environment. The production database schema has an optional vector path, but this benchmark and diagram make no semantic retrieval performance claim.
        </div>
      </section>

      <footer style={{ color: T.inkSoft, fontSize: 11.5, lineHeight: 1.5, padding: "0 2px 12px" }}>
        All showcase records are fictional. MedPath AI supports document understanding for informational use; it does not provide diagnosis or treatment guidance.
      </footer>
    </main>
  );
}

function modeButton(active) {
  return { border: `1px solid ${active ? T.teal : T.line}`, borderRadius: 8, background: active ? `${T.teal}10` : "#fff", color: active ? T.tealDeep : T.inkSoft, cursor: "pointer", fontSize: 12.5, fontWeight: 700, minHeight: 40, padding: "8px 11px" };
}

function scenarioButton(active) {
  return { textAlign: "left", border: `1px solid ${active ? T.teal : T.line}`, borderRadius: 9, background: active ? `${T.teal}0A` : "#fff", color: T.ink, cursor: "pointer", fontSize: 13, fontWeight: 700, minHeight: 58, padding: 10 };
}

function ResultCard({ label, value, detail }) {
  return (
    <article style={{ minWidth: 0, background: T.paper, borderRadius: 10, padding: 12 }}>
      <div style={{ color: T.inkSoft, fontSize: 11.5, fontWeight: 700 }}>{label}</div>
      <div style={{ color: T.tealDeep, fontSize: 19, fontWeight: 700, fontVariantNumeric: "tabular-nums", marginTop: 6, overflowWrap: "anywhere" }}>{value}</div>
      <p style={{ color: T.inkSoft, fontSize: 11, lineHeight: 1.45, margin: "5px 0 0" }}>{detail}</p>
    </article>
  );
}

function percent(value) {
  return typeof value === "number" ? `${(value * 100).toFixed(1)}%` : "Not evaluated";
}

const fieldStyle = {
  display: "block",
  width: "100%",
  minHeight: 42,
  border: `1px solid ${T.line}`,
  borderRadius: 8,
  background: "#fff",
  color: T.ink,
  font: "inherit",
  fontSize: 13,
  marginTop: 6,
  padding: 10,
};
