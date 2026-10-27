import shutil

import pytest

import documents
import ocr
from documents import DocumentError, extract_document
from samples import blank_pdf, text_image, text_pdf

HAS_TESSERACT = shutil.which("tesseract") is not None


def test_text_pdf_uses_text_layer_with_page_numbers():
    result = extract_document(text_pdf([
        "Fictional Patient A. Hemoglobin 13.5 g/dL on lab report.",
        "Page two lists medication Examplamine 10 mg daily.",
    ]))
    assert result["kind"] == "pdf"
    assert result["page_count"] == 2
    assert [p["page_number"] for p in result["pages"]] == [1, 2]
    assert all(p["method"] == "text-layer" for p in result["pages"])
    assert "Hemoglobin 13.5" in result["pages"][0]["text"]
    assert "Examplamine" in result["pages"][1]["text"]


def test_scanned_pdf_pages_fall_back_to_ocr(monkeypatch):
    calls = []

    def fake_ocr(image):
        calls.append(image.size)
        return "Scanned page text from OCR", 88.5

    monkeypatch.setattr(ocr, "ocr_image", fake_ocr)
    result = extract_document(blank_pdf(2))
    assert len(calls) == 2
    assert [p["method"] for p in result["pages"]] == ["ocr", "ocr"]
    assert result["pages"][0]["confidence"] == 88.5


def test_text_layer_pages_are_not_ocrd(monkeypatch):
    def fail(image):
        raise AssertionError("OCR must not run for pages with a text layer")

    monkeypatch.setattr(ocr, "ocr_image", fail)
    result = extract_document(text_pdf(["This page has an embedded text layer with enough characters."]))
    assert result["pages"][0]["method"] == "text-layer"


def test_blank_scan_reports_no_readable_text(monkeypatch):
    monkeypatch.setattr(ocr, "ocr_image", lambda image: ("", None))
    with pytest.raises(DocumentError, match="No readable text"):
        extract_document(blank_pdf())


def test_rejects_unsupported_and_spoofed_files():
    with pytest.raises(DocumentError) as exc:
        extract_document(b"MZ\x90\x00 pretend this is a pdf")
    assert exc.value.status == 415


def test_rejects_empty_oversized_and_corrupt_inputs():
    with pytest.raises(DocumentError, match="empty"):
        extract_document(b"")
    with pytest.raises(DocumentError) as exc:
        extract_document(b"%PDF-" + b"0" * (documents.MAX_BYTES + 1))
    assert exc.value.status == 413
    with pytest.raises(DocumentError, match="corrupted"):
        extract_document(b"%PDF-1.4 this is not really a pdf")
    with pytest.raises(DocumentError, match="corrupted"):
        extract_document(b"\x89PNG\r\n\x1a\n" + b"garbage")


def test_missing_tesseract_gives_actionable_error(monkeypatch):
    def boom(image):
        raise ocr.pytesseract.TesseractNotFoundError()

    monkeypatch.setattr(ocr, "ocr_image", boom)
    with pytest.raises(DocumentError) as exc:
        extract_document(blank_pdf())
    assert exc.value.status == 503
    assert "Tesseract" in exc.value.message


def test_page_cap_adds_warning(monkeypatch):
    monkeypatch.setattr(documents, "MAX_PAGES", 2)
    result = extract_document(text_pdf(["Page text long enough to count as a layer."] * 3))
    assert result["page_count"] == 2
    assert any("first 2 of 3" in w for w in result["warnings"])


@pytest.mark.skipif(not HAS_TESSERACT, reason="Tesseract executable not installed")
def test_real_tesseract_reads_image():
    result = extract_document(text_image(["Hemoglobin 13.5 g/dL", "Examplamine 10 mg daily"]))
    text = result["pages"][0]["text"].lower()
    assert "hemoglobin" in text
    assert "examplamine" in text
    assert result["pages"][0]["confidence"] > 50
