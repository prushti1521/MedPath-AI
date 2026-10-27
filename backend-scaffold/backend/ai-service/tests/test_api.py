from fastapi.testclient import TestClient

import main
from samples import text_pdf

client = TestClient(main.app)
PDF = text_pdf(["Fictional lab report text with enough characters to be a layer."])


def post(headers=None, data=PDF, name="r.pdf"):
    return client.post("/documents/extract", files={"file": (name, data, "application/pdf")}, headers=headers or {})


def test_requires_configured_token(monkeypatch):
    monkeypatch.delenv("AI_SERVICE_TOKEN", raising=False)
    assert post({"X-Internal-Token": "anything"}).status_code == 503


def test_rejects_missing_or_wrong_token(monkeypatch):
    monkeypatch.setenv("AI_SERVICE_TOKEN", "secret-token")
    assert post().status_code == 401
    assert post({"X-Internal-Token": "wrong"}).status_code == 401


def test_extracts_with_valid_token(monkeypatch):
    monkeypatch.setenv("AI_SERVICE_TOKEN", "secret-token")
    res = post({"X-Internal-Token": "secret-token"})
    assert res.status_code == 200
    assert res.json()["pages"][0]["page_number"] == 1


def test_document_errors_map_to_status_codes(monkeypatch):
    monkeypatch.setenv("AI_SERVICE_TOKEN", "secret-token")
    res = post({"X-Internal-Token": "secret-token"}, data=b"not a document")
    assert res.status_code == 415
    assert "Unsupported" in res.json()["detail"]


def test_legacy_ocr_endpoints_are_also_protected(monkeypatch):
    monkeypatch.setenv("AI_SERVICE_TOKEN", "secret-token")
    res = client.post("/ocr/report", files={"file": ("a.png", b"x", "image/png")})
    assert res.status_code == 401


def embed(texts, headers=None):
    return client.post("/documents/embed", json={"texts": texts}, headers=headers or {})


def test_embed_requires_token(monkeypatch):
    monkeypatch.setenv("AI_SERVICE_TOKEN", "secret-token")
    assert embed(["a"]).status_code == 401


def test_embed_returns_vectors(monkeypatch):
    monkeypatch.setenv("AI_SERVICE_TOKEN", "secret-token")
    monkeypatch.setattr(main, "embed_many", lambda texts: [[0.0] * main.EMBEDDING_DIM for _ in texts])
    res = embed(["a", "b"], {"X-Internal-Token": "secret-token"})
    assert res.status_code == 200
    assert res.json()["dimension"] == 384
    assert len(res.json()["embeddings"]) == 2


def test_embed_limits_and_unavailable(monkeypatch):
    monkeypatch.setenv("AI_SERVICE_TOKEN", "secret-token")
    h = {"X-Internal-Token": "secret-token"}
    assert embed([], h).status_code == 422
    assert embed(["x" * 4001], h).status_code == 422

    def boom(texts):
        raise RuntimeError("no model")

    monkeypatch.setattr(main, "embed_many", boom)
    assert embed(["a"], h).status_code == 503