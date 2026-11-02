# MedPath AI — local Demo Day environment

Runs the Demo Day edition against a disposable Docker database. It never uses the production database, never reads repository `.env` files for the database, and keeps Gemini/Groq/Anthropic keys blank unless `MEDPATH_DEMO_ALLOW_GEMINI=1` is set deliberately.

Credentials live in `%USERPROFILE%\.medpath-demo\` (outside the repository): `demo.env`, `db-password.txt`, the synthetic account password files, and a Python venv (`venv\`) with the AI-service dependencies.

## Commands (repository root, one terminal each)

```powershell
.\demo-local\demo.ps1 verify     # container + database identity guards
.\demo-local\demo.ps1 migrate    # idempotent; safe to repeat
.\demo-local\demo.ps1 ai         # FastAPI  http://127.0.0.1:8100  (Tesseract + MiniLM embeddings)
.\demo-local\demo.ps1 api        # Express  http://127.0.0.1:4100
.\demo-local\demo.ps1 frontend   # Vite     http://127.0.0.1:5174
.\demo-local\demo.ps1 test-db    # real pgvector integration test
.\demo-local\demo.ps1 validate   # live pipeline check, no Gemini (set MEDPATH_DEMO_KEEP=1 to keep the uploaded data)
```

`validate` registers/logs in two synthetic accounts, uploads the 30 fictional benchmark PDFs in waves of two, waits for OCR/chunking/embeddings, and checks 384-d vectors, pgvector ordering, lexical vs hybrid Recall@5, ownership and fail-closed behaviour of `/documents/ask`.

## Setup notes

- Tesseract (Windows): `winget install UB-Mannheim.TesseractOCR`; the launcher adds `C:\Program Files\Tesseract-OCR` to PATH for its own processes.
- AI venv: Python 3.13 cannot install the pinned `psycopg[binary]==3.2.1`, so the venv uses a newer psycopg and `httpx==0.27.2` (needed by the pinned `anthropic==0.34.2`). Production images should keep using the pinned Docker Python version.
- The first embedding request downloads `all-MiniLM-L6-v2` (about 90 MB).
- Express has a global limit of 300 requests per 15 minutes per IP; restart the API to reset it during repeated validation runs.
