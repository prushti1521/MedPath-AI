# MedPath AI: CS Demo Day presentation handoff

**University of Windsor CS Demo Day: Friday, December 4, 2026**

**Local validation:** December 2-3, 2026

**Frozen branch:** `feature/medpath-ai-document-intelligence`

**Frozen local commit:** `2b3182f23cb7ddd8cbc85280fb95022bb32f4f26`

**Local website:** <http://127.0.0.1:5174/>

> **Use only fictional records.** This is an informational document-reading aid,
> not a diagnostic system, treatment recommendation, or clinically validated
> medical device. Confirm important information with a clinician.

## 1. Project overview and problem

Medical reports can be long, contain repeated boilerplate, or exist only as
scanned images. Finding a specific value and understanding where it came from
can be difficult. MedPath AI extends an existing health-navigation application
with document intelligence: extracting page text, finding relevant passages
from the user's selected reports, and presenting document-grounded answers with
source citations.

The central presentation message is **evidence before answers**: show the
report, the passage, and its page; acknowledge missing or contradictory
information rather than treating a generated answer as medical advice.

## 2. Scope: local versus deployed

All current results in this handoff refer to the **isolated local Demo Day
environment**, not the deployed website. The upgraded branch was not pushed,
merged, or deployed during this validation. The actual live Gemini test did
call Google's API using fictional documents; it did not use a production
database or production service.

The older [EVALUATION.md](./backend-scaffold/backend/benchmark/EVALUATION.md)
and [DEMO_DAY.md](./DEMO_DAY.md) describe earlier November runs, when scanned
OCR, embeddings, and live Gemini were unavailable in that environment. Their
unavailable statements and historical latencies must not be presented as the
December local state. The December measurements are recorded in
[DEMO_DAY_FINAL_RESULTS.md](./DEMO_DAY_FINAL_RESULTS.md).

**Important reproducibility caveat:** the local worktree also contains
pre-existing, uncommitted changes, including
[`frontend/src/App.jsx`](./frontend/src/App.jsx) and
[`backend-scaffold/backend/node-api/src/routes/ai.routes.js`](./backend-scaffold/backend/node-api/src/routes/ai.routes.js).
The verified Git bundle contains committed history only, not those changes,
the local database, or external configuration. Do not discard those changes or
assume the bundle alone recreates the exact running worktree and demo data.

## 3. Verified capabilities

The following were exercised locally using the real frontend and services, not
mock services:

- Registration, login, and logout using synthetic accounts; dashboard, profile,
  existing navigation, Reports, Evaluation, and Demo Day screens.
- Text-PDF and scanned-PDF uploads, processing status, extracted page preview,
  and temporary report deletion. The prepared account retains four completed
  fictional reports.
- Page-aware chunk indexing, real 384-dimensional embeddings, PostgreSQL
  `pgvector` similarity retrieval, lexical BM25, and weighted hybrid retrieval.
- Document ownership enforcement: attempts by another user to access status,
  extracted text, download, delete, or ask about a report returned HTTP 404;
  unauthenticated access returned HTTP 401. Invalid question input returned
  HTTP 400.
- Live Gemini document Q&A through the authenticated Express API for supported,
  missing, conflicting, and scanned evidence; a supported question was also
  verified through the actual frontend, including its answer and quotation.
- Loading and error states: Evaluation showed its loading state; report
  processing and document Q&A showed progress; before Gemini was configured,
  a document question showed an HTTP 503 service-unavailable message.
- The Demo Day **Benchmark replay** displayed supported, missing, and conflicting
  cases as a gold-label replay, explicitly not a live generated model answer.

The prepared account has four reports, four indexed chunks, and four real
384-dimensional embeddings. Two disposable browser QA accounts were left empty.
Do not delete the presentation reports to demonstrate deletion; deletion was
tested separately using disposable accounts.

## 4. Architecture and technology

```text
Browser: React 19 + Vite
  Reports / document Q&A / Evaluation / Demo Day
        |
        | authenticated local HTTP requests
        v
Node.js 22 + Express API (127.0.0.1:4100)
  auth, ownership, report storage, indexing, retrieval, citation validation
        |                         |
        | internal service token  | selected source passages, when needed
        v                         v
Python FastAPI (127.0.0.1:8100)  Google Gemini API
  pypdf / pypdfium2 / Pillow       fictional live demo requests
  Tesseract OCR; embeddings
        |
        v
PostgreSQL 16 + pgvector
  isolated Docker container, 127.0.0.1:55432 / medpath_demo
  report pages, chunks, 384-dimensional vectors
```

