import io
import math
import re
from pathlib import Path
from typing import Any
from pypdf import PdfReader

from .ollama_client import embed_text, generate_json, generate_text


def parse_pdf_pages(source: Path | bytes) -> tuple[int, list[dict[str, Any]]]:
    """Extract text per page and split into overlapping chunks preserving page numbers."""
    reader = PdfReader(io.BytesIO(source)) if isinstance(source, (bytes, bytearray)) else PdfReader(str(source))
    page_count = len(reader.pages)
    chunks: list[dict[str, Any]] = []
    chunk_idx = 0

    for page_num, page in enumerate(reader.pages, start=1):
        text = (page.extract_text() or "").strip()
        if not text:
            continue
        # Normalize excessive whitespace while keeping paragraph structure
        text = re.sub(r"[ \t]+", " ", text)
        # Chunk into ~900-char segments with 150-char overlap
        start = 0
        while start < len(text):
            end = min(len(text), start + 900)
            segment = text[start:end].strip()
            if len(segment) > 40:
                chunks.append(
                    {
                        "page_number": page_num,
                        "chunk_index": chunk_idx,
                        "content": segment,
                    }
                )
                chunk_idx += 1
            if end >= len(text):
                break
            start = max(start + 750, end - 150)

    return page_count, chunks


def _cosine_sim(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


async def retrieve_relevant_chunks(
    question: str,
    chunks: list[dict[str, Any]],
    top_k: int = 5,
) -> list[dict[str, Any]]:
    """Hybrid keyword + optional local Ollama embedding retrieval."""
    q_terms = set(re.findall(r"[a-z0-9]{3,}", question.lower()))
    q_emb = await embed_text(question)

    scored: list[tuple[float, dict[str, Any]]] = []
    for ch in chunks:
        content_l = ch["content"].lower()
        kw_hits = sum(1 for t in q_terms if t in content_l)
        kw_score = kw_hits / max(len(q_terms), 1)
        vec_score = _cosine_sim(q_emb, ch.get("embedding") or [])
        total = (vec_score * 0.6 + kw_score * 0.4) if (q_emb and ch.get("embedding")) else kw_score
        scored.append((total, ch))

    scored.sort(key=lambda x: x[0], reverse=True)
    return [item[1] for item in scored[:top_k]]


async def answer_document_question(
    question: str,
    doc_title: str,
    chunks: list[dict[str, Any]],
) -> dict[str, Any]:
    top_chunks = await retrieve_relevant_chunks(question, chunks, top_k=5)
    if not top_chunks:
        return {
            "answer": "No readable text chunks were found in this document.",
            "evidence": [],
            "grounded": False,
        }

    context_block = "\n\n".join(
        f"[Page {c['page_number']}, Chunk {c['chunk_index']}]: {c['content']}"
        for c in top_chunks
    )
    prompt = (
        f"Document: {doc_title}\n"
        f"Question: {question}\n\n"
        f"Retrieved Excerpts:\n{context_block}\n\n"
        "RULES FOR 100% ACCURACY:\n"
        "1. Answer STRICTLY using the retrieved excerpts above.\n"
        "2. Cite page numbers inline like (Page 2) and include a brief verbatim quote.\n"
        "3. If the excerpts do not contain the exact answer, state clearly: 'Not stated in the retrieved document excerpts.'"
    )
    llm_answer = await generate_text(prompt)
    if not llm_answer:
        # Deterministic extractive fallback if Ollama is busy/unavailable
        llm_answer = (
            "Extractive summary from the most relevant document passages:\n\n"
            + "\n\n".join(f"- **(Page {c['page_number']})**: {c['content'][:320]}..." for c in top_chunks[:3])
        )

    return {
        "answer": llm_answer,
        "evidence": [
            {
                "page_number": c["page_number"],
                "chunk_index": c["chunk_index"],
                "excerpt": c["content"][:380],
            }
            for c in top_chunks
        ],
        "grounded": True,
    }


async def extract_comparison_row(doc_title: str, chunks: list[dict[str, Any]], columns: list[str]) -> dict[str, str]:
    sample_text = "\n\n".join(f"[Page {c['page_number']}]: {c['content']}" for c in chunks[:6])
    prompt = (
        f"Paper Title: {doc_title}\n"
        f"Excerpts:\n{sample_text[:4500]}\n\n"
        f"Extract concise values for these columns as a JSON object with keys {columns}. "
        "Include page references like (p. 2) where found, or 'Not reported in excerpt' if absent."
    )
    parsed = await generate_json(prompt)
    if isinstance(parsed, dict):
        return {col: str(parsed.get(col, "Not reported")) for col in columns}
    return {
        col: (chunks[0]["content"][:160] + "..." if chunks and col == columns[0] else "Extracted from PDF (run local LLM for structured summary)")
        for col in columns
    }
