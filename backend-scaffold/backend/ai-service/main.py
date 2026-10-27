import hmac
import logging
import os
import shutil
import tempfile

from fastapi import Depends, FastAPI, Header, UploadFile, File, HTTPException
from pydantic import BaseModel
from dotenv import load_dotenv

from triage import run_triage
from rag import EMBEDDING_DIM, answer_question, embed_many
from interactions import check_interactions
from ocr import process_prescription, process_report
from documents import DocumentError, MAX_BYTES, extract_document

load_dotenv()

logger = logging.getLogger("medpath.ai-service")

app = FastAPI(title="MedPath AI — AI service")

DATABASE_URL = os.environ.get("DATABASE_URL")


def require_internal_token(x_internal_token: str | None = Header(default=None)):
    """Document endpoints are internal: only the Express API may call them."""
    expected = os.environ.get("AI_SERVICE_TOKEN")
    if not expected:
        raise HTTPException(status_code=503, detail="Document processing is not configured.")
    if not x_internal_token or not hmac.compare_digest(x_internal_token, expected):
        raise HTTPException(status_code=401, detail="Invalid service token.")


class TriageRequest(BaseModel):
    free_text: str = ""
    answers: dict = {}


class AskRequest(BaseModel):
    question: str
    history: list[dict] = []


class InteractionRequest(BaseModel):
    medications: list[str]


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/triage")
async def triage(req: TriageRequest):
    return await run_triage(req.free_text, req.answers)


@app.post("/ask")
async def ask(req: AskRequest):
    if not DATABASE_URL:
        raise HTTPException(status_code=500, detail="Knowledge base not configured.")
    return await answer_question(req.question, req.history, DATABASE_URL)


@app.post("/interactions")
def interactions(req: InteractionRequest):
    return check_interactions(req.medications)


class EmbedRequest(BaseModel):
    texts: list[str]


@app.post("/documents/embed", dependencies=[Depends(require_internal_token)])
def documents_embed(req: EmbedRequest):
    if not req.texts or len(req.texts) > 256 or any(len(t) > 4000 for t in req.texts):
        raise HTTPException(status_code=422, detail="Provide 1-256 texts of at most 4000 characters.")
    try:
        return {"dimension": EMBEDDING_DIM, "embeddings": embed_many(req.texts)}
    except RuntimeError as exc:
        logger.warning("Embedding unavailable: %s", exc)
        raise HTTPException(status_code=503, detail="Embeddings are not available on this AI service.")


@app.post("/documents/extract", dependencies=[Depends(require_internal_token)])
async def documents_extract(file: UploadFile = File(...)):
    data = await file.read(MAX_BYTES + 1)
    try:
        return extract_document(data)
    except DocumentError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message)
    except Exception:
        logger.exception("Unexpected document extraction failure")
        raise HTTPException(status_code=500, detail="Document extraction failed unexpectedly.")


@app.post("/ocr/prescription", dependencies=[Depends(require_internal_token)])
async def ocr_prescription(file: UploadFile = File(...)):
    with tempfile.NamedTemporaryFile(delete=False, suffix=os.path.splitext(file.filename)[1]) as tmp:
        shutil.copyfileobj(file.file, tmp)
        tmp_path = tmp.name
    try:
        return process_prescription(tmp_path)
    finally:
        os.unlink(tmp_path)


@app.post("/ocr/report", dependencies=[Depends(require_internal_token)])
async def ocr_report(file: UploadFile = File(...)):
    with tempfile.NamedTemporaryFile(delete=False, suffix=os.path.splitext(file.filename)[1]) as tmp:
        shutil.copyfileobj(file.file, tmp)
        tmp_path = tmp.name
    try:
        return process_report(tmp_path)
    finally:
        os.unlink(tmp_path)