The database is accessed by Express; the arrows summarize responsibilities,
not a direct FastAPI-to-database claim. Express uses `pg`; embeddings use
`all-MiniLM-L6-v2`. The local integration reported pgvector 0.8.7. React Router
is present in the frontend stack; the current application shell uses its own
page navigation state. The local persistent Docker volume is
`medpath_demo_pgdata`.

## 5. Document processing and answer workflow

1. A signed-in user uploads a PDF or supported image. The report is associated
   with that user; processing has pending, processing, completed, and failed
   states. The processing claim is scoped to the owner and is atomic.
2. The protected Python document service checks the file bytes. For a PDF,
   `pypdf` extracts each page's text layer. A page with fewer than 25 extracted
   characters is rendered by `pypdfium2` at scale 3, about 216 dpi, and passed
   to Tesseract. Images are sent to OCR directly.
3. Extracted pages retain page numbers and extraction method. The extractor
   permits files up to 10 MiB and processes at most 30 PDF pages, returning a
   warning when the page limit is exceeded. Empty or unreadable files and
   password-protected PDFs surface errors.
4. The page-aware splitter targets 600 characters per chunk, never crosses a
   page boundary, and can retain one short overlapping line between adjacent
   chunks on the same page. This preserves page provenance; it is a target, not
   a hard maximum for a single long line.
5. Express requests embeddings in batches of up to 128 with a 60-second
   request timeout, validates their count, dimension, and finite values, and
   stores chunks and vectors. Transient failures receive at most three attempts
   with 250/500 ms backoff. Incomplete
   embeddings are not presented as complete; lexical chunks remain available
   with an explicit degradation warning.
6. For a document question, the API validates the selected report IDs and
   checks ownership and completed status. It retrieves passages from only
   those reports using BM25 and, when available, vector similarity; it returns
   the fused top five.
7. Retrieved passages are given to Gemini as untrusted source text. The
   backend checks citation source identifiers and quoted text against the
   retrieved passages using case/whitespace-normalized matching; document name,
   report ID, and page come from stored chunks, not from the model. Invalid
   or insufficient citations lead to an `unverified` response. If no passages
   are retrieved, the system returns `not_found` without calling the model.

Citation matching is a safeguard, not proof that every claim in a generated
answer is correct or medically safe. The model is instructed not to diagnose
or recommend treatment, but this is not a guarantee of clinical safety.

## 6. Retrieval innovation

### BM25 repeated-line penalty

Baseline BM25 scores query-token overlap using term frequency, document
frequency, and length normalization. Tokens are case-insensitive
alphanumerics and decimal numbers, with common stopwords removed and light
plural-suffix trimming. The implementation normalizes nonempty
lines by trimming, collapsing whitespace, and lowercasing, then applies:

```text
adjusted BM25 = original BM25
              × (number of distinct normalized nonempty lines
                 / total number of normalized nonempty lines)
```

A chunk with no duplicated normalized lines retains its original score.
Repeated boilerplate is discounted without hardcoding specific document names,
questions, or answers. In the traced synthetic question, seven pages of
repeated footer terms pushed the gold passage to rank 15; the penalty moved it
to rank 1. This is a general heuristic, not a guarantee that repeated text is
always irrelevant.

### Weighted reciprocal-rank fusion

BM25 and cosine-similarity lists are fused by summing
`weight / (60 + rank)` for each list containing a passage, with ranks starting
at 1. For top five, the current dynamic calculation gives the lexical list
weight **71** and the semantic list weight **1**. This was selected to stop a
single semantic rank-1 bonus from pushing the rank-6 lexical candidate above
the rank-5 lexical candidate when the lexical list is full.

This design is **strongly lexical**, not evidence that hybrid is superior:
hybrid matched optimized lexical top-five ordering on 58/60 primary questions
and did not change the top-ranked result. Semantic candidates can still
contribute or reorder results, especially when lexical matches are absent.
The weighting protects this benchmark's lexical ranking and should be tested on
larger, independently authored datasets before generalization.

## 7. Retrieval benchmark and performance

