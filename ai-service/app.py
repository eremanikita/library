"""Читальня — сервис эмбеддингов.

Микросервис на FastAPI + sentence-transformers, модель intfloat/multilingual-e5-small
(118 млн параметров, dim 384, работает на CPU). Вызывается только с бэкенда Next.js.

Эндпоинты:
  GET  /health            — статус и метаданные модели
  POST /embed             — {"texts": [...], "kind": "query"|"passage"}
                          → {"vectors": [[...]], "model": ..., "dim": 384}

Особенности:
- e5-модели требуют префиксы "query: " / "passage: " — добавляются здесь;
- ограничение: не более 32 текстов и 20 000 символов на текст в запросе;
- модель загружается один раз при старте, батчинг внутри — на CPU;
- при отсутствии сети/модели сервис честно отвечает 503 на /embed,
  основное приложение продолжает работать без ИИ-функций.
"""

from __future__ import annotations

import logging
import os

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

MODEL_ID = os.environ.get("EMBEDDINGS_MODEL", "intfloat/multilingual-e5-small")
MAX_TEXTS = 32
MAX_CHARS = 20_000

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("chitalnya-ai")

app = FastAPI(title="Читальня — сервис эмбеддингов", version="1.0.0")

_state: dict = {"model": None, "dim": None}


def get_model():
    """Ленивая загрузка модели (при старте через startup-событие)."""
    if _state["model"] is None:
        from sentence_transformers import SentenceTransformer

        log.info("Загружаю модель %s (CPU)…", MODEL_ID)
        model = SentenceTransformer(MODEL_ID, device="cpu")
        model.max_seq_length = 512
        _state["model"] = model
        _state["dim"] = int(model.get_sentence_embedding_dimension())
        log.info("Модель загружена, dim=%d", _state["dim"])
    return _state["model"]


class EmbedRequest(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=MAX_TEXTS)
    kind: str = Field(default="passage", pattern="^(query|passage)$")


class EmbedResponse(BaseModel):
    vectors: list[list[float]]
    model: str
    dim: int
    kind: str


@app.on_event("startup")
def _startup() -> None:
    try:
        get_model()
    except Exception as exc:  # позволяем сервису стартовать без модели
        log.warning("Модель не загружена при старте: %s", exc)


@app.get("/health")
def health() -> dict:
    return {
        "status": "ok" if _state["model"] is not None else "model_not_loaded",
        "model": MODEL_ID,
        "dim": _state["dim"],
    }


@app.post("/embed", response_model=EmbedResponse)
def embed(req: EmbedRequest) -> EmbedResponse:
    try:
        model = get_model()
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"модель недоступна: {exc}") from exc

    prefix = "query: " if req.kind == "query" else "passage: "
    texts = [t[:MAX_CHARS] for t in req.texts]
    inputs = [prefix + t for t in texts]
    vectors = model.encode(
        inputs,
        batch_size=16,
        show_progress_bar=False,
        normalize_embeddings=True,
        convert_to_numpy=True,
    )
    return EmbedResponse(
        vectors=[v.tolist() for v in vectors],
        model=MODEL_ID,
        dim=_state["dim"],
        kind=req.kind,
    )


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.environ.get("PORT", 8001)))
