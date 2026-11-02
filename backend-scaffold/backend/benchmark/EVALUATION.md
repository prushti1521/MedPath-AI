# MedPath AI document benchmark

## Summary

This report records the reproducible synthetic benchmark run at `2026-11-02T06:22:56.537Z`. It contains no real patient information.

| Result | Measurement |
|---|---:|
| Synthetic documents / labeled questions | 30 / 90 |
| Text PDFs / scanned PDFs in dataset | 20 / 10 |
| Layouts | narrative 10, table 10, two-column 10 |
| Text-layer numeric-field extraction | 20/20 (100%; text PDFs only) |
| Scanned OCR field extraction | Unavailable: Tesseract is not installed |
| Original lexical Recall@5, before redundancy penalty | 32/60 (53.3%) |
| Adjusted lexical Recall@5 | 60/60 (100%; same 60 answerable questions) |
| Separate post-change sanity set | 6/6 (100%) baseline and adjusted; not preregistered |
| Semantic Recall@5 | Unavailable: pgvector is not installed |
| Gemini answer correctness / citation support / abstention | Not evaluated |
| End-to-end workflow success / model response latency | Not evaluated |
| Adjusted in-process lexical retrieval latency, median / p95 | 0.2008 ms / 0.4223 ms |
| Baseline in-process lexical retrieval latency, median / p95 | 0.1963 ms / 0.4893 ms |
| Disposable PostgreSQL integration | Passed; lexical path only |

Recall@5 by answerable question category:

| Category | Hits / cases | Recall@5 |
|---|---:|---:|
| Exact numerical extraction | 30/30 | 100% |
| Difficult retrieval | 0/28 baseline → 28/28 adjusted | 0% → 100% |
| Conflicting information | 2/2 | 100% |

The adjusted 100% is a measured result on this synthetic set, not a general clinical accuracy claim. The metric remains restricted to 60 answerable questions; the 30 missing-information questions are excluded and require a separate live abstention evaluation.

## Difficult-retrieval root cause and change

The labels and evidence matcher were verified before changing retrieval: every labeled supporting passage exists verbatim on the labeled page; the query candidate set contains all chunks from the selected synthetic report; and the benchmark hit check requires the correct document ID, page, and full supporting passage. There was no query/document vocabulary mismatch. The difficulty queries use the exact tokens `accession`, `suffix`, `printed`, `supplemental`, and `footer` found in the gold passage.

For `synthetic-01-q3`, the gold passage is on page 10, chunk index 16. The original BM25 ranker placed it at rank **15**, outside top five. Seven earlier pages repeated near-identical footer-routing boilerplate with the same query terms. Those duplicated lines increased BM25 term frequency; tied boilerplate chunks also received earlier chunk-index tie-breaks. The baseline top five were pages 3–7, not the labeled page 10.

The surgical change is a generic duplicate-line redundancy penalty in production `bm25Rank`: after the existing BM25 score, multiply by `distinct normalized non-empty lines / all non-empty lines` for a chunk. A chunk with no duplicate lines retains its prior score and ordering. The ranker does not add benchmark-specific terms, use an AI model, or claim semantic retrieval. For the trace example, the gold passage moved from rank 15 to rank 1. The original dataset and labels were not modified.

On the unchanged primary questions, adjusted Recall@5 changed from 32/60 to 60/60. Exact numerical stayed 30/30, difficult retrieval moved 0/28 to 28/28, and conflicting information stayed 2/2. A separate six-question synthetic sanity set, covering marker, date, time, location, identifier, and conflicting information lookups, returned 6/6 both before and after the change. This set was created after observing the failure and is not preregistered or a blinded holdout; it is only a small non-regression check. A broader independently authored evaluation remains necessary.

## Methodology and dataset

`dataset.json` is generated deterministically by `generate-dataset.mjs`. It contains 30 invented, page-aware documents and 90 labeled questions (three per document). It includes 20 text-layer PDFs and 10 scanned-PDF definitions, three page layouts, exact numerical fields, missing blood-type requests, footer evidence with deliberately repeated distractor terms, and two conflicting-dose cases. Each label names its expected outcome, support text and source page. The dataset SHA-256 is `1d6ae2bd4e76e594d81e4912e51da26ed5105a9c548a72232ecb8b1d1056f44c`.

The PDF fixtures are generated on demand by `fixtures.py`; no binary fixtures or private uploads are required. The unit tests verify the text-PDF and scanned-PDF fixture formats, and pass text PDFs through the production `extract_document` implementation.

## Evaluation modes and definitions