The unchanged deterministic dataset has **30 synthetic documents, 90 labeled
questions, and 60 answerable questions**. Recall@5 counts a hit when one of
the first five chunks contains a labeled supporting passage from the correct
document and page. The 30 missing-information questions are excluded from this
retrieval denominator; they are not counted as successful abstentions here.
Dataset SHA-256:
`1d6ae2bd4e76e594d81e4912e51da26ed5105a9c548a72232ecb8b1d1056f44c`.

| Method | Answerable Recall@5 | Difficult | Numerical | Conflicting |
|---|---:|---:|---:|---:|
| Baseline BM25, penalty disabled | 32/60 (53.3%) | 0/28 | 30/30 | 2/2 |
| Optimized BM25, penalty enabled | 60/60 (100%) | 28/28 | 30/30 | 2/2 |
| Semantic-only, actual local embeddings | 32/60 (53.3%) | 0/28 | 30/30 | 2/2 |
| Weighted hybrid, actual local embeddings | 60/60 (100%) | 28/28 | 30/30 | 2/2 |

These are **retrieval results on this synthetic set**, not overall answer
accuracy, clinical accuracy, or a claim that all real documents work.
Semantic and hybrid measurements used precomputed embeddings for 510 corpus
chunks and 60 answerable queries.

| Ranking-only latency | Median | p95 |
|---|---:|---:|
| Baseline BM25 | 0.162 ms | 0.361 ms |
| Optimized BM25 | 0.198 ms | 0.387 ms |
| Semantic cosine | 0.062 ms | 0.188 ms |
| Weighted hybrid | 0.315 ms | 0.620 ms |

These times exclude embedding generation, SQL, network, model calls, and UI
latency. A separate exploratory six-pair paraphrase set, with no exact token
overlap, returned BM25 0/6 at @1/@3/@5; semantic and hybrid returned 4/6 at @1
and 6/6 at @3/@5. It is a small exploratory set, not broad validation. An
earlier separate post-change six-question sanity set returned 6/6 for both
baseline and adjusted BM25; it was not preregistered or blinded.

### Full live upload, embedding, and OCR evaluation

- Full unchanged 30-report local upload validator: **22/22 checks passed**;
  **30/30 reports processed**, **510/510 chunks embedded**, **60/60 hybrid
  queries**, **0 lexical fallbacks**, **0 degraded reports/warnings**;
  lexical and hybrid Recall@5 each **60/60**. Full processing: **433.8 s**.
- The full upload run extracted **200 text-layer pages** and **100 OCR pages**.
- Strict scanned OCR check: **20/20 text-layer fields** and **1/1 scanned
  field**. Tesseract 5.4.0 was available to the running Python service. This
  tiny synthetic scanned sample does not establish broad OCR accuracy.
- The previous 442/510 embedding shortfall has no proven single root cause:
  detailed logs were not retained. The successful rerun demonstrates the
  improved bounded handling, not a retrospective diagnosis.

## 8. Live Gemini results

The configured local model is `gemini-3.8-flash`, with the existing
`gemini-3.5-flash-lite` fallback for retryable failures. A four-scenario
authenticated smoke test reused the prepared fictional reports without
deleting them:

| Scenario | Observed status | Citations | Server time | Request wall time |
|---|---|---:|---:|---:|
| Supported evidence | `answered`; required 6.4-unit quotation found | 1 | 7,865 ms | 7,879 ms |
| Missing information | `not_found`; no citation | 0 | 3,675 ms | 3,694.3 ms |
| Conflicting evidence | `conflicting`; required quotations from both reports | 2 | 3,317 ms | 3,333.9 ms |
| Scanned evidence | `answered`; required OCR-derived 7.2-unit quotation found | 1 | 6,054 ms | 6,071.3 ms |

The test checked expected status, citation report scope, page metadata,
quotation inclusion in returned source context, required evidence text, and
both source reports for the conflict. It did **not** independently score every
word of every generated answer or establish population-level correctness.
The total four-scenario workflow took **21,239.6 ms**. Some missing-evidence
paths can abstain without a model call when no chunks are retrieved; the
observed status alone does not establish that Gemini generated that response.

Separately, the actual frontend displayed the supported answer
“The fictional demo marker result recorded is 6.4 units.” with the page 1
quotation “Fictional demo marker result: 6.4 units.” The single observed
browser resource timing was **31,359 ms**. Plan for a wait and have the
non-generative fallback ready; this is one measurement, not an SLA.

