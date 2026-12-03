# MedPath AI Demo Day — final local validation

**Validation date:** December 3, 2026
**Branch:** `feature/medpath-ai-document-intelligence`
**Starting revision:** `b542d820274a0890fccf3452641001a574390efb`
**Previously committed Demo Day baseline:** `50f88b77d2b1e7eb86cc1d08fed92cff3e1088b0`
**Scope:** Isolated local Demo Day environment only. No Render, Vercel, production APIs, or remote databases were accessed or changed during this validation. No deployment, push, or merge occurred.

## Executive status

The local application is running at **http://127.0.0.1:5174/**, backed by the isolated Express, FastAPI, and PostgreSQL/pgvector services. The corrected full upload benchmark processed all 30 synthetic reports, indexed all 510 chunks with 384-dimensional embeddings, and completed the 60 answerable hybrid retrieval checks with no lexical fallbacks or indexing warnings.

The unchanged 30-document, 90-question retrieval benchmark reproduces 32/60 baseline BM25, 60/60 optimized BM25, 32/60 semantic-only, and 60/60 weighted hybrid Recall@5. These are synthetic retrieval measurements, not clinical or model-answer accuracy claims.

The dedicated local presentation account is prepared and contains four synthetic reports, including the OCR report. Its four chunks have real 384-dimensional embeddings. The four approved live Gemini scenarios passed using the free-tier project and an API key stored only in the protected external local configuration. The actual frontend also returned the expected supported answer with its exact source quotation.

## Isolation and service status

`.\demo-local\demo.ps1 verify` and `.\demo-local\demo.ps1 start-all` passed. The launcher verified the existing disposable database and volume, real FastAPI embedding authentication, Express database health/CORS, and frontend health.

| Component | Verified local target |
|---|---|
| Database container | `medpath-demo-db` |
| Database | `medpath_demo` |
| Host binding | `127.0.0.1:55432` only |
| Persistent volume | `medpath_demo_pgdata` |
| PostgreSQL image | `pgvector/pgvector:pg16` |
| Frontend | `http://127.0.0.1:5174/` |
| Express | `http://127.0.0.1:4100/` |
| FastAPI | `http://127.0.0.1:8100/` |

`stop-all` was not run during final validation because the requirement was to leave the working stack running. Its launcher code stops only verified Demo Day processes and stops, but does not delete, the isolated container/volume.

## Architecture and technology

- **Frontend:** React 19, Vite, React Router.
- **Application API:** Node.js 22, Express, JWT authentication, PostgreSQL access through `pg`.
- **Document service:** FastAPI/Python, `pypdf`, `pypdfium2`, Pillow, and Tesseract for scanned-page extraction.
- **Embeddings/vector search:** `all-MiniLM-L6-v2`, 384-dimensional vectors, PostgreSQL `pgvector` (local integration reported extension 0.8.7).
- **Retrieval:** page-aware chunks; BM25 lexical ranking; optional cosine-similarity ranking; weighted reciprocal-rank fusion for hybrid retrieval.

This report documents **local** verification only. It does not assert that the current branch state is deployed.

## Retrieval regression and results

Commit `c1b3a41aa08246bfabb0a4a7a3b9ced0c9baa732` is present. Production BM25 applies the repeated-line penalty:

> Adjusted BM25 = original BM25 × distinct normalized nonempty lines / total nonempty lines.

The benchmark dataset was unchanged: SHA-256 `1d6ae2bd4e76e594d81e4912e51da26ed5105a9c548a72232ecb8b1d1056f44c`, 30 synthetic documents, 90 labeled questions, and 60 answerable questions. No expected answers or labels were altered.

| Retrieval mode | Recall@5 | Difficult retrieval | Numerical | Conflicting |
|---|---:|---:|---:|---:|
| Baseline BM25, penalty disabled | 32/60 (53.3%) | 0/28 | 30/30 | 2/2 |
| Optimized BM25, penalty enabled | 60/60 (100%) | 28/28 | 30/30 | 2/2 |
| Semantic-only, actual local embeddings | 32/60 (53.3%) | 0/28 | 30/30 | 2/2 |
| Weighted hybrid, actual local embeddings | 60/60 (100%) | 28/28 | 30/30 | 2/2 |

