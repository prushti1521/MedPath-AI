# Five-minute technical walkthrough

Open the app at `http://127.0.0.1:5174/`. All records used here are explicitly synthetic.

1. **0:00-0:40 - Architecture.** Explain the local-only topology: Vite frontend on loopback port 5174, Express API on 4100, FastAPI OCR/embedding service on 8100, and the isolated `medpath-demo-db` PostgreSQL/pgvector container published only on 127.0.0.1:55432.
2. **0:40-1:20 - Account and ownership.** Sign in using the dedicated local account. Show the dashboard and navigation. The API scopes report operations and retrieval queries to the signed-in user.
3. **1:20-2:10 - Text extraction and indexing.** Open the prepared `01_supported_lab_report.pdf`. Show its text-layer extraction and “Ready for questions” status. Local database validation confirmed the presentation account's four reports each have an indexed chunk with a 384-dimensional embedding.
4. **2:10-3:00 - OCR.** Open the prepared `04_scanned_lab_report.pdf`. Show the OCR-derived page text and completed status. A separate disposable-account browser upload also completed through real OCR. The benchmark is synthetic and small; do not imply broad OCR accuracy from it.
5. **3:00-3:40 - Retrieval and evidence.** Show the supported passage in `DEMONSTRATION_QUESTIONS.md` and the measured lexical, semantic, and hybrid benchmark results in Evaluation. Explain that these are retrieval benchmarks, not model-answer or citation validation. Do not present model-generated answers, citations, or response latency as validated unless Gemini is separately approved and tested.
6. **3:40-4:20 - Conflicting and missing evidence.** Select the follow-up and conflicting draft together, then show the exact conflicting passages from the guide. Mention that live Gemini answer/citation validation is pending approval. Use the missing-evidence prompt only as a prepared scenario unless that call has been approved.
7. **4:20-5:00 - Evaluation and showcase.** Open Evaluation and Demo Day. Keep all four prepared presentation reports in the dedicated account; delete only reports created in a separate disposable test account. Explain that the database volume is disposable/local and that production has not been accessed during this validation.

Never use a real patient record. Do not claim the demo environment is deployed production functionality.
