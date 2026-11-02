# MedPath AI Demo Day Showcase

**University of Windsor CS Demo Day · December 4, 2026**

## 1. Project overview

**MedPath AI — Evidence-Grounded Healthcare Document Intelligence** extends the existing MedPath AI application with page-aware report extraction, ownership-scoped document retrieval, grounded question answering, and source citations. The goal is to make information in a user's reports easier to locate and discuss with a clinician—not to diagnose or recommend treatment.

The showcase has two distinct modes:

- **Benchmark replay** is the default and works without document or model services. It replays captured production lexical top-five retrieval results and compares them with the synthetic dataset's gold labels. It does not call an AI model and is not represented as a model response.
- **Live with my reports** lists only the signed-in user's completed reports through the existing authenticated API and submits questions through `POST /documents/ask`. Answers and citations in this mode are returned by the backend. A service error is shown as an error, not replaced with a replay or a success-shaped response.

All bundled scenarios and benchmark records are fictional and not for clinical use.

## 2. Technical architecture

```text
React application
  ├─ Reports and Demo Day pages
  └─ Bearer-authenticated requests
        ↓
Express API
  ├─ checks report ownership and processing state
  ├─ stores extracted page text and document chunks in PostgreSQL
  ├─ calls the protected Python OCR endpoint during report processing
  └─ retrieves user-selected chunks with lexical BM25
        ↓
Grounded answer path
  ├─ passes retrieved passages to the Gemini integration when configured
  ├─ treats document contents as untrusted input
  └─ validates model citations against actual retrieved source text
```

PostgreSQL stores the existing report records and page-aware `document_chunks`; document retrieval filters by both user and selected report IDs. OCR and indexing use the existing Python FastAPI and Express processing boundaries. The production ranker remains lexical BM25; the current benchmark does not claim semantic retrieval.

**Verified versus unavailable:** Node/API tests and text-layer PDF extraction have run. In P6, the report/chunk schema, ownership, indexing, lexical SQL retrieval, concurrent processing claim, and delete cleanup passed against a fresh disposable PostgreSQL database. The pgvector extension was unavailable and its vector query did not run. Tesseract-based scanned OCR and live Gemini evaluation are unavailable or untested in the current evaluation environment. They must not be presented as validated.

## 3. Innovation and engineering decisions

- Answers are tied to the user's selected, owned reports; citation metadata is taken from retrieved chunks and checked against exact source text by the backend.
- Missing evidence is treated distinctly from a supported answer. Conflicts preserve both source passages rather than choosing a value.
- The retrieval improvement penalizes repeated normalized lines in a passage. It addresses duplicated boilerplate without adding benchmark-specific query terms or introducing an unverified semantic model.
- The report benchmark separates deterministic lexical ranking, text-layer extraction, database integration, scanned OCR, and live model evaluation. Unrun or unavailable measurements stay labeled as such.
- Uploaded report contents are treated as untrusted. The system is for informational document reading only; it is not clinically validated.

## 4. Three-minute demo script

| Time | Demo |
|---|---|
| 0:00–0:25 | State the problem: important details may be buried in multi-page reports. Introduce MedPath AI as a document-reading aid, not a medical decision-maker. |
| 0:25–1:10 | In **Benchmark replay**, choose **Evidence found**. Show that the recorded BM25 top-five contains a labeled passage, then point to the exact document and page excerpt. Say plainly that this is a captured lexical retrieval plus gold-label replay, not a live Gemini answer. |
| 1:10–1:35 | Choose **Missing information**. Show that the captured top-five has no labeled evidence for the requested blood type and that the benchmark expects abstention. Explain that this replay does not claim to measure a live model's abstention. |
| 1:35–2:00 | Choose **Conflicting evidence**. Show the two retrieved page-2 passages, with differing synthetic values. Explain that the expected outcome is to preserve the conflict, not pick a value. |
| 2:00–2:35 | Review the benchmark: baseline versus adjusted Recall@5, unchanged numerical/conflict categories, text-PDF extraction result, and retrieval-only latency. Point out the unavailable scanned OCR and live-model results. |
| 2:35–3:00 | Follow the architecture path. Finish with the ownership, citation-verification, and informational-use limitations. If the demo backend and a disposable dataset are ready, optionally switch to **Live with my reports** and ask one question from a synthetic completed report. |

## 5. Judge interaction instructions