The semantic and hybrid measurements used actual local 384-dimensional embeddings for 510 corpus chunks and 60 answerable queries. They measure ranking over precomputed vectors and source-defined chunks; they are separate from the OCR/upload workflow.

### Hybrid weighting and limitations

Equal-weight reciprocal-rank fusion could let a high semantic rank displace an optimized lexical top-five result. The current RRF uses a dynamic lexical prior of **71:1** with offset 60 and top-k 5. At that setting, a single semantic rank-1 bonus is too small to move a rank-6 lexical result above the last rank-5 lexical item when the lexical list is full. Semantic results can still contribute and reorder candidates; the weight is not evidence that semantics improves the primary benchmark.

On the primary benchmark, hybrid Recall@5 equals optimized lexical Recall@5; hybrid top-five ordering matched optimized lexical on 58/60 questions and did not change the top-ranked result. A separate exploratory six-pair paraphrase set had no exact token overlap and no BM25 candidates: BM25 retrieved 0/6 at @1/@3/@5, while semantic and hybrid retrieved 4/6 at @1 and 6/6 at @3/@5. This small, separate set was not used to tune the weight and is not broad validation.

The labeled gold passage for `synthetic-01-q3` moved from rank 15 before the repeated-line penalty to rank 1 afterward. The standard `npm run benchmark:documents` refresh preserved the compatible semantic and hybrid metrics in both result files.

### Ranking-only latency

Median and p95 below are local ranking measurements for 60 answerable queries. They exclude embedding generation, SQL, network time, and user-perceived page latency.

| Mode | Median | p95 |
|---|---:|---:|
| Baseline BM25 | 0.162 ms | 0.361 ms |
| Optimized BM25 | 0.198 ms | 0.387 ms |
| Semantic cosine ranking | 0.062 ms | 0.188 ms |
| Weighted hybrid ranking/fusion | 0.315 ms | 0.620 ms |

## Embedding/indexing reliability

An earlier upload run embedded only **442/510** chunks, while a separate indexing run embedded 510/510. The original per-report diagnostics were not retained, so the exact cause of that earlier shortfall is **unconfirmed**.

The implementation now batches 128 texts, retries transient embedding failures up to three attempts with 250/500 ms backoff, rejects incomplete vector responses instead of persisting an invalid/partial vector set, preserves lexical-only indexing as fallback, and records visible degraded-indexing warnings.

The unchanged full live upload validator subsequently passed **22/22 checks**:

| Measure | Latest verified result |
|---|---:|
| Reports processed | 30/30 |
| Total chunks | 510 |
| Embedded chunks | 510/510 (100%) |
| Hybrid retrieval queries | 60/60 |
| Lexical fallback count | 0 |
| Lexical Recall@5 | 60/60 |
| Hybrid Recall@5 | 60/60 |
| Degraded reports / indexing warnings | 0 / 0 |
| Full processing latency | 433.8 seconds |

The successful rerun verifies the bounded implementation; it does not prove which transient failure caused the earlier 442/510 run.

## OCR results

- Tesseract 5.4.0 is installed locally and available to the running Python service; the launcher adds `C:\Program Files\Tesseract-OCR` to its process PATH.
- Strict `evaluate_ocr.py --require-scanned` passed **20/20** text-layer fixture fields and **1/1** scanned OCR field. This is a small synthetic sample, not a general OCR accuracy estimate.
- The full 30-PDF upload run extracted 200 text-layer pages and 100 OCR pages.
- The two reported medication misses were validator false positives: a conflicting-evidence question's labeled passages were checked against both reports instead of being scoped to the matching source document and page. The validator now checks by report and page. The unchanged evidence checks passed **60/60**; no OCR/preprocessing/chunking defect was reproduced.
- The Python suite changed from 18 passed/1 skipped to **19 passed/0 skipped** when Tesseract was on PATH. The earlier skip was an environment PATH issue, not a failing OCR test.
- `pypdfium2` documents are explicitly closed in `finally`; the strict OCR rerun completed without the earlier teardown warnings.
- A real browser upload of the scanned fictional report in a disposable local account reached “Ready for questions” and displayed the OCR-derived `7.2 units` passage. That temporary report was deleted afterward.

