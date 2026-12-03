import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, BookOpen, CheckCircle2, Clock3, FileText, GitCompare,
  HelpCircle, Info, LoaderCircle, RefreshCw, Search, ShieldCheck, XCircle,
} from "lucide-react";
import { T } from "../theme.js";
import { askDocuments, fetchReportStatus, fetchReportText, processReportRequest } from "./api.js";

const activeStatuses = new Set(["pending", "processing"]);
const verifiedStatuses = new Set(["answered", "conflicting"]);

function documentName(report) {
  return report.original_name || String(report.report_type || "Medical report").replaceAll("_", " ");
}

function StatusBadge({ status }) {
  const styles = {
    pending: { label: "Pending", color: T.blue, icon: Clock3 },
    processing: { label: "Processing", color: T.amber, icon: LoaderCircle },
    completed: { label: "Ready for questions", color: T.sage, icon: CheckCircle2 },
    failed: { label: "Processing failed", color: T.red, icon: XCircle },
    not_processed: { label: "Not processed", color: T.inkSoft, icon: HelpCircle },
    not_ready: { label: "Not processed", color: T.inkSoft, icon: HelpCircle },
  };
  const current = styles[status] || styles.not_processed;
  const Icon = current.icon;
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: current.color, background: `${current.color}14`, borderRadius: 999, padding: "5px 9px", fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" }}>
      <Icon aria-hidden="true" size={14} />{current.label}
    </span>
  );
}

function EvidenceList({ citations }) {
  if (!citations?.length) return null;
  return (
    <section aria-label="Supporting evidence" style={{ display: "grid", gap: 10, marginTop: 16 }}>
      <h3 style={{ display: "flex", alignItems: "center", gap: 7, margin: 0, color: T.ink, fontSize: 14 }}>
        <BookOpen size={16} aria-hidden="true" /> Evidence cited in this answer
      </h3>
      {citations.map((citation, index) => (
        <blockquote key={`${citation.chunkId || citation.sourceId}-${index}`} style={{ margin: 0, padding: "12px 14px", borderLeft: `3px solid ${T.teal}`, borderRadius: "0 9px 9px 0", background: T.paper }}>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 6, color: T.inkSoft, fontSize: 12, marginBottom: 7 }}>
            <strong style={{ color: T.tealDeep }}>{citation.documentName || "Uploaded document"}</strong>
            {Number.isInteger(citation.page) && <span>Page {citation.page}</span>}
          </div>
          <p style={{ margin: 0, color: T.ink, fontSize: 13.5, lineHeight: 1.55 }}>“{citation.passage}”</p>
        </blockquote>
      ))}
    </section>
  );
}

function AnswerPanel({ result }) {
  if (!result) return null;
  const isVerified = result.status === "answered";
  const isConflict = result.status === "conflicting";
  const isMissing = result.status === "not_found";
  const heading = isVerified ? "Document-supported answer" : isConflict ? "Conflicting information found" : isMissing ? "Information not found" : "Answer could not be verified";
  const tone = isVerified ? T.sage : isConflict ? T.amber : isMissing ? T.blue : T.red;
  const Icon = isVerified ? ShieldCheck : isConflict ? GitCompare : isMissing ? Search : AlertTriangle;
  const citations = verifiedStatuses.has(result.status) && Array.isArray(result.citations) ? result.citations : [];

  return (
    <div role="region" aria-label={heading} style={{ border: `1px solid ${tone}55`, background: `${tone}09`, borderRadius: 12, padding: 16, marginTop: 16 }}>
      <h3 style={{ display: "flex", alignItems: "center", gap: 8, color: tone, fontSize: 15, margin: 0 }}>
        <Icon size={18} aria-hidden="true" />{heading}
      </h3>
      <p style={{ color: T.ink, lineHeight: 1.65, fontSize: 14, margin: "10px 0 0" }}>{result.answer}</p>
      {isConflict && result.conflicts?.map((conflict, index) => (
        <div key={`${conflict.summary}-${index}`} style={{ marginTop: 12, padding: 12, borderRadius: 9, background: "#fff" }}>
          <strong style={{ color: T.ink, fontSize: 13 }}>What differs</strong>
          <p style={{ color: T.inkSoft, fontSize: 13, lineHeight: 1.5, margin: "5px 0 0" }}>{conflict.summary}</p>
        </div>
      ))}
      {isMissing && result.missing?.length > 0 && (
        <div style={{ marginTop: 12, color: T.inkSoft, fontSize: 13 }}>
          <strong>Not present in the selected document(s):</strong> {result.missing.join("; ")}
        </div>
      )}
      {result.status === "unverified" && (
        <p style={{ color: T.red, fontSize: 12.5, fontWeight: 600, margin: "10px 0 0" }}>
          This response is not confirmed by the document. Do not rely on it as medical information.
        </p>
      )}
      {result.status === "answered" && <EvidenceList citations={citations} />}
      {isConflict && (
        <EvidenceList citations={citations} />
      )}
    </div>
  );
}