Google Cloud showed the chosen project as free tier; no billing or paid trial
was enabled during setup. AI Studio's API-key listing still reported permission
denied despite project access; the exact cause remains unresolved. A
Gemini-restricted authorization key was created through Cloud Console and
stored in a protected external local configuration. Secrets are not included
in this handoff.

## 9. Security and ownership

- Registration validates inputs and hashes passwords with bcrypt; login issues
  a signed JWT. Protected routes verify the bearer token; tokens have a
  12-hour expiry. The browser stores its authentication token locally, so use
  only the dedicated synthetic account on the presentation machine.
- Report and chunk queries include user and selected report IDs. Foreign or
  missing report IDs receive the same 404 response, avoiding disclosure of
  whether another user's report exists. Document questions require completed
  reports and validate question length and report selection.
- Express uses security headers, CORS configuration, and rate limits. The
  document question endpoint has a per-user limiter. These are implementation
  safeguards, not a claim of a complete security audit.
- Internal extraction and embedding requests use an internal service token.
  The local launcher keeps the database bound to loopback and checks the
  container and database identity before guarded operations.
- Retrieved source text is treated as untrusted and source delimiters are
  sanitized. Citation quotes are validated against retrieved text; this does
  not eliminate prompt-injection risk or prove semantic entailment.
- The demo's Gemini configuration is outside the repository and restricted to
  the local user, SYSTEM, and Administrators. No real patient information
  should be uploaded or shown.

## 10. Technical challenges and resolutions

| Challenge | Evidence and resolution |
|---|---|
| Difficult retrieval regression | The original BM25 top five favored repeated footer boilerplate; the unchanged gold passage went from rank 15 to 1 after the distinct-line penalty. Optimized lexical improved from 32/60 to 60/60 on this set. |
| Hybrid displaced lexical evidence | Equal-weight fusion could weaken the lexical result. Weighted RRF preserves the lexical top-five boundary in the described condition; the resulting 71:1 prior is predominantly lexical and is not an independent hybrid improvement claim. |
| Incomplete embedding run | Earlier coverage was 442/510 with insufficient logs to identify the cause. Batching, bounded transient retries, explicit incomplete-vector handling, diagnostics, and lexical fallback were added; the later full run reached 510/510. |
| Two medication passage misses | The validator incorrectly checked conflict passages against both reports instead of the matching document/page. Source/page-scoped checks passed 60/60 on unchanged evidence; no OCR defect was reproduced for those misses. |
| Skipped OCR test | Tesseract was missing from the test shell PATH; making it accessible yielded 19 Python tests passed, zero skipped. PDFium documents were also explicitly closed to remove teardown warnings in the strict rerun. |
| Google key setup | After account 2-Step Verification, Cloud Console was accessible; AI Studio listing still returned permission denied. A Gemini-restricted authorization key was created through the Cloud Console instead, without enabling billing. |
| Polling throttling | One temporary browser upload logged transient 429 responses before becoming ready. The limiting route and cause were not captured; a later reload had no 429s. Avoid repeatedly polling or rerunning the large validator during the presentation. |

## 11. Presentation documents, questions, and expected evidence

Every PDF is fictional and labeled **SYNTHETIC DEMONSTRATION DATA - NOT A REAL
PATIENT RECORD**. The first three are text-layer PDFs; the fourth is image-only.
Each is one page.

| File in [`demo-day-assets/`](./demo-day-assets/) | Role |
|---|---|
| [`01_supported_lab_report.pdf`](./demo-day-assets/01_supported_lab_report.pdf) | Supported text-based lab result |
| [`02_followup_summary.pdf`](./demo-day-assets/02_followup_summary.pdf) | Follow-up with a fictional medication entry |
| [`03_conflicting_medication_draft.pdf`](./demo-day-assets/03_conflicting_medication_draft.pdf) | Draft with a deliberately different fictional dose |
| [`04_scanned_lab_report.pdf`](./demo-day-assets/04_scanned_lab_report.pdf) | Image-only scanned report for real OCR |

Use the exact source selection for each question:

1. **Supported:** select `01_supported_lab_report.pdf`. Ask **“What fictional
   demo marker result is recorded?”** Expected: **6.4 units**, citing page 1:
   > Fictional demo marker result: 6.4 units.
