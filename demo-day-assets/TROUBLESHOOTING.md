# Demo Day troubleshooting and fallback

## Before the presentation

From the repository root in PowerShell:

```powershell
.\demo-local\demo.ps1 verify
.\demo-local\demo.ps1 start-all
```

Open `http://127.0.0.1:5174/`. The startup command must report successful API/database, FastAPI, embedding-token, CORS, and frontend checks. Do not open production dashboards or use production credentials.

## If a page is still loading

- Wait for the visible report status to change from processing.
- Return to the Reports list and reopen the report.
- Check the local API and AI health pages: `http://127.0.0.1:4100/db-health` and `http://127.0.0.1:8100/health`.
- Run `.\demo-local\demo.ps1 start-all`; it reuses verified local services and refuses unrelated listeners.

## If scanned extraction fails

- Use the prepared text-layer report as the fallback; its PDF does not require OCR.
- Confirm Tesseract is installed at `C:\Program Files\Tesseract-OCR\tesseract.exe`.
- Run `.\demo-local\demo.ps1 validate` for the synthetic live pipeline check.
- Do not silently describe a failed scan as successfully processed.

## If Gemini is unavailable

Gemini is intentionally not called by default. Show extraction, indexing, the Evaluation page, and the prepared evidence passages. Do not fabricate an answer or imply the model-backed scenarios were validated. A generated answer requires separate user approval and a securely configured local key.

## If a demo document was uploaded twice

Open Reports and delete only the clearly synthetic test upload. Do not delete the database container's volume. `.\demo-local\demo.ps1 stop-all` stops the verified services and container without removing the volume.

## Safety fallback

If any command reports an unexpected database, port, or process identity, stop and do not bypass the guard. Use the prepared screenshots/explanation or reschedule the live feature rather than connecting to another database.