Handwriting, poor-quality images, and broad clinical-document OCR accuracy remain unvalidated.

## Browser and application workflow

The real frontend, Express API, FastAPI service, and isolated PostgreSQL database were used; no mocks were used to establish live behavior.

- UI registration succeeded in a temporary synthetic account; login and logout were exercised. The dedicated presentation account also logged in successfully.
- Dashboard, profile, existing navigation, Reports, Evaluation, and Demo Day pages rendered. Evaluation displayed its loading state and then the measured results.
- A text PDF upload and a scanned PDF upload in disposable test accounts both completed processing. Extracted page text was visible; the scanned report showed its OCR-derived value. Both temporary test reports were deleted.
- The prepared presentation account remains separate and contains four completed reports: one supported text report, one follow-up, one intentionally conflicting draft, and one scanned report. Local database checks found **4 chunks, 4 embedded chunks, and 384 dimensions for all four**. The report texts include the synthetic-data banner.
- After Gemini was configured, the actual frontend document-Q&A flow selected `01_supported_lab_report.pdf`, asked the supported question, and displayed “The fictional demo marker result recorded is 6.4 units.” It cited page 1 and displayed the exact quotation “Fictional demo marker result: 6.4 units.” The browser resource timing for that one frontend request was **31,359 ms**; treat it as a single observed end-to-end UI measurement, not a representative latency estimate.
- Two disposable browser QA accounts remain empty after cleanup (**0 reports and 0 chunks**); only the four prepared reports remain in the presentation account.
- Report ownership probes returned 404 for another user attempting status, extracted text, download, delete, or document-question access; unauthenticated access returned 401. Invalid question input returned 400.
- The disposable PostgreSQL/pgvector integration test passed 2/2.
- Before Gemini was configured, a document question returned HTTP 503 with the visible message “The AI answer service is unavailable. Please try again shortly.” After configuration, live document Q&A passed through the real frontend and Express API.
- Demo Day’s interactive replay displayed supported, missing, and conflicting evidence from the labeled benchmark. It explicitly identifies itself as a gold-label replay with no answer-generation call; it is not a live Gemini answer or citation validation.

During one repeated-validation browser upload, status polling logged transient HTTP 429 responses before the report reached “Ready for questions.” A later reload produced no 429 responses. The limiting route was not captured, so no root cause or general rate-limit fix is claimed. Avoid high-rate repeated validation immediately before the presentation.

## Automated tests and build

| Suite | Result |
|---|---:|
| Node API | 76 passed |
| Frontend | 24 passed |
| Python AI service | 19 passed, 0 skipped |
| PostgreSQL/pgvector integration | 2 passed |
| Strict OCR fixtures | 20/20 text-layer fields, 1/1 scanned field |
| Frontend production build | Passed |

The frontend build emitted existing bundler notices for `lucide-react` `"use client"` directives; the build completed successfully.

## Gemini readiness and security

Google Cloud Console was accessible after 2-Step Verification was enabled. The existing project appeared in AI Studio as **Free tier** with “Set up billing” still offered; no billing account, paid trial, or subscription was enabled. The project already had the Gemini API enabled and the signed-in user had Owner and API Keys Admin roles. AI Studio's API-keys page continued to report “Failed to list API keys: permission denied.” The specific AI Studio failure cause remains unresolved.

Using the supported Google Cloud Credentials UI instead, a Gemini-only authorization key was created in the existing free-tier project, bound to a dedicated service account with no project roles. The key was copied locally without printing it, stored in `%USERPROFILE%\.medpath-demo\demo.env` outside the repository, and the file ACL was hardened to disable inheritance and allow Full Control only to the current user, SYSTEM, and Administrators. The clipboard was overwritten after transfer. No secret is recorded in this report or repository.

