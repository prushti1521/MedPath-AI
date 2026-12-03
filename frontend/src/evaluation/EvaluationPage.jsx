import React from "react";
import { AlertCircle, BarChart3, Database, FileCheck2, FlaskConical, Gauge, ShieldCheck } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import results from "./results.json";
import { T } from "../theme.js";

function formatPercent(metric) {
  if (metric?.status === "unavailable") return "Unavailable";
  if (metric?.status !== "measured" || typeof metric.value !== "number") return "Not evaluated";
  return `${(metric.value * 100).toFixed(1)}%`;
}

function MetricCard({ label, metric, icon: Icon, detail }) {
  const unavailable = metric?.status === "unavailable";
  const measured = metric?.status === "measured";
  const value = metric?.displayValue
    || (typeof metric?.value === "number" && (measured || metric?.status === "partial")
      ? formatPercent(metric)
      : unavailable
        ? "Unavailable"
        : "Not evaluated");
  return (
    <article style={{ minWidth: 0, background: "#fff", border: `1px solid ${T.line}`, borderRadius: 13, padding: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, color: T.inkSoft, fontSize: 12, fontWeight: 700 }}>
        <Icon size={16} aria-hidden="true" color={unavailable ? T.amber : T.teal} />{label}
      </div>
      <div style={{ marginTop: 10, color: measured ? T.tealDeep : unavailable ? T.amber : T.inkSoft, fontSize: 25, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
        {value}
      </div>
      {detail && <p style={{ color: T.inkSoft, fontSize: 11.5, lineHeight: 1.5, margin: "7px 0 0", overflowWrap: "anywhere" }}>{detail}</p>}
      {metric?.reason && <p style={{ color: T.inkSoft, fontSize: 11.5, lineHeight: 1.5, margin: "7px 0 0" }}>{metric.reason}</p>}
    </article>
  );
}

function SummaryCard({ label, value, icon: Icon, detail }) {
  return (
    <article style={{ minWidth: 0, background: "#fff", border: `1px solid ${T.line}`, borderRadius: 13, padding: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, color: T.inkSoft, fontSize: 12, fontWeight: 700 }}>
        <Icon size={16} aria-hidden="true" color={T.teal} />{label}
      </div>
      <div style={{ marginTop: 10, color: T.tealDeep, fontSize: 25, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{value}</div>
      <p style={{ color: T.inkSoft, fontSize: 11.5, lineHeight: 1.5, margin: "7px 0 0", overflowWrap: "anywhere" }}>{detail}</p>
    </article>
  );
}

function RateCard({ label, value, total, status, reason, icon }) {
  const count = typeof total === "number" && value !== null ? `${Math.round(value * total)} / ${total} labeled cases` : "";
  const detail = [count, reason].filter(Boolean).join(" · ");
  return <MetricCard label={label} metric={{ status, value }} icon={icon} detail={detail} />;
}

function formatLatency(metric, field) {
  if (metric?.status !== "measured" || typeof metric[field] !== "number") return "Not evaluated";
  return `${metric[field].toFixed(2)} ms`;
}

export default function EvaluationPage() {
  const retrieval = results.metrics.lexicalRecallAt5;
  const retrievalBaseline = results.metrics.lexicalRecallAt5Baseline;
  const categoryData = Object.entries(retrieval.byCategory || {}).map(([category, data]) => ({
    category: category.replaceAll("_", " "),
    recall: data.recallAt5,
    hits: data.hits,
    count: data.total,
  }));
  const scanned = results.metrics.ocrFieldAccuracy;
  const textLayer = results.metrics.textLayerFieldAccuracy;
  const retrievalLatency = results.metrics.lexicalRetrievalLatencyMs;
  const responseLatency = results.metrics.responseLatencyMs;
  const baseline = results.metrics.baselineComparison;
  const evaluatedAt = new Date(results.evaluatedAt);

  return (
    <main aria-labelledby="evaluation-title" style={{ maxWidth: 1140, margin: "0 auto" }}>
      <div style={{ color: T.clayDeep, fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", marginBottom: 6 }}>Technical evaluation</div>
      <h1 id="evaluation-title" style={{ margin: 0, color: T.ink, fontFamily: "Fraunces, serif", fontSize: 30, fontWeight: 500 }}>AI evaluation dashboard</h1>
      <p style={{ color: T.inkSoft, fontSize: 14, lineHeight: 1.6, maxWidth: 760, margin: "8px 0 18px" }}>
        Reproducible measurements on a versioned set of fictional documents. Unrun model-answer metrics are shown as such—not estimated.
      </p>

      <section aria-label="Benchmark dataset summary" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginBottom: 16 }}>
        <SummaryCard label="Synthetic documents" value={results.dataset.documentCount} icon={FileCheck2} detail={`${results.dataset.formatCounts.text_pdf} text PDFs and ${results.dataset.formatCounts.scanned_pdf} scanned PDFs`} />
        <SummaryCard label="Labeled questions" value={results.dataset.questionCount} icon={FlaskConical} detail="Answerable, missing, difficult-retrieval, and conflicting evidence cases" />
        <SummaryCard label="Retrieval mode" value="Lexical + vector" icon={Database} detail="BM25 and pgvector Recall@5 measured with local 384-dimensional embeddings." />
        <SummaryCard label="Last run" value={Number.isNaN(evaluatedAt.getTime()) ? "Unavailable" : evaluatedAt.toLocaleDateString()} icon={Gauge} detail={Number.isNaN(evaluatedAt.getTime()) ? "Evaluation date unavailable" : evaluatedAt.toLocaleString()} />
      </section>

      <section aria-label="Measured evaluation metrics" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(205px, 1fr))", gap: 12 }}>
        <MetricCard
          label="Text-layer field accuracy"
          metric={textLayer}
          icon={FileCheck2}
          detail={textLayer?.status === "measured" ? `${textLayer.correct}/${textLayer.total} gold numerical fields extracted exactly from text-based PDF fixtures. This is not scanned OCR accuracy.` : undefined}
        />
        <MetricCard
          label="Scanned OCR field accuracy"
          metric={scanned}
          icon={AlertCircle}
          detail={scanned?.status === "measured" ? `${scanned.correct}/${scanned.total} scanned fields matched exactly.` : scanned?.reason || "Scanned image OCR evaluation has not run."}
        />
        <RateCard
          label="Lexical Recall@5 baseline"
          value={retrievalBaseline.value}
          total={retrievalBaseline.total}
          status={retrievalBaseline.status}
          reason={retrievalBaseline.status === "measured" ? `${retrievalBaseline.hits}/${retrievalBaseline.total} answerable labels before repeated-line penalty.` : retrievalBaseline.reason}
          icon={SearchIcon}
        />
        <RateCard
          label="Lexical Recall@5"
          value={retrieval.value}
          total={retrieval.total}
          status={retrieval.status}
          reason={retrieval.status === "measured" ? `${retrieval.hits}/${retrieval.total} answerable labels had at least one evidence-containing passage among the top five.` : retrieval.reason}
          icon={SearchIcon}
        />
        <RateCard
          label="Semantic Recall@5"
          value={results.metrics.semanticRecallAt5.value}
          total={results.metrics.semanticRecallAt5.total}
          status={results.metrics.semanticRecallAt5.status}
          reason={results.metrics.semanticRecallAt5.reason}
          icon={Database}
        />
        <RateCard
          label="Hybrid Recall@5"
          value={results.metrics.hybridRecallAt5.value}
          total={results.metrics.hybridRecallAt5.total}
          status={results.metrics.hybridRecallAt5.status}
          reason={results.metrics.hybridRecallAt5.reason}
          icon={Database}
        />
        <RateCard label="Answer correctness" value={null} total={null} status={results.metrics.answerCorrectness.status} reason={results.metrics.answerCorrectness.reason || "Live Gemini comparison not run."} icon={ShieldCheck} />
        <RateCard label="Citation support rate" value={null} total={null} status={results.metrics.citationSupportRate.status} reason={results.metrics.citationSupportRate.reason || "Live model citations have not been evaluated."} icon={ShieldCheck} />
        <RateCard label="Appropriate abstention" value={null} total={null} status={results.metrics.appropriateAbstentionRate.status} reason={results.metrics.appropriateAbstentionRate.reason || "Live Gemini comparison not run."} icon={AlertCircle} />
        <RateCard label="End-to-end success" value={null} total={null} status={results.metrics.endToEndSuccessRate.status} reason={results.metrics.endToEndSuccessRate.reason} icon={Gauge} />
        <MetricCard label="Model response latency" metric={{ status: responseLatency.status }} icon={Gauge} detail={responseLatency.status === "measured" ? `Median ${formatLatency(responseLatency, "median")} · p95 ${formatLatency(responseLatency, "p95")}` : responseLatency.reason} />
        <MetricCard
          label="Lexical retrieval latency"
          metric={{ status: retrievalLatency.status, displayValue: retrievalLatency.status === "measured" ? `${retrievalLatency.median.toFixed(2)} ms` : undefined }}
          icon={Gauge}
          detail={retrievalLatency.status === "measured" ? `Median · p95 ${formatLatency(retrievalLatency, "p95")} · ${retrievalLatency.samples} questions (in-process BM25 only)` : "Not evaluated"}
        />
        <MetricCard
          label="Hybrid retrieval latency"
          metric={{ status: results.metrics.hybridRetrievalLatencyMs.status, displayValue: results.metrics.hybridRetrievalLatencyMs.status === "measured" ? `${results.metrics.hybridRetrievalLatencyMs.median.toFixed(2)} ms` : undefined }}
          icon={Gauge}
          detail={results.metrics.hybridRetrievalLatencyMs.status === "measured"
            ? `Median · p95 ${formatLatency(results.metrics.hybridRetrievalLatencyMs, "p95")} · ${results.metrics.hybridRetrievalLatencyMs.samples} questions; query embeddings precomputed`
            : results.metrics.hybridRetrievalLatencyMs.reason}
        />
      </section>

      <section aria-labelledby="recall-chart-title" style={{ background: "#fff", border: `1px solid ${T.line}`, borderRadius: 14, padding: "16px 18px", marginTop: 16 }}>
        <h2 id="recall-chart-title" style={{ margin: 0, color: T.ink, fontSize: 16 }}>Lexical Recall@5 by answerable question category</h2>
        <p style={{ color: T.inkSoft, fontSize: 12, margin: "5px 0 0" }}>A hit requires at least one top-five passage to contain the labeled passage for the correct document and page.</p>
        {categoryData.length ? (
          <div role="group" aria-label="Bar chart showing measured lexical Recall at five by answerable question category" style={{ width: "100%", height: 260, marginTop: 12 }}>
            <ResponsiveContainer>
              <BarChart data={categoryData} margin={{ top: 8, right: 12, bottom: 28, left: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={T.line} />
                <XAxis dataKey="category" angle={-15} textAnchor="end" interval={0} height={56} tick={{ fill: T.inkSoft, fontSize: 11 }} />
                <YAxis domain={[0, 1]} tickFormatter={(value) => `${Math.round(value * 100)}%`} tick={{ fill: T.inkSoft, fontSize: 11 }} />
                <Tooltip formatter={(value, name, item) => [`${(Number(value) * 100).toFixed(1)}% (${item.payload.count} cases)`, "Recall@5"]} />
                <Bar dataKey="recall" fill={T.teal} radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        ) : <p style={{ color: T.inkSoft, fontSize: 13 }}>Not evaluated.</p>}
        {categoryData.length > 0 && (
          <ul aria-label="Measured Recall@5 category results" style={{ display: "flex", flexWrap: "wrap", gap: "8px 18px", listStyle: "none", padding: 0, margin: "4px 0 0", color: T.inkSoft, fontSize: 12 }}>
            {categoryData.map((item) => (
              <li key={item.category}>{item.category}: {item.hits}/{item.count} ({(item.recall * 100).toFixed(1)}%)</li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="comparison-title" style={{ background: "#fff", border: `1px solid ${T.line}`, borderRadius: 14, padding: "16px 18px", marginTop: 16 }}>
        <h2 id="comparison-title" style={{ margin: 0, color: T.ink, fontSize: 16 }}>Gemini baseline vs. document RAG</h2>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 9, color: T.inkSoft, fontSize: 13, lineHeight: 1.55, marginTop: 10 }}>
          <AlertCircle size={17} aria-hidden="true" color={T.amber} style={{ flex: "0 0 auto", marginTop: 1 }} />
          <p style={{ margin: 0 }}>
            {baseline.status === "measured"
              ? `Measured comparison available for ${baseline.questionCount} synthetic questions using ${baseline.model}. Correctness and citation support are scored separately.`
              : "NOT RUN. No live Gemini baseline or document-RAG calls were made; no answer quality or citation metrics are inferred from unit tests."}
          </p>
        </div>
      </section>

      <p style={{ color: T.inkSoft, fontSize: 11.5, lineHeight: 1.5, margin: "14px 0" }}>
        {results.dataset.safety} Dataset composition: {Object.entries(results.dataset.categoryCounts).map(([name, count]) => `${name.replaceAll("_", " ")} ${count}`).join(" · ")}.
      </p>
    </main>
  );
}

const SearchIcon = BarChart3;
