"""Measure exact field extraction from generated PDF fixtures with the real OCR module."""

import argparse
import json
import sys
import tempfile
from pathlib import Path

from fixtures import load_dataset, write_document

AI_SERVICE = Path(__file__).resolve().parents[1] / "ai-service"
sys.path.insert(0, str(AI_SERVICE))

from documents import DocumentError, extract_document  # noqa: E402


def normalize(text: str) -> str:
    return " ".join(text.lower().split())


def evaluate() -> dict:
    dataset = load_dataset()
    successful = 0
    evaluated = 0
    failures: list[dict] = []
    formats: dict[str, dict[str, int]] = {}
    scanned_sample = next(doc for doc in dataset["documents"] if doc["format"] == "scanned_pdf")
    evaluated_documents = [doc for doc in dataset["documents"] if doc["format"] == "text_pdf"] + [scanned_sample]
    with tempfile.TemporaryDirectory(prefix="medpath-benchmark-") as temp:
        fixtures = Path(temp)
        for document in evaluated_documents:
            write_document(document, fixtures / document["filename"])
        for document in evaluated_documents:
            stats = formats.setdefault(document["format"], {"total": 0, "evaluated": 0, "correct": 0})
            stats["total"] += 1
            try:
                extracted = extract_document((fixtures / document["filename"]).read_bytes())
            except DocumentError as exc:
                failures.append({"documentId": document["id"], "format": document["format"], "status": exc.status, "reason": exc.message})
                continue
            text = normalize("\n".join(page["text"] for page in extracted["pages"]))
            # Use the exact field sentence as the independently stored gold value.
            gold = normalize(document["goldFields"]["numeric"])
            evaluated += 1
            stats["evaluated"] += 1
            if gold in text:
                successful += 1
                stats["correct"] += 1
            else:
                failures.append({"documentId": document["id"], "format": document["format"], "status": "field_mismatch"})

    scanned_stats = formats.get("scanned_pdf", {"total": 0, "evaluated": 0, "correct": 0})
    text_stats = formats.get("text_pdf", {"total": 0, "evaluated": 0, "correct": 0})
    scanned_available = scanned_stats["evaluated"] == 1
    return {
        "status": "measured" if scanned_available else "partial" if text_stats["evaluated"] else "unavailable",
        "value": None,
        "total": len(dataset["documents"]),
        "formats": formats,
        "textLayerFieldAccuracy": {
            "status": "measured" if text_stats["evaluated"] else "unavailable",
            "value": text_stats["correct"] / text_stats["evaluated"] if text_stats["evaluated"] else None,
            "correct": text_stats["correct"],
            "total": text_stats["evaluated"],
        },
        "scannedOcrFieldAccuracy": {
            "status": "measured" if scanned_available else "unavailable",
            "value": scanned_stats["correct"] / scanned_stats["evaluated"] if scanned_available else None,
            "correct": scanned_stats["correct"],
            "total": scanned_stats["evaluated"],
            "reason": None if scanned_available else "Tesseract is required for scanned PDF fixtures.",
        },
        "failures": failures,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true", help="print machine-readable result")
    parser.add_argument(
        "--require-scanned",
        action="store_true",
        help="fail unless the real Tesseract scanned-PDF field is measured correctly",
    )
    args = parser.parse_args()
    result = evaluate()
    if args.json:
        print(json.dumps(result, sort_keys=True))
    else:
        print(json.dumps(result, indent=2))
    if args.require_scanned:
        scanned = result["scannedOcrFieldAccuracy"]
        if scanned["status"] != "measured" or scanned["correct"] != scanned["total"] or result["failures"]:
            print("Required scanned OCR validation did not pass.", file=sys.stderr)
            sys.exit(1)