- **Text-layer field accuracy:** a gold numeric sentence must occur exactly after case/whitespace normalization in the text returned by production PDF extraction. All 20 text-PDF fixtures were evaluated. This is not scanned OCR accuracy.
- **Scanned OCR field accuracy:** the same exact-field check on a rendered scanned-PDF fixture. One representative scan was attempted; the production extractor returned HTTP-style status 503 because Tesseract is missing. This metric is unavailable, not zero.
- **Lexical Recall@5:** for each answerable label, rank passages with the production `bm25Rank` over passages made with the production `chunkPages`. A hit requires at least one of the first five passages to contain a labeled support passage from the expected document and page. Baseline disables the duplicate-line penalty; adjusted applies the normalized distinct-line ratio. This deterministic in-process run does not exercise SQL, embeddings, Gemini, or the end-to-end API.
- **Semantic Recall@5:** not run. The available PostgreSQL instance has no pgvector extension and no live embedding service/model was available.
- **Answer correctness:** intended live-run score is the labeled exact answer/outcome (including conflict status and abstention status). No model answers were generated.
- **Citation support:** intended live-run score requires each returned citation's document, page, and quoted text to match the labeled evidence. No model citations were generated.
- **Appropriate abstention:** intended live-run score is the proportion of labeled missing-information questions that receive `not_found`. No live model evaluation was run.
- **Unsupported-claim proxy in the optional Gemini runner:** an answerable response that does not contain its labeled synthetic gold answer, or a non-abstention for an unanswerable question. This is a closed-world gold-mismatch proxy, not human factuality annotation.
- **End-to-end success:** not evaluated. It requires the complete OCR, indexing, retrieval, generation, and citation workflow to execute on every labeled case.
- **Lexical retrieval latency:** in-process BM25 ranking time for the 60 answerable questions; excludes SQL, chunk generation, model calls, network time, and user-perceived page latency. The median and p95 are descriptive local measurements, not service performance claims.
- **Model response latency:** not evaluated; no live Gemini request was made.

Deterministic unit tests, real disposable-database integration tests, text-layer extraction tests, scanned OCR, and live Gemini evaluation are separate runs and are not combined into one score.

### P7 live validation commands

The production OCR extractor can be measured against the generated synthetic text and scanned PDFs with:

```powershell
python .\backend-scaffold\backend\benchmark\evaluate_ocr.py --require-scanned
```

The strict option requires the real Tesseract executable, successful extraction of the scanned fixture, and zero labeled field failures. It exits nonzero instead of treating a missing executable as a pass. Install Python requirements from `backend-scaffold/backend/ai-service`; install native Tesseract separately. Platform setup and the current P7 status are in [DEPLOYMENT_READINESS.md](../../../DEPLOYMENT_READINESS.md).

For a short, credential-dependent integration smoke through authenticated report upload/status/question/delete APIs, see `npm run benchmark:gemini-smoke` in `backend-scaffold/backend/node-api`. It requires an explicitly acknowledged disposable local database, a synthetic-account bearer token, Gemini configuration, and the OCR service. The command is not part of CI and was not run for this report. For the full 90-question Gemini baseline/RAG experiment use `npm run benchmark:gemini`; that command makes 180 provider calls and may incur charges.

CI's disposable pgvector job validates the 384-dimensional column and exact similarity SQL with deterministic test vectors. It does not evaluate the production embedding model or claim a vector index is configured. The CI workflow and deployment triggers are described in [the P7 readiness report](../../../DEPLOYMENT_READINESS.md).

## Test environment and current pipeline

- Node.js `v22.19.0`; Python `3.13.7`; PostgreSQL `18.4`.
- Frontend React Router `7.18.2`, Vite `8.3.5`, Vitest `5.0.5`; backend Express `4.22.2`, pg `8.22.0`, zod `3.25.76`.
- Python environment: FastAPI `0.118.0`, pypdf `6.21.3`, pypdfium2 `5.14.0`, Pillow `12.1.0`, pytesseract `0.3.13`, httpx `0.28.1`, pytest `9.1.1`, Anthropic SDK `0.120.0`. `sentence-transformers` is not installed. These are the tested environment versions; the service's pinned dependency list remains in `ai-service/requirements.txt`.
- OCR path: the existing Python extractor reads embedded PDF text; scanned pages are rendered with PyPDFium and passed to Tesseract. Embedded-text extraction ran; scanned extraction is blocked by the missing Tesseract executable.
- Indexing path: Express calls the protected Python extraction service, chunks extracted pages with the production splitter, then creates document chunks. The P5 deterministic retrieval measurement consumes the same chunker and BM25 code.
- Lexical path: in-memory BM25. The optional PostgreSQL path adds vector similarity and reciprocal-rank fusion only when pgvector and embeddings are available.
- Gemini grounded-answer path: the existing document Q&A route uses retrieved passages and validates source IDs and exact quotes against them. It was not invoked by this benchmark.
- The model-only-vs-RAG Gemini runner is implemented but not run: no `GEMINI_API_KEY` is configured in the benchmark environment. The runner requires an explicit command and evaluates up to 180 arms (90 baseline plus 90 RAG); missing-evidence RAG cases abstain without a generation call, so the actual request count can be lower.
- pgvector and sentence-transformers are unavailable locally. Live embeddings, semantic retrieval, and the optional pgvector SQL were not tested.

