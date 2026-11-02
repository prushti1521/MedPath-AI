import sys
from pathlib import Path

from pypdf import PdfReader

BENCHMARK = Path(__file__).resolve().parents[2] / "benchmark"
sys.path.insert(0, str(BENCHMARK))

from fixtures import generate_fixtures, load_dataset  # noqa: E402


def test_fixture_generator_creates_both_pdf_types(tmp_path):
    dataset = load_dataset()
    assert len(dataset["documents"]) == 30

    assert generate_fixtures(tmp_path, dataset) == 30

    text_pdf = next(doc for doc in dataset["documents"] if doc["format"] == "text_pdf")
    scanned_pdf = next(doc for doc in dataset["documents"] if doc["format"] == "scanned_pdf")
    text_data = (tmp_path / text_pdf["filename"]).read_bytes()
    scanned_data = (tmp_path / scanned_pdf["filename"]).read_bytes()

    assert text_data.startswith(b"%PDF-")
    assert scanned_data.startswith(b"%PDF-")
    assert "Fictional marker value" in PdfReader(tmp_path / text_pdf["filename"]).pages[0].extract_text()
    assert PdfReader(tmp_path / scanned_pdf["filename"]).pages[0].extract_text().strip() == ""


def test_text_fixture_runs_through_real_document_extractor(tmp_path):
    import sys

    ai_service = Path(__file__).resolve().parents[1]
    sys.path.insert(0, str(ai_service))
    from documents import extract_document

    document = next(doc for doc in load_dataset()["documents"] if doc["format"] == "text_pdf")
    generate_fixtures(tmp_path, {"documents": [document]})
    result = extract_document((tmp_path / document["filename"]).read_bytes())

    assert result["page_count"] == 10
    assert result["pages"][0]["method"] == "text-layer"
    assert document["goldFields"]["numeric"] in result["pages"][0]["text"]
