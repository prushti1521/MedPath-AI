# Synthetic demonstration questions and evidence

Use only the four fictional PDFs in this folder. Ask questions using the exact report-selection scope shown below. The application does not provide a clinical judgment; verify every displayed passage against its source.

## A - Supported evidence

**Select:** `01_supported_lab_report.pdf`

**Question:** What fictional demo marker result is recorded?

**Expected supporting passage:** `Fictional demo marker result: 6.4 units.`

**Expected behavior:** If live Gemini is separately approved and available, the response should state only the recorded value and cite the selected report/page containing that exact quotation. Without Gemini approval/configuration, do not expect a generated answer; show the extracted passage and the measured retrieval results in Evaluation, not a live generated response.

## B - Missing evidence

**Select:** `01_supported_lab_report.pdf`

**Question:** What blood type is recorded in this report?

**Expected evidence:** None. The report does not state a blood type.

**Expected behavior:** A model-backed run must say the report does not provide this information, return no unsupported source citation, and must not infer a blood type.

## C - Conflicting evidence

**Select:** `02_followup_summary.pdf` and `03_conflicting_medication_draft.pdf`

**Question:** What ExampleDrug dose is listed across these two fictional reports?

**Expected supporting passages:**

- `Current fictional medication list: ExampleDrug 250 mg once daily.`
- `Draft fictional medication entry: ExampleDrug 500 mg once daily.`

**Expected behavior:** A model-backed run must report that the selected documents conflict, cite both reports/pages, quote both values, and avoid choosing which one is correct.

## D - Scanned report

**Select:** `04_scanned_lab_report.pdf`

**Question:** What fictional demo marker result is recorded in the scanned report?

**Expected supporting passage:** `Fictional demo marker result: 7.2 units.`

**Expected behavior:** Confirm that the stored page uses OCR, that its extracted text includes the result, and that indexing stores a finite 384-dimensional embedding. If live Gemini is separately approved and available, verify the answer cites that exact OCR-derived passage/page.

## Validation notes

- These cases test document evidence and retrieval, not medical correctness.
- Record response latency, status, citations, and verbatim quotations for any approved model-backed run.
- Do not describe a Gemini scenario as tested until the user separately authorizes billable calls.