1. Sign in to the existing MedPath AI application and open **Demo Day** in the navigation.
2. Press **Start three-minute demo** or choose one of the three scenario buttons.
3. Use the default **Benchmark replay** mode for a deterministic presentation. Each replay labels the expected gold outcome, recorded retrieval run, and exact supporting passages; no AI request is made.
4. To demonstrate the actual authenticated document API, select **Live with my reports**, choose one or more completed reports owned by the signed-in account, enter a question, and submit. The UI displays backend status and only backend-returned verified citations. Do not select or upload real patient records for a public demonstration.
5. Continue to **Evaluation** or the measured results section, then inspect the architecture cards.

## 6. Verified evaluation results

Primary run: **2026-11-02 06:22:56 UTC**. Dataset SHA-256: `1d6ae2bd4e76e594d81e4912e51da26ed5105a9c548a72232ecb8b1d1056f44c`.

| Metric | Baseline | Adjusted / current |
|---|---:|---:|
| Synthetic documents / labeled questions | 30 / 90 | 30 / 90 |
| Answerable lexical Recall@5 | 32/60 (53.3%) | 60/60 (100%) |
| Exact numerical extraction | 30/30 (100%) | 30/30 (100%) |
| Difficult retrieval | 0/28 (0%) | 28/28 (100%) |
| Conflicting-information retrieval | 2/2 (100%) | 2/2 (100%) |
| Separate post-change sanity set | 6/6 (100%) | 6/6 (100%) |
| Text-layer numeric field extraction | — | 20/20 (100%; text PDFs only) |
| Scanned OCR field extraction | — | Unavailable; Tesseract is missing |
| Lexical retrieval median / p95 | 0.1963 / 0.4893 ms | 0.2008 / 0.4223 ms |
| Gemini answer correctness, citation support, abstention | Not evaluated | Not evaluated |
| End-to-end workflow / response latency | Not evaluated | Not evaluated |
| P6 disposable PostgreSQL integration | — | 8/8 passed; pgvector query unavailable |
| Semantic Recall@5 | Unavailable | Unavailable; pgvector/embedding path not available |

Recall@5 counts a case only if a top-five passage contains the complete labeled supporting passage from the expected document and page. The median/p95 values measure in-process lexical ranking only; they exclude API/database/network/model work and are not user-facing latency claims.

The six-question sanity set is post-change, small, and not preregistered or blinded. The main 100% score is specific to this synthetic benchmark, including its deliberately repeated boilerplate. It is not a clinical accuracy result. See [the full evaluation report](./backend-scaffold/backend/benchmark/EVALUATION.md) and [machine-readable results](./backend-scaffold/backend/benchmark/results.json).

## 7. Known limitations

- No live Gemini calls were made; no answer correctness, citation support, or model abstention rates are claimed.
- Tesseract is not installed in the tested environment. The 20/20 extraction measurement covers embedded text in text-based PDFs, not scanned-page OCR.
- pgvector and the local embedding model were unavailable. Results are lexical-only.
- The retrieval adjustment has only been checked on the current labeled set and a small post-change sanity set. A larger independently authored, blinded set is needed before generalizing the improvement.
- PostgreSQL integration passed against a fresh disposable instance during P6; the pgvector-specific query remains unavailable.
- The benchmark replay presents captured retrieval outputs and dataset labels, not captured LLM answers. Missing-information replay is a gold expected abstention, not measured live-model behavior.
- No benchmark figures represent diagnosis quality, treatment safety, or patient outcomes.

## 7.1 P7 live verification status (2026-11-02)

The CI workflow now defines separate Node API, deterministic benchmark, frontend tests/build, Python, disposable pgvector PostgreSQL, security-audit, and Docker jobs. Feature branches run CI, while the production CD workflow remains unchanged and restricted to `main`. The P7 workflow configuration has not yet been executed by GitHub Actions, so those newly configured jobs are **pending**, not passed.

