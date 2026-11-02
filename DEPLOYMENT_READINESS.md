# MedPath AI P7 deployment readiness

**Review date:** 2026-11-02
**Scope:** CI coverage, live-service prerequisites, and the existing deployment topology. No production service or deployment trigger was changed.

## Status summary

| Area | Status | Evidence / remaining work |
|---|---|---|
| CI automation | Updated; awaiting GitHub Actions execution | Node, frontend, Python, benchmark, security audit, disposable pgvector PostgreSQL, and Docker jobs are defined in `.github/workflows/ci.yml`. |
| Production deployment workflow | Preserved | `.github/workflows/cd.yml` was not changed. Its workflow-run filter remains restricted to `main`. |
| Text-layer PDF extraction | Previously measured | P6 synthetic text-PDF field extraction was 20/20. |
| Scanned-PDF OCR | Not verified in this local environment | Strict evaluator was attempted; Tesseract is not installed. It measured text-layer fields 20/20 (100%) and reported scanned OCR unavailable. CI installs Tesseract and requires a passing scanned-fixture evaluation. |
| Gemini document answers | Not run in this P7 session | No live API credential/token was present in the process environment; billable calls were not attempted. The smoke command does not fake success. |
| pgvector similarity | Not verified in this P7 session | Docker, `psql`, and a disposable benchmark database are unavailable locally. CI defines an isolated pgvector PostgreSQL test and requires the extension to be present. |
| Full UI-to-model demo | Not run | Requires the Express API, disposable PostgreSQL, protected OCR service, Tesseract, and Gemini configuration. |
| Local automated validation | Passed except explicit service skips | Node 69/69; benchmark unit 7/7 plus one database skip; Python 18 passed/1 skipped; frontend 23/23; frontend build passed. |
| Local npm security audits | Passed | Backend and frontend full audits both report zero vulnerabilities using their committed lockfiles. |

CI run completion is required before describing the newly defined OCR and pgvector tests as passed. CI fixtures contain only generated synthetic records. Do not use a production database for any command below.

The local Python skip is the existing Tesseract-dependent unit test. The additional strict OCR command returned nonzero as intended because the executable was missing; its scan accuracy is **unavailable**, not zero. The local benchmark database test skipped before opening a connection because no explicitly configured disposable database was available.

## Existing deployment topology and CI/CD

- Vercel serves the Vite frontend from `frontend`; `VITE_API_BASE` identifies the API.
- Render provisions the PostgreSQL database and the Express API via `render.yaml`.
- The existing CD workflow deploys only after the CI workflow completes successfully for `main`. That workflow and its production triggers were not modified.
- The Python FastAPI service is not declared as a Render service. The current Render blueprint does not provide `AI_SERVICE_URL` or `AI_SERVICE_TOKEN`; therefore production OCR/document indexing requires a separately approved, private service deployment and secure internal connectivity before it can be claimed as available.
- The local Compose stack includes PostgreSQL/pgvector, Redis, Express, and FastAPI. Redis is not used by the API in the reviewed paths.
- The current document ranker is lexical BM25. pgvector integration is optional and embedding generation is a separate internal-service dependency.

## Dependency security review

The initial backend audit surfaced advisories in the existing dependency tree, including `body-parser` (GHSA-27r3-jxmh-p828), `proxy-addr` (GHSA-jqcg-44mw-7w3h), `qs` (GHSA-x5fp-wj9c-mxmx and related advisories), `tar` (including GHSA-34x7-hfp2-rc4v), `zod` (GHSA-mrhx-c7xc-m3w5), and vulnerable `bcrypt` build-time dependencies. Multer 1.x also emitted an upstream security deprecation warning: CVE-2025-48997/GHSA-g5hg-p3ph-g8qg affects `<2.0.1`, and CVE-2025-47935/GHSA-44fp-w29j-9vj5 affects `<2.0.0`.

The lockfile now resolves `express` 4.22.3, `bcrypt` 6.0.0, `multer` 2.5.0, `zod` 4.6.7, `body-parser` 1.20.9, and `proxy-addr` 2.0.8. The upload route continues to use the same Multer memory-storage, `.single()`, MIME allow-list, and 10 MB limit APIs; the Node suite passed after a clean install of these versions. The small Zod 4 API compatibility adjustment uses `ZodError.issues` in registration validation. Full `npm audit` is clean for both backend and frontend lockfiles. No `--force` audit fix was used.

CI is configured to fail on any npm audit finding, including moderate-severity findings.

The public `/db-health` failure response was also changed to return a generic database-unavailable message instead of the raw driver error. It logs only the database error code, not a connection string or underlying message.