## Real database integration

The disposable PostgreSQL integration test ran successfully against a fresh PostgreSQL 18.4 database named `medpath_benchmark`. It exercised the additive report-column migrations, idempotent `document_chunks` schema, real chunk writes, lexical SQL retrieval, user/report ownership predicates, a concurrent atomic processing claim, and the report-delete foreign-key cascade. The extension-create probe confirmed pgvector unavailable, so no vector operators or semantic retrieval results are claimed. The test removes its random schema; the temporary server and database cluster used for this run were stopped and deleted.

No configured application database or patient records were used.

## Dependency security review

- `react-router-dom` and `react-router` were installed at `7.18.1`, within advisory GHSA-qwww-vcr4-c8h2's affected range `>=7.12.0 <7.18.2`. The app source does not import React Router APIs, and the advisory specifically affects unstable RSC code paths. The minimal patched 7.x release `7.18.2` is now locked.
- The full npm audit also found dev-tool findings in Vite `8.1.5` and its `nanoid` / `source-map-js` dependencies. A non-force `npm audit fix` updated the lockfile within the existing Vite 8 range to Vite `8.3.5`, `nanoid` `3.3.20`, and `source-map-js` `1.2.2`.
- Both `npm audit --omit=dev` and `npm audit` report zero vulnerabilities after these changes.

Advisories: [GHSA-qwww-vcr4-c8h2](https://github.com/advisories/GHSA-qwww-vcr4-c8h2), [GHSA-2v37-7h3g-55p8](https://github.com/advisories/GHSA-2v37-7h3g-55p8), [GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q), [GHSA-698v-4r3x-3vcv](https://github.com/advisories/GHSA-698v-4r3x-3vcv), [GHSA-r825-w8mm-5pxw](https://github.com/advisories/GHSA-r825-w8mm-5pxw), [GHSA-587h-7wmj-h5pm](https://github.com/advisories/GHSA-587h-7wmj-h5pm), [GHSA-9jrq-w75r-8gcw](https://github.com/advisories/GHSA-9jrq-w75r-8gcw), and [GHSA-rq7h-c2jc-7f22](https://github.com/advisories/GHSA-rq7h-c2jc-7f22).

## Reproduction

From the repository root in PowerShell:

```powershell
Set-Location .\backend-scaffold\backend
node .\benchmark\generate-dataset.mjs

Set-Location .\node-api
npm run benchmark:documents
npm test
npm run test:benchmark

Set-Location ..\ai-service
$env:PYTHONDONTWRITEBYTECODE = "1"
python -m pytest -q tests

Set-Location ..\..\..\frontend
npm test
npm run build
npm audit --omit=dev
npm audit
```

`npm run benchmark:documents` writes the measured result to `backend/benchmark/results.json` and `frontend/src/evaluation/results.json`. The benchmark is deterministic except for the recorded evaluation timestamp and measured local latency.

### Disposable PostgreSQL test

Run only against a fresh database named `medpath_benchmark`, never the application or production database. The test refuses any other database name and cleans up its unique schema:

```powershell
$env:BENCHMARK_DATABASE_URL = "postgresql://USER:PASSWORD@HOST:PORT/medpath_benchmark"
$env:MEDPATH_BENCHMARK_DISPOSABLE = "1"
Set-Location .\backend-scaffold\backend\node-api
npm run test:benchmark
Remove-Item Env:\BENCHMARK_DATABASE_URL
Remove-Item Env:\MEDPATH_BENCHMARK_DISPOSABLE
```

Without these explicit disposable-database settings, the DB integration test is skipped while deterministic metric tests still run.

### Optional live Gemini comparison

The command is intentionally separate because it uses the configured Gemini API and may consume quota. Set `GEMINI_API_KEY` and, if desired, `GEMINI_MODEL` in the environment or the existing Node API `.env`, then run:

```powershell
Set-Location .\backend-scaffold\backend\node-api
npm run benchmark:gemini
```

The runner uses the same model, temperature, output token limit, and questions for both arms. It records baseline correctness/abstention, RAG correctness/abstention, gold-supported citation rate, the explicitly labeled unsupported-claim proxy, and latency. It does not silently substitute mocked output for live results.

## Limitations and next evaluation work

1. Validate the duplicate-line penalty on a larger independently authored and blinded set; the present 100% result is limited to the released synthetic labels.
2. Install Tesseract in an isolated AI-service test environment and measure exact scanned-field accuracy across the 10 scanned fixtures.
3. Make the pgvector extension and 384-dimensional embedding model available in a disposable database/service, then compare lexical and semantic Recall@5 on the same labels.
4. Run the model-only and RAG Gemini arms with a recorded model version and human-review a sample for correctness and unsupported claims.
5. Add a complete end-to-end run only after OCR, embeddings, database, and Gemini all operate together; report latency and workflow success separately from in-process retrieval.