- **Local tests:** Node API 69/69; benchmark unit 7/7 with its PostgreSQL test skipped; Python 18 passed/1 skipped; frontend 23/23; frontend production build passed. Backend and frontend `npm audit` both reported zero vulnerabilities.
- **OCR:** text-layer extraction measured 20/20 on the synthetic fixtures. The existing local environment lacks the Tesseract executable; the strict live synthetic OCR command is `python .\backend-scaffold\backend\benchmark\evaluate_ocr.py --require-scanned` and failed closed as intended, with scanned OCR marked unavailable. Installation instructions are in [DEPLOYMENT_READINESS.md](./DEPLOYMENT_READINESS.md).
- **Gemini/API workflow:** not run during P7; no API key or smoke token was available in the process environment. The opt-in `npm run benchmark:gemini-smoke` command uses only the authenticated local Express API, a synthetic demo account, and temporary generated PDFs. It requires an explicitly acknowledged disposable database and local OCR service; its live API calls may incur charges.
- **Semantic retrieval:** not verified in the local environment because Docker/`psql` and pgvector are unavailable. The new CI database job requires pgvector and checks the `vector(384)` schema, exact cosine similarity, hybrid path, and ownership filter using deterministic vectors. This does not verify a live embedding model and does not claim approximate-index performance.
- **Full workflow latency:** not measured in P7. The Gemini smoke command reports extraction/indexing time, request wall time, server-reported ask latency, and full synthetic workflow wall time when actually run. These figures must be recorded from a real run before being presented.
- **Security audits:** CI now runs full npm audits for the backend and frontend; local audits after the P7 updates each reported zero vulnerabilities. The backend now uses patched Express, bcrypt, Multer 2, and Zod releases; the P7 CI audit has not yet run.

See [P7 deployment readiness](./DEPLOYMENT_READINESS.md) for runtime variables (names only), service prerequisites, test commands, and the demo reliability checklist. The replay remains the offline fallback and must continue to be labeled as a captured lexical retrieval/gold-label replay, never live AI output.

## 8. Demo setup instructions

Use the existing project and existing local configuration. Do not replace `.env` files, point the app at production patient data, or deploy this branch.

From the repository root, regenerate the deterministic synthetic dataset and the compact showcase scenario fixture:

```powershell
Set-Location .\backend-scaffold\backend
node .\benchmark\generate-dataset.mjs
Set-Location .\node-api
npm run benchmark:documents
```

For the frontend:

```powershell
Set-Location .\frontend
npm run dev
```

For authenticated live document questions, the existing Express API, configured database, and required internal OCR configuration should be available using the project's existing local environment. Start the API from a separate terminal with `npm run dev` in `backend-scaffold\backend\node-api`; if scanned OCR is needed, start the existing FastAPI service from `backend-scaffold\backend\ai-service` with the project's configured internal service token and OCR dependencies. Use the existing `VITE_API_BASE` setting or a process-local setting to point the frontend at the local API. Do not put credentials in this document or commit them.

Only test live questions against a disposable local/demo database and synthetic reports. There is no automatic demo-data seeding. To generate synthetic PDFs for a disposable environment, run:

```powershell
Set-Location .\backend-scaffold\backend
python .\benchmark\fixtures.py --output-dir "$env:TEMP\medpath-demo-fixtures"
```

The `synthetic-15` conflict fixture is a scanned PDF in this dataset and requires working Tesseract OCR before it can be used in a live end-to-end question. The default benchmark replay does not require that service.

## 9. Offline fallback procedure

1. Keep the existing application session signed in and open **Demo Day**.
2. Leave **Benchmark replay** selected. It reads committed synthetic scenario and measured-result JSON; it does not fetch reports or invoke Gemini.
3. Use the evidence-found, missing-information, and conflicting-evidence scenario buttons.
4. If the application session itself has expired, authentication may require the API. Restore the local API or sign in before switching offline; do not use a production account or patient data for the showcase.

The replay is explicitly labeled. It must not be introduced as a live model demonstration or a prerecorded model response.

## 10. Troubleshooting

- **Demo Day navigation is missing:** confirm the app is running the feature branch and sign in; the showcase is a page in the existing authenticated app.
- **Replay output unavailable:** regenerate the benchmark with `npm run benchmark:documents` from `backend-scaffold\backend\node-api`. Confirm both `backend/benchmark/results.json` and `frontend/src/evaluation/results.json` contain `showcaseReplay`.
- **Live reports cannot load:** check that the user is authenticated, the local API base points to the correct Express instance, and the reports endpoint is reachable. The error appears in the live panel; use benchmark replay if the service is down.
- **Report is not selectable:** live questions require a completed report owned by the signed-in user. Wait for processing or check the report's processing error in the Reports page.
- **Live question returns a service error:** check API logs and the existing Gemini configuration. The UI does not replace a failed live response with a benchmark answer.
- **Scanned fixture fails:** verify Tesseract is installed and available to the AI service. Text-layer extraction success does not imply scanned OCR availability.
- **Different benchmark figures:** rerun the documented command, verify the dataset hash and retrieval parameters in `results.json`, and distinguish the baseline (penalty disabled) from adjusted production ranking.
- **Never use production data for troubleshooting or benchmark runs.**