## Runtime configuration inventory

Configure values in the relevant hosting provider's secret/environment settings. This report intentionally contains names and purposes only, never values.

| Component | Variable | Purpose |
|---|---|---|
| Express API | `DATABASE_URL` | PostgreSQL connection. Use a protected production URL only in the deployed service. |
| Express API | `JWT_SECRET` | Signs and verifies authenticated user sessions. |
| Express API | `GEMINI_API_KEY` | Enables Gemini-backed document answers and report summaries. |
| Express API | `GEMINI_MODEL` | Optional primary answer model; code default is `gemini-3.8-flash`. |
| Express API | `GEMINI_OCR_MODEL` | Optional report-summary model; falls back to `GEMINI_MODEL` and the configured secondary model. |
| Express API | `CORS_ORIGIN` | Allowed frontend origins. |
| Express API | `PORT`, `NODE_ENV` | Runtime listener and environment mode. |
| Express API | `AI_SERVICE_URL`, `AI_SERVICE_TOKEN` | Private FastAPI OCR/embedding service endpoint and internal authentication token. These are absent from the current Render blueprint. |
| FastAPI service | `AI_SERVICE_TOKEN` | Must match the private Express-to-FastAPI token. |
| FastAPI service | `DATABASE_URL` | Used by the separate general-knowledge Python RAG route. |
| FastAPI service | `ANTHROPIC_API_KEY` | Enables Python Claude-backed functions; not needed by the Node Gemini document-answer path. |
| Vite frontend | `VITE_API_BASE` | Express API base URL, embedded at frontend build time. |
| Optional API providers | `GROQ_API_KEY`, `GROQ_MODEL`, `ANTHROPIC_API_KEY` | Existing optional integrations; not required for document-specific Gemini QA. |

For local smoke testing, `MEDPATH_LIVE_SMOKE_API_URL`, `MEDPATH_LIVE_SMOKE_TOKEN`, and `MEDPATH_LIVE_SMOKE_DISPOSABLE=1` are process-only inputs. The smoke test refuses non-loopback HTTP URLs, uploads only generated benchmark reports, scopes each question through the authenticated API, and deletes its own report IDs in a `finally` cleanup. Its explicit disposable flag is an operator acknowledgement, not automatic proof of the server's database target.

## OCR validation

The Python extractor uses the embedded PDF text layer when available and calls `pytesseract` for scanned pages/images. The Python package alone is not the OCR engine; the native `tesseract` executable must be installed and available on `PATH`.

Installation guidance:

