"""Page-aware text extraction for uploaded medical documents.

Text-based PDFs use the embedded text layer (exact, no OCR error). Pages with
no usable text layer (scans) are rendered and sent through Tesseract via
ocr.py. Images are OCR'd directly. File type is detected from the bytes, never
from the client-declared MIME type.
"""

import io

from PIL import Image

import ocr

MAX_BYTES = 10 * 1024 * 1024
MAX_PAGES = 30
MIN_TEXT_LAYER_CHARS = 25  # below this a PDF page is treated as scanned
RENDER_SCALE = 3.0  # about 216 dpi, a good OCR accuracy/speed trade-off


class DocumentError(Exception):
    def __init__(self, message: str, status: int = 422):
        super().__init__(message)
        self.message = message
        self.status = status


def detect_kind(data: bytes) -> str:
    if data[:5] == b"%PDF-":
        return "pdf"
    if data[:3] == b"\xff\xd8\xff":
        return "jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    raise DocumentError("Unsupported file type. Upload a PDF, JPEG, PNG, or WebP file.", 415)


def _ocr(image: Image.Image) -> tuple[str, float | None]:
    try:
        return ocr.ocr_image(image)
    except ocr.pytesseract.TesseractNotFoundError as exc:
        raise DocumentError("The OCR engine (Tesseract) is not installed on the AI service.", 503) from exc


def _extract_pdf(data: bytes) -> tuple[list[dict], list[str]]:
    import pypdf
    import pypdfium2

    warnings: list[str] = []
    try:
        reader = pypdf.PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise DocumentError("This PDF is password-protected. Remove the password and upload it again.")
        page_total = len(reader.pages)
    except DocumentError:
        raise
    except Exception as exc:
        raise DocumentError("This PDF could not be read. It may be corrupted.") from exc

    if page_total == 0:
        raise DocumentError("This PDF has no pages.")
    if page_total > MAX_PAGES:
        warnings.append(f"Only the first {MAX_PAGES} of {page_total} pages were processed.")

    pdfium_doc = None
    pages: list[dict] = []
    try:
        for index in range(min(page_total, MAX_PAGES)):
            try:
                layer_text = (reader.pages[index].extract_text() or "").strip()
            except Exception:
                layer_text = ""
            if len(layer_text) >= MIN_TEXT_LAYER_CHARS:
                pages.append({"page_number": index + 1, "text": layer_text, "method": "text-layer", "confidence": None})
                continue
            try:
                if pdfium_doc is None:
                    pdfium_doc = pypdfium2.PdfDocument(data)
                image = pdfium_doc[index].render(scale=RENDER_SCALE).to_pil().convert("RGB")
            except Exception as exc:
                raise DocumentError(f"Page {index + 1} could not be rendered for OCR.") from exc
            text, confidence = _ocr(image)
            pages.append({"page_number": index + 1, "text": text, "method": "ocr", "confidence": confidence})
    finally:
        if pdfium_doc is not None:
            pdfium_doc.close()
    return pages, warnings


def _extract_image(data: bytes) -> list[dict]:
    try:
        image = Image.open(io.BytesIO(data))
        image.load()
    except Exception as exc:
        raise DocumentError("This image could not be read. It may be corrupted.") from exc
    text, confidence = _ocr(image.convert("RGB"))
    return [{"page_number": 1, "text": text, "method": "ocr", "confidence": confidence}]


def extract_document(data: bytes) -> dict:
    if not data:
        raise DocumentError("The uploaded file is empty.")
    if len(data) > MAX_BYTES:
        raise DocumentError("The file must be 10 MB or smaller.", 413)

    kind = detect_kind(data)
    warnings: list[str] = []
    if kind == "pdf":
        pages, warnings = _extract_pdf(data)
    else:
        pages = _extract_image(data)

    if not any(page["text"].strip() for page in pages):
        raise DocumentError("No readable text was found in this document.")
    for page in pages:
        if not page["text"].strip():
            warnings.append(f"Page {page['page_number']} contained no readable text.")
    return {"kind": kind, "page_count": len(pages), "pages": pages, "warnings": warnings}