export default function DocumentIntelligence({ reports, authToken, onReportUpdate }) {
  const [previewId, setPreviewId] = useState("");
  const [pages, setPages] = useState([]);
  const [previewStatus, setPreviewStatus] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [pollingError, setPollingError] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState("");
  const [result, setResult] = useState(null);
  const [retryingId, setRetryingId] = useState("");
  const inFlight = useRef(false);

  const reportKey = reports.map((report) => `${report.id}:${report.processing_status || ""}`).join("|");
  useEffect(() => {
    let active = true;
    let timer;
    const poll = async () => {
      const current = reports.filter((report) => activeStatuses.has(report.processing_status));
      if (!current.length) return;
      const updates = await Promise.all(current.map(async (report) => {
        try {
          const status = await fetchReportStatus(report.id, authToken);
          return {
            ...report,
            processing_status: status.status,
            processing_error: status.error,
            processing_poll_error: "",
            page_count: status.pageCount,
            extraction_warnings: status.warnings || [],
          };
        } catch (error) {
          return { ...report, processing_poll_error: error.message || "Unable to refresh processing status." };
        }
      }));
      if (active) {
        if (updates.some((report) => report.processing_poll_error)) setPollingError("Some processing statuses could not be refreshed. The page will keep trying.");
        else setPollingError("");
        updates.forEach((report) => onReportUpdate(report));
        timer = window.setTimeout(poll, 2500);
      }
    };
    if (reports.some((report) => activeStatuses.has(report.processing_status))) timer = window.setTimeout(poll, 1000);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [authToken, reportKey, onReportUpdate, reports]);

  const completedReports = useMemo(() => reports.filter((report) => report.processing_status === "completed"), [reports]);
  const previewReport = reports.find((report) => report.id === previewId);

  useEffect(() => {
    if (!completedReports.length) {
      setPreviewId("");
      return;
    }
    if (!completedReports.some((report) => report.id === previewId)) setPreviewId(completedReports[0].id);
  }, [completedReports, previewId]);

  useEffect(() => {
    setSelectedIds((current) => current.filter((id) => completedReports.some((report) => report.id === id)));
  }, [completedReports]);

  useEffect(() => {
    if (!previewId) {
      setPages([]);
      setPreviewStatus(null);
      return undefined;
    }
    const controller = new AbortController();
    setPreviewLoading(true);
    setPreviewError("");
    setPages([]);
    fetchReportText(previewId, authToken, { signal: controller.signal })
      .then((data) => {
        setPreviewStatus(data.status);
        setPages(Array.isArray(data.pages) ? data.pages : []);
        if (data.status === "failed") setPreviewError(data.error || "Text extraction failed. You can retry processing below.");
        if (data.status === "not_processed") setPreviewError("This older report has not been processed yet. Use Retry processing to extract its text.");
      })
      .catch((error) => {
        if (error.name !== "AbortError") setPreviewError(error.message || "Unable to load extracted text.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setPreviewLoading(false);
      });
    return () => controller.abort();
  }, [authToken, previewId]);

  function toggleReport(id) {
    setSelectedIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
    setResult(null);
    setAskError("");
  }

  async function retryProcessing(report) {
    setRetryingId(report.id);
    setPreviewError("");
    try {
      const data = await processReportRequest(report.id, authToken);
      onReportUpdate({ ...report, processing_status: data.status, processing_error: data.error || null });
      if (previewId === report.id) setPreviewStatus(data.status);
    } catch (error) {
      setPreviewError(error.message || "Unable to retry document processing.");
    } finally {
      setRetryingId("");
    }
  }

  async function submitQuestion(event) {
    event.preventDefault();
    if (inFlight.current) return;
    setAskError("");
    setResult(null);
    inFlight.current = true;
    setAsking(true);
    try {
      const data = await askDocuments({ reportIds: selectedIds, question: question.trim() }, authToken);
      if (data.status === "unverified") setResult({ ...data, answer: data.answer || "I could not verify an answer from the selected document evidence." });
      else setResult(data);
    } catch (error) {
      const message = error.status === 401
        ? "Your session has expired or you are not authorized. Sign in again to continue."
        : error.status === 404
          ? "One or more selected reports are no longer available to your account."
          : error.status === 409
            ? "A selected report is still processing. Wait until it is ready, then ask again."
            : error.message || "Unable to get an answer. Please try again.";
      setAskError(message);
    } finally {
      inFlight.current = false;
      setAsking(false);
    }
  }

  return (
    <section aria-labelledby="document-intelligence-heading" style={{ display: "grid", gap: 16, margin: "24px 0" }}>
      <div>
        <div style={{ color: T.clayDeep, fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: "uppercase", marginBottom: 6 }}>Document Intelligence</div>
        <h2 id="document-intelligence-heading" style={{ margin: 0, color: T.ink, fontFamily: "Fraunces, serif", fontSize: 25, fontWeight: 500 }}>Ask questions with evidence</h2>
        <p style={{ color: T.inkSoft, fontSize: 13.5, lineHeight: 1.55, maxWidth: 700, margin: "7px 0 0" }}>
          Choose processed reports to ask about. Answers are limited to retrieved document passages; missing details are called out instead of guessed.
        </p>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 340px), 1fr))", gap: 16, alignItems: "start" }}>
        <div style={{ display: "grid", gap: 16 }}>
          <section aria-label="Report processing status" style={{ background: "#fff", border: `1px solid ${T.line}`, borderRadius: 14, padding: 17 }}>
            <h3 style={{ margin: "0 0 12px", color: T.ink, fontSize: 15 }}>Processing status</h3>
            {!reports.length ? <p style={{ margin: 0, color: T.inkSoft, fontSize: 13 }}>Your uploaded reports will appear here.</p> : (
              <div style={{ display: "grid", gap: 9 }}>
                {reports.map((report) => {
                  const status = report.processing_status || "not_processed";
                  const canRetry = status === "failed" || status === "not_processed";
                  return (
                    <div key={report.id} style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "10px 0", borderBottom: `1px solid ${T.line}` }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ color: T.ink, fontSize: 13, fontWeight: 600, overflowWrap: "anywhere" }}>{documentName(report)}</div>
                        <div style={{ color: T.inkSoft, fontSize: 11.5, marginTop: 4 }}>{report.uploaded_at ? new Date(report.uploaded_at).toLocaleDateString() : "Upload date unavailable"}</div>
                        {status === "failed" && report.processing_error && <div role="alert" style={{ color: T.red, fontSize: 12, marginTop: 4 }}>{report.processing_error}</div>}
                        {status === "completed" && report.extraction_warnings?.map((warning) => (
                          <div key={warning} role="status" style={{ color: T.clayDeep, fontSize: 12, marginTop: 4 }}>{warning}</div>
                        ))}
                        {report.processing_poll_error && <div role="alert" style={{ color: T.red, fontSize: 12, marginTop: 4 }}>{report.processing_poll_error}</div>}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                        <StatusBadge status={status} />
                        {canRetry && (
                          <button type="button" onClick={() => retryProcessing(report)} disabled={retryingId === report.id} aria-label={`Retry processing ${documentName(report)}`} style={{ display: "inline-flex", alignItems: "center", gap: 5, border: `1px solid ${T.line}`, background: "#fff", color: T.tealDeep, borderRadius: 8, padding: "6px 9px", cursor: "pointer", fontSize: 12 }}>
                            <RefreshCw size={13} aria-hidden="true" />{retryingId === report.id ? "Retrying…" : "Retry"}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          {pollingError && <p role="status" style={{ margin: 0, color: T.red, fontSize: 12.5 }}>{pollingError}</p>}

          <section aria-label="Extracted text preview" style={{ background: "#fff", border: `1px solid ${T.line}`, borderRadius: 14, padding: 17 }}>
            <h3 style={{ margin: "0 0 12px", color: T.ink, fontSize: 15 }}>Extracted text preview</h3>
            {!completedReports.length ? (
              <p style={{ margin: 0, color: T.inkSoft, fontSize: 13 }}>Extracted text will be available when a report finishes processing.</p>
            ) : (
              <>
                <label style={{ display: "grid", gap: 6, color: T.inkSoft, fontSize: 12, fontWeight: 600 }}>
                  Document
                  <select aria-label="Choose a report to preview" value={previewId} onChange={(event) => setPreviewId(event.target.value)} style={{ width: "100%", border: `1px solid ${T.line}`, borderRadius: 8, padding: 9, color: T.ink, background: "#fff" }}>
                    {completedReports.map((report) => <option key={report.id} value={report.id}>{documentName(report)}</option>)}
                  </select>
                </label>
                {previewLoading && <p role="status" aria-live="polite" style={{ color: T.inkSoft, fontSize: 13 }}>Loading extracted text…</p>}
                {previewError && <p role="alert" style={{ color: T.red, fontSize: 13 }}>{previewError}</p>}
                {!previewLoading && !previewError && previewStatus === "completed" && pages.length === 0 && <p style={{ color: T.inkSoft, fontSize: 13 }}>No text was extracted from this document.</p>}
                {!previewLoading && pages.length > 0 && (
                  <div aria-label={`Extracted text from ${documentName(previewReport || {})}`} style={{ display: "grid", gap: 10, maxHeight: 340, overflowY: "auto", marginTop: 12 }}>
                    {pages.map((page, index) => (
                      <article key={`${page.page_number || index}-${index}`} style={{ padding: 12, borderRadius: 9, background: T.paper, border: `1px solid ${T.line}` }}>
                        <div style={{ color: T.tealDeep, fontSize: 12, fontWeight: 700, marginBottom: 7 }}>Page {page.page_number || index + 1}</div>
                        <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: T.ink, fontSize: 13, lineHeight: 1.6, margin: 0 }}>{page.text || "No text on this page."}</p>
                      </article>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>
        </div>

        <section aria-label="Ask AI about your document" style={{ background: "#fff", border: `1px solid ${T.line}`, borderRadius: 14, padding: 17 }}>
          <h3 style={{ margin: "0 0 5px", color: T.ink, fontSize: 15 }}>Ask AI about your document</h3>
          <p style={{ color: T.inkSoft, fontSize: 12.5, lineHeight: 1.5, margin: "0 0 12px" }}>Select one or more completed reports as the only sources for your question.</p>
          {!completedReports.length ? (
            <p style={{ color: T.inkSoft, fontSize: 13 }}>No processed reports are ready yet. Your reports will become selectable when processing completes.</p>
          ) : (
            <form onSubmit={submitQuestion}>
              <fieldset style={{ border: 0, padding: 0, margin: "0 0 13px" }}>
                <legend style={{ color: T.inkSoft, fontSize: 12, fontWeight: 700, marginBottom: 7 }}>Choose source documents</legend>
                <div style={{ display: "grid", gap: 7 }}>
                  {completedReports.map((report) => (
                    <label key={report.id} style={{ display: "flex", alignItems: "flex-start", gap: 8, padding: 9, border: `1px solid ${selectedIds.includes(report.id) ? T.teal : T.line}`, borderRadius: 9, cursor: "pointer", fontSize: 13, color: T.ink }}>
                      <input type="checkbox" checked={selectedIds.includes(report.id)} onChange={() => toggleReport(report.id)} disabled={asking} aria-label={`Use ${documentName(report)} for questions`} />
                      <span style={{ overflowWrap: "anywhere" }}>{documentName(report)}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label htmlFor="document-question" style={{ display: "block", color: T.inkSoft, fontSize: 12, fontWeight: 700, marginBottom: 6 }}>Your question</label>
              <textarea id="document-question" value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={500} required minLength={3} rows={3} disabled={asking} placeholder="For example: What test results are listed in this report?" style={{ width: "100%", resize: "vertical", border: `1px solid ${T.line}`, borderRadius: 9, padding: 11, color: T.ink, lineHeight: 1.5 }} />
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 8 }}>
                <span style={{ color: T.inkSoft, fontSize: 11.5 }}>{question.length}/500</span>
                <button type="submit" disabled={asking || !selectedIds.length || question.trim().length < 3} style={{ display: "inline-flex", alignItems: "center", gap: 7, border: 0, borderRadius: 9, padding: "10px 14px", background: asking || !selectedIds.length || question.trim().length < 3 ? "#B9C4C0" : T.tealDeep, color: "#fff", fontWeight: 700, cursor: asking ? "wait" : "pointer" }}>
                  {asking ? <LoaderCircle size={16} aria-hidden="true" /> : <Search size={16} aria-hidden="true" />}
                  {asking ? "Checking documents…" : "Ask about selected reports"}
                </button>
              </div>
              {asking && <p role="status" aria-live="polite" style={{ color: T.inkSoft, fontSize: 12.5 }}>Searching document passages and checking the answer against its evidence…</p>}
              {askError && <p role="alert" style={{ color: T.red, fontSize: 13, marginTop: 12 }}>{askError}</p>}
              <AnswerPanel result={result} />
            </form>
          )}
          <div style={{ display: "flex", alignItems: "flex-start", gap: 8, color: T.inkSoft, fontSize: 11.5, lineHeight: 1.5, marginTop: 14, paddingTop: 12, borderTop: `1px solid ${T.line}` }}>
            <Info size={15} aria-hidden="true" style={{ flex: "0 0 auto", marginTop: 1 }} />
            <span>{result?.disclaimer || "For informational use only. This feature summarizes uploaded documents and is not a diagnosis or treatment advice. Review important information with your clinician."}</span>
          </div>
        </section>
      </div>
    </section>
  );
}