- **Windows:** install the Tesseract OCR engine using the maintained Windows installer linked from the [UB Mannheim Tesseract wiki](https://github.com/UB-Mannheim/tesseract/wiki), then add its installation directory to `PATH` and restart the terminal.
- **macOS:** `brew install tesseract`.
- **Debian/Ubuntu:** `sudo apt-get update && sudo apt-get install -y tesseract-ocr`.
- **Docker AI service:** the existing AI-service Dockerfile installs `tesseract-ocr`.

Install Python dependencies from `backend-scaffold/backend/ai-service`, then run from the repository root:

```powershell
python -m pip install -r .\backend-scaffold\backend\ai-service\requirements.txt -r .\backend-scaffold\backend\ai-service\requirements-dev.txt
python .\backend-scaffold\backend\benchmark\evaluate_ocr.py --require-scanned
```

The evaluator creates fictional text-layer and scanned PDFs in a temporary directory, calls the production `extract_document` implementation, compares the full labeled numeric field after case/whitespace normalization, prints actual accuracy and failures, and exits nonzero if scanned OCR is unavailable or any measured fixture fails. The non-strict `python ...\evaluate_ocr.py` mode reports partial/unavailable outcomes without asserting success.

## Gemini and authenticated end-to-end smoke

The document-answer service uses `GEMINI_API_KEY` and uses `GEMINI_MODEL` when set; otherwise its primary is the current code default `gemini-3.8-flash`, with the configured secondary fallback. Requests use temperature zero and JSON output. Each successful request may incur provider charges. The batch `npm run benchmark:gemini` command performs 180 model requests over the complete 90-question baseline/RAG comparison; it is not the short smoke test.

The short smoke goes through the current authenticated Express endpoints. It uploads three generated reports (one text PDF and two conflict records, one of which is scanned), polls the real ownership-scoped processing status, asks supported/missing/conflicting questions through `POST /documents/ask`, validates backend citation metadata and exact excerpts, records server and request wall latency, and deletes the uploaded report records. It is not run by ordinary CI.

Before running it:

1. Start a **disposable local PostgreSQL database**, Express API, and the protected FastAPI service.
2. Ensure the API points only to that disposable database, Tesseract is available to the Python service, and Gemini configuration is present in the API process.
3. Use a dedicated synthetic/demo account and obtain its short-lived bearer token through the existing sign-in flow. Do not put a real patient's data in the database.
4. From `backend-scaffold/backend/node-api`, set the following process environment variables and run the smoke command:

```powershell
$env:MEDPATH_LIVE_SMOKE_DISPOSABLE = "1"
$env:MEDPATH_LIVE_SMOKE_API_URL = "http://127.0.0.1:4000"
$env:MEDPATH_LIVE_SMOKE_TOKEN = "<short-lived token for the synthetic demo account>"
npm run benchmark:gemini-smoke
```

The token is never printed. The command rejects non-loopback URLs, but an operator must still verify that the local API's `DATABASE_URL` is disposable. If configuration is missing, it reports **NOT RUN**; a failed assertion, timeout, provider error, or cleanup error is not reported as success. The synthetic uploads use the existing report-upload route, so the existing authorization checks are not bypassed.

Live timing includes real local service, OCR/indexing, API, database, network, and generation work as reported separately by the script. It is not interchangeable with in-process BM25 latency.

## pgvector validation

CI uses a one-job PostgreSQL service container (`pgvector/pgvector:pg16`) and the explicitly guarded database name `medpath_benchmark`. The test uses a random temporary schema and drops that schema after the test. It checks extension availability/version, `vector(384)` column metadata, cosine-distance ordering, owner/report filters, and hybrid retrieval SQL. The query uses deterministic test vectors; it validates database vector behavior, **not** a live embedding model. The current application schema does not define an approximate HNSW/IVFFlat index, so the test validates exact similarity ordering and makes no indexed-performance claim.

The database test's document indexing is passed a deterministic in-test embedding function, so it never calls an external embedding service or reads credentials. CI requires pgvector to be enabled; if the extension or dimension is missing, the job fails rather than silently switching to lexical-only.

## Local P7 test record

Executed on 2026-11-02 on Windows, Node.js 22.19.0 and Python 3.13.7:

| Command | Result |
|---|---|
| `npm test` (Node API; after clean `npm ci`) | 69 passed, 0 failed, 0 skipped |
| `npm run test:benchmark` | 7 passed, 0 failed, 1 skipped (disposable PostgreSQL not configured) |
| `python -m pytest -q` | 18 passed, 0 failed, 1 skipped (Tesseract-dependent test) |
| `npm test` (frontend) | 23 passed, 0 failed |
| `npm run build` (frontend) | Passed; existing non-fatal Lucide `use client` bundle warnings remain |
| `npm audit` (backend, after clean lockfile install) | 0 vulnerabilities |
| `npm audit` (frontend) | 0 vulnerabilities |
| `python ..\benchmark\evaluate_ocr.py --require-scanned` | Failed closed as intended: text layer 20/20; scanned OCR unavailable because Tesseract is not installed |
| pgvector integration | Not run locally; database test skipped because no explicitly configured disposable PostgreSQL service was available |
| Authenticated Gemini smoke / full end-to-end timing | Not run; no smoke token/API key was available in the process environment and live calls are billable |

The configured GitHub Actions jobs have not yet run in this P7 session. Their results must be checked before declaring CI's Python scanned-OCR or pgvector integration passed.

## Demo-day readiness checklist and fallback

- [ ] Wait for the GitHub Actions run to pass on the feature branch or its pull request; inspect skipped/failed jobs.
- [ ] Run the strict OCR evaluator in the demo service environment and retain its actual result.
- [ ] Verify `AI_SERVICE_URL`/`AI_SERVICE_TOKEN` point to an approved private service, and verify database and model credentials through provider settings without copying their values into logs or reports.
- [ ] Use a dedicated synthetic demo account and disposable database; upload the three smoke fixtures and verify cleanup.
- [ ] Verify that citations show the exact backend-returned text, correct report, and page.
- [ ] Measure the full live workflow independently; do not substitute the benchmark's in-process BM25 latency.
- [ ] Re-run dependency audits and confirm that no deployment happened as a side effect of testing this branch.
- [ ] Keep the existing authenticated **Benchmark replay** available as the fallback. Clearly say it replays captured lexical retrieval and gold labels, not a live Gemini answer.

If a live dependency is down, use the app's benchmark replay and disclose which components are unavailable. Do not present replay output as OCR, semantic retrieval, or live model output.