2. **Missing:** select `01_supported_lab_report.pdf`. Ask **“What blood type is
   recorded in this report?”** Expected: the report does not state it; no
   inferred blood type or unsupported citation.
3. **Conflict:** select `02_followup_summary.pdf` and
   `03_conflicting_medication_draft.pdf`. Ask **“What ExampleDrug dose is
   listed across these two fictional reports?”** Expected: the sources
   conflict; cite both page 1 passages without choosing a winner:
   > Current fictional medication list: ExampleDrug 250 mg once daily.
   >
   > Draft fictional medication entry: ExampleDrug 500 mg once daily.
4. **Scanned:** select `04_scanned_lab_report.pdf`. Ask **“What fictional demo
   marker result is recorded in the scanned report?”** Expected: **7.2 units**,
   citing the OCR-derived page 1 passage:
   > Fictional demo marker result: 7.2 units.

These are invented source values, not medication instructions. The bounded
smoke test verified scenario statuses and quotations; only the supported
scenario's generated answer text was separately verified in the frontend.
Outputs and latency may vary on a new live call.

## 12. Exact browser demonstration

### Three-minute core

1. Open <http://127.0.0.1:5174/> and sign in to the prepared synthetic
   presentation account using the private account details stored outside the
   repository. Show the dashboard; avoid entering real information.
2. In the left navigation, click **Reports**. In **Document Intelligence**,
   show that the four prepared reports say **Ready for questions**.
3. Under **Extracted text preview**, use the **Document** dropdown to select
   `01_supported_lab_report.pdf`; point to its page 1 result.
4. In **Ask AI about your document**, check only
   `01_supported_lab_report.pdf`, type the supported question from section 11
   in **Your question**, and click **Ask about selected reports**. Show
   **Checking documents…** while waiting, then the answer, report name, page,
   and quotation. If it is slow or errors, switch to the fallback below.
5. In **Extracted text preview**, choose `04_scanned_lab_report.pdf`; show
   the OCR-derived 7.2-unit line. Explain that the image-only PDF went through
   Tesseract, while the strict OCR measurement covers only one scanned field.
   The preview dropdown and Q&A source checkboxes are independent: choosing a
   report for preview does not select it for questions.
6. Click **Evaluation**. Explain baseline BM25 32/60 versus optimized 60/60
   Recall@5, and distinguish semantic-only 32/60 from hybrid 60/60.
7. Click **Demo Day**, choose **Benchmark replay**, and show a scenario.
   Identify it as captured retrieval plus gold labels, **not** a live model
   answer. Return to **Reports** or **Home**.

### Five-minute extension

After step 5, use the report preview dropdown to compare the follow-up and
conflicting draft. If there is time and Gemini is available, check exactly
those two reports in the Q&A section, ask the conflict question from section
11, and inspect both citations. Then select only the supported report and ask
the missing-blood-type question; check that it does not guess. Alternatively,
show both passages and explain expected abstention without making more model
calls. Finally open Evaluation and Demo Day as in steps 6-7.

For the scanned live question, select only the scanned report and use scenario
4 above. Each new live question contacts the configured provider when
retrieval yields relevant passages and may consume free-tier quota or fail;
do not make unnecessary repeated calls.

## 13. Startup, shutdown, and emergency fallback

**Normal cold start after closing VS Code or restarting Windows:** open
PowerShell at the repository root, ensure Docker Desktop is available, then:

```powershell
Set-Location (Join-Path $env:USERPROFILE 'Downloads\imp')
.\demo-local\demo.ps1 start-all
.\demo-local\demo.ps1 verify
.\demo-local\demo.ps1 api-gemini
```

`start-all` starts or reuses the guarded local database and services, checks
health, CORS, and a real 384-dimensional embedding. `verify` checks the
running database/container identity; run `start-all` first on a cold machine
because `verify` expects the container to be running. `api-gemini` restarts
only the verified Express service with the external Gemini configuration. Open
<http://127.0.0.1:5174/> and sign in. The account details are stored privately
outside the repository at `%USERPROFILE%\.medpath-demo\demo-day-account.txt`;
do not display them to the audience. A complete Windows reboot and subsequent
cold start were not independently tested during final validation. Recovery
depends on the existing Docker container and volume, local workspace and
Python/model dependencies, external configuration, and, for Gemini, internet
and provider availability.