The configured model is `gemini-3.8-flash`, with `gemini-3.5-flash-lite` as the existing retryable-error fallback; `GEMINI_OCR_MODEL` remains optional. `.\demo-local\demo.ps1 api-gemini` verified the isolated database and restarted only Express with Gemini enabled. FastAPI was explicitly given an empty Gemini key, and Vite did not receive it.

The bounded live smoke test reused the four prepared fictional reports and passed all checks:

| Scenario | Result | Citations | Server latency | Request wall latency |
|---|---|---:|---:|---:|
| Supported evidence | `answered`; required 6.4-unit passage cited | 1 | 7,865 ms | 7,879 ms |
| Missing information | `not_found`; no unsupported citation | 0 | 3,675 ms | 3,694 ms |
| Conflicting evidence | `conflicting`; citations covered both reports and both expected passages | 2 | 3,317 ms | 3,334 ms |
| Scanned report | `answered`; required OCR-derived 7.2-unit passage cited | 1 | 6,054 ms | 6,071 ms |

Smoke-test assertions verified citation report ownership, valid page numbers, quotations present in the returned source context, required exact evidence passages, zero citations for missing evidence, and citations from both reports for the conflict. Total smoke workflow wall time was **21,239.6 ms**. The four responses are a small synthetic demonstration, not a clinical accuracy or broad reliability claim.

## Demonstration assets and account

All PDFs are explicitly marked **SYNTHETIC DEMONSTRATION DATA - NOT A REAL PATIENT RECORD** and use fictional identities. Their page count, extracted content, and scanned/text-layer form were checked. The dedicated presentation account's credentials are stored outside the repository at `%USERPROFILE%\.medpath-demo\demo-day-account.txt`; no credentials are included here.

- [`01_supported_lab_report.pdf`](./demo-day-assets/01_supported_lab_report.pdf)
- [`02_followup_summary.pdf`](./demo-day-assets/02_followup_summary.pdf)
- [`03_conflicting_medication_draft.pdf`](./demo-day-assets/03_conflicting_medication_draft.pdf)
- [`04_scanned_lab_report.pdf`](./demo-day-assets/04_scanned_lab_report.pdf)
- [`DEMONSTRATION_QUESTIONS.md`](./demo-day-assets/DEMONSTRATION_QUESTIONS.md)
- [`THREE_MINUTE_WALKTHROUGH.md`](./demo-day-assets/THREE_MINUTE_WALKTHROUGH.md)
- [`FIVE_MINUTE_TECHNICAL_WALKTHROUGH.md`](./demo-day-assets/FIVE_MINUTE_TECHNICAL_WALKTHROUGH.md)
- [`TROUBLESHOOTING.md`](./demo-day-assets/TROUBLESHOOTING.md)

## Startup and shutdown

From the repository root in PowerShell:

```powershell
.\demo-local\demo.ps1 verify
.\demo-local\demo.ps1 start-all
```

Open **http://127.0.0.1:5174/** and use the dedicated synthetic account. `start-all` reuses verified running services, validates the real 384-dimensional FastAPI embedding, Express database health/CORS, and frontend health.

To enable approved live Gemini Q&A after `start-all`, run this additional command. It restarts only Express; the frontend, FastAPI service, and isolated database remain running:

```powershell
.\demo-local\demo.ps1 api-gemini
```

To shut down only verified Demo Day services while preserving the database volume:

```powershell
.\demo-local\demo.ps1 stop-all
```

## Recommended live sequence

1. Sign in and orient on the dashboard.
2. Open Reports; show the already-prepared supported text report and its extracted passage.
3. Select the already-prepared scanned report and show the OCR-extracted page.
4. Compare the follow-up and conflicting draft passages; do not choose which is authoritative.
5. Open Evaluation and distinguish baseline BM25, optimized BM25, semantic, and hybrid retrieval metrics.
6. Open Demo Day and identify the benchmark replay as gold-labeled evidence replay, not live model output.

This sequence keeps the presentation account's four reports intact and avoids duplicate uploads. The live supported-evidence Q&A is now verified; use it only if the local service is healthy and allow up to the observed 31-second frontend roundtrip. Never use real patient information.
