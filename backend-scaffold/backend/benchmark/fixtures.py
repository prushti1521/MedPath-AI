"""Reproducibly create synthetic text-layer and scanned PDF benchmark fixtures."""

import argparse
import json
import os
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent


def _pdf_escape(text: str) -> bytes:
    return text.encode("ascii", errors="replace").replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)")


def _text_pdf(pages: list[dict]) -> bytes:
    objects: list[bytes] = []
    page_ids = [4 + index * 2 for index in range(len(pages))]
    objects.extend(
        [
            b"<< /Type /Catalog /Pages 2 0 R >>",
            f"<< /Type /Pages /Kids [{' '.join(f'{page_id} 0 R' for page_id in page_ids)}] /Count {len(page_ids)} >>".encode(),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ]
    )
    for index, page in enumerate(pages):
        page_id = page_ids[index]
        content_id = page_id + 1
        commands = [b"BT /F1 11 Tf 50 780 Td 15 TL"]
        for line in page["text"].splitlines():
            commands.append(b"(" + _pdf_escape(line) + b") Tj T*")
        commands.append(b"ET")
        stream = b"\n".join(commands)
        objects.extend(
            [
                f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {content_id} 0 R >>".encode(),
                b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
            ]
        )
    pdf = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for index, obj in enumerate(objects, start=1):
        offsets.append(len(pdf))
        pdf.extend(f"{index} 0 obj\n".encode() + obj + b"\nendobj\n")
    xref_offset = len(pdf)
    pdf.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode())
    for offset in offsets[1:]:
        pdf.extend(f"{offset:010d} 00000 n \n".encode())
    pdf.extend(f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n".encode())
    return bytes(pdf)


def _font():
    candidates = [
        os.environ.get("MEDPATH_BENCHMARK_FONT"),
        r"C:\Windows\Fonts\arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/Library/Fonts/Arial.ttf",
    ]
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return ImageFont.truetype(candidate, 27)
    return ImageFont.load_default()


def _scanned_pdf(document: dict) -> bytes:
    font = _font()
    images = []
    for page in document["pages"]:
        image = Image.new("RGB", (1275, 1650), "white")
        draw = ImageDraw.Draw(image)
        y = 110
        for line in page["text"].splitlines():
            if document["layout"] == "table" and ":" in line:
                draw.line((70, y + 34, 1205, y + 34), fill="#a0a0a0", width=1)
            draw.text((75, y), line[:90], font=font, fill="black")
            y += 52
        images.append(image)
    from io import BytesIO

    output = BytesIO()
    images[0].save(output, format="PDF", save_all=True, append_images=images[1:], resolution=150)
    for image in images:
        image.close()
    return output.getvalue()


def write_document(document: dict, output_path: Path) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    payload = _scanned_pdf(document) if document["format"] == "scanned_pdf" else _text_pdf(document["pages"])
    output_path.write_bytes(payload)


def load_dataset(path: Path | None = None) -> dict:
    return json.loads((path or HERE / "dataset.json").read_text(encoding="utf-8"))


def generate_fixtures(output_dir: Path, dataset: dict | None = None) -> int:
    dataset = dataset or load_dataset()
    for document in dataset["documents"]:
        write_document(document, output_dir / document["filename"])
    return len(dataset["documents"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, required=True, help="directory for generated synthetic PDFs")
    args = parser.parse_args()
    count = generate_fixtures(args.output_dir)
    print(f"Generated {count} fictional PDF fixtures in {args.output_dir}")
