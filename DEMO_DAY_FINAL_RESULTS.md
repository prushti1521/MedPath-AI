# MedPath AI Demo Day — final local validation

**Validation date:** December 2, 2026
**Branch:** `feature/medpath-ai-document-intelligence`
**Starting revision:** `b542d820274a0890fccf3452641001a574390efb`
**Scope:** Isolated local Demo Day environment only. No Render, Vercel, production APIs, or remote databases were accessed or changed during this validation. No deployment, push, or merge occurred.

## Executive status

The local application is running at **http://127.0.0.1:5174/**, backed by the isolated Express, FastAPI, and PostgreSQL/pgvector services. The corrected full upload benchmark processed all 30 synthetic reports, indexed all 510 chunks with 384-dimensional embeddings, and completed the 60 answerable hybrid retrieval checks with no lexical fallbacks or indexing warnings.

The unchanged 30-document, 90-question retrieval benchmark reproduces 32/60 baseline BM25, 60/60 optimized BM25, 32/60 semantic-only, and 60/60 weighted hybrid Recall@5. These are synthetic retrieval measurements, not clinical or model-answer accuracy claims.

The dedicated local presentation account is prepared and contains four synthetic reports, including the OCR report. Its four chunks have real 384-dimensional embeddings. Gemini is still unconfigured; no live Gemini calls were made. The approved live smoke test is prepared but must wait until the key is securely entered outside the repository.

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
- Two disposable browser QA accounts remain empty after cleanup (**0 reports and 0 chunks**); only the four prepared reports remain in the presentation account.
- Report ownership probes returned 404 for another user attempting status, extracted text, download, delete, or document-question access; unauthenticated access returned 401. Invalid question input returned 400.
- The disposable PostgreSQL/pgvector integration test passed 2/2.
- With Gemini unconfigured, a document question returned HTTP 503 with the visible message “The AI answer service is unavailable. Please try again shortly.” Uploads still extracted and indexed documents, but automated summaries were unavailable.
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

`GEMINI_API_KEY` is currently blank in the external local configuration. No Gemini request was made, so answer correctness, citation quotation accuracy, abstention quality, end-to-end Gemini success, and model response latency are **not evaluated**.

The API defaults to `gemini-3.8-flash` and falls back once to `gemini-3.5-flash-lite` for retryable provider errors. `GEMINI_OCR_MODEL` is optional. The local `api-gemini` launcher verifies the isolated database and enables Gemini for Express only; FastAPI is explicitly given an empty key, and Vite does not receive it. Secure key-entry and the exact bounded smoke-test commands are documented in [`demo-local/README.md`](./demo-local/README.md). The smoke test reuses the four prepared reports and checks supported, missing, conflicting, and scanned evidence without deleting them.

The Gemini key must be configured outside the repository at `%USERPROFILE%\.medpath-demo\demo.env`. The current file is external and access is limited to the current Windows user, SYSTEM, and Administrators; the documented entry procedure disables inherited ACL entries. Do not paste a key into chat or a command-line argument.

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

This sequence keeps the presentation account's four reports intact and avoids duplicate uploads. A live Gemini answer should be added only after the approved key has been securely configured and the bounded smoke test passes. Never use real patient information.