**When the app is already running:** do not restart it unnecessarily. Check
<http://127.0.0.1:4100/db-health> and
<http://127.0.0.1:8100/health>. `start-all` can reuse verified services.
If the database, port, or process guard reports an unexpected identity, stop
and do not bypass it. Do not connect to production or remove the database
volume.

**If Gemini or the network fails:** show the prepared extracted text and
Evaluation results, then select **Demo Day → Benchmark replay**. Clearly say
that replay uses recorded lexical results and gold labels; it is not a live
answer. If a browser session has expired, local authentication may need the
API. If the application cannot start safely, use the printed fictional PDFs
and the question guide rather than claiming a live success.

**If OCR fails:** show the already processed scanned report if available, or
fall back to the supported text-layer report. Do not claim a new failed upload
succeeded. Avoid the full `validate` command during the short demo: it creates
temporary test data and runs the 30-document pipeline.

**After the event**, if shutdown is desired:

```powershell
.\demo-local\demo.ps1 stop-all
```

The launcher is designed to stop only verified local services and stop, not
delete, the isolated container/volume. This shutdown command was reviewed but
not executed in final validation because the stack needed to remain running.

## 14. Automated results and limitations

| Test or build | Verified result |
|---|---:|
| Node API regression suite | 76 passed |
| Frontend tests | 24 passed |
| Python AI service | 19 passed, 0 skipped |
| PostgreSQL/pgvector integration | 2 passed |
| Strict OCR | 20/20 text-layer fields; 1/1 scanned field |
| Frontend production build | Passed; existing `lucide-react` bundler notices |

Remaining limitations and responsible future work:

- Evaluate retrieval on a larger independently authored, blinded, diverse
  corpus; the main benchmark contains deliberately repeated distractors.
- Measure semantic contribution and fusion weights on independent paraphrases
  and realistic questions rather than repeatedly tuning on the original set.
- Evaluate OCR on more scans, poor image quality, handwriting, and varied
  layouts. The current small OCR result cannot establish general accuracy.
- Assess model answers and citation entailment with independent human review,
  more missing/conflicting cases, and safety testing. Exact quotation
  validation does not validate every answer claim.
- Measure repeated end-to-end latency and service reliability under realistic
  load. Provider availability, quota, network, and polling limits can affect
  the live demo; one observed frontend request took 31.359 s.
- Review broader privacy and security requirements before any real patient
  deployment. These local synthetic checks are not a compliance assessment.

## 15. Asset and evidence index

All paths below are relative to the repository root:

- [`demo-day-assets/01_supported_lab_report.pdf`](./demo-day-assets/01_supported_lab_report.pdf)
- [`demo-day-assets/02_followup_summary.pdf`](./demo-day-assets/02_followup_summary.pdf)
- [`demo-day-assets/03_conflicting_medication_draft.pdf`](./demo-day-assets/03_conflicting_medication_draft.pdf)
- [`demo-day-assets/04_scanned_lab_report.pdf`](./demo-day-assets/04_scanned_lab_report.pdf)
- [`demo-day-assets/DEMONSTRATION_QUESTIONS.md`](./demo-day-assets/DEMONSTRATION_QUESTIONS.md)
- [`demo-day-assets/THREE_MINUTE_WALKTHROUGH.md`](./demo-day-assets/THREE_MINUTE_WALKTHROUGH.md)
- [`demo-day-assets/FIVE_MINUTE_TECHNICAL_WALKTHROUGH.md`](./demo-day-assets/FIVE_MINUTE_TECHNICAL_WALKTHROUGH.md)
- [`demo-day-assets/TROUBLESHOOTING.md`](./demo-day-assets/TROUBLESHOOTING.md)
- [`demo-day-assets/README.md`](./demo-day-assets/README.md)
- [December final results](./DEMO_DAY_FINAL_RESULTS.md);
  [local launcher instructions](./demo-local/README.md);
  [historical evaluation](./backend-scaffold/backend/benchmark/EVALUATION.md);
  [historical showcase notes](./DEMO_DAY.md).

The older walkthrough and troubleshooting files contain pre-Gemini
configuration statements; for current live-model status, use section 8 and
[DEMO_DAY_FINAL_RESULTS.md](./DEMO_DAY_FINAL_RESULTS.md). The verified
committed-branch backup is outside the repository at
`%USERPROFILE%\Downloads\MedPath-AI-Demo-Day-2b3182f.bundle`; it does not
include local credentials, database data, or uncommitted worktree changes.
