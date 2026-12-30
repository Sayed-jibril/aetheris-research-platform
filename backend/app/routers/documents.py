import json
from uuid import uuid4
import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import settings
from ..database import get_db
from ..models import Document, DocumentChunk
from ..schemas import DocumentAskRequest, DocumentCompareRequest
from ..services.ollama_client import embed_text
from ..services.pdf_service import answer_document_question, extract_comparison_row, parse_pdf_pages

router = APIRouter(prefix="/documents", tags=["documents"])


@router.post("/upload")
async def upload_pdf(
    project_id: str = Form(...),
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
):
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF files are supported.")

    doc_id = str(uuid4())
    dest = settings.upload_dir / f"{doc_id}_{file.filename}"
    content = await file.read()
    dest.write_bytes(content)

    try:
        page_count, chunks = parse_pdf_pages(dest)
    except Exception as exc:
        dest.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"Failed to parse PDF: {exc}")

    doc = Document(
        id=doc_id,
        project_id=project_id,
        filename=file.filename,
        title=file.filename.rsplit(".", 1)[0].replace("_", " ").replace("-", " "),
        file_path=str(dest),
        page_count=page_count,
        parse_status="parsed",
    )
    db.add(doc)
    await db.flush()

    # Embed first 20 chunks with local Ollama nomic-embed-text (fast, zero-cost)
    for idx, ch in enumerate(chunks):
        emb = await embed_text(ch["content"]) if idx < 20 else []
        db.add(
            DocumentChunk(
                document_id=doc.id,
                page_number=ch["page_number"],
                chunk_index=ch["chunk_index"],
                content=ch["content"],
                embedding_json=json.dumps(emb),
            )
        )

    await db.commit()
    return {
        "id": doc.id,
        "project_id": doc.project_id,
        "filename": doc.filename,
        "title": doc.title,
        "page_count": doc.page_count,
        "chunk_count": len(chunks),
    }


class ImportPdfUrlRequest(BaseModel):
    project_id: str
    title: str
    pdf_url: str


@router.post("/import-url")
async def import_pdf_from_url(payload: ImportPdfUrlRequest, db: AsyncSession = Depends(get_db)):
    try:
        async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
            resp = await client.get(payload.pdf_url, headers={"User-Agent": "AetherisResearchOS/1.0"})
            if resp.status_code != 200 or b"%PDF" not in resp.content[:1024]:
                raise HTTPException(status_code=400, detail="Remote URL did not return a valid PDF document.")
            content = resp.content
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not download PDF: {exc}")

    doc_id = str(uuid4())
    safe_name = "".join(c if c.isalnum() or c in "._-" else "_" for c in payload.title[:60]).strip("_") or "imported_paper"
    filename = f"{safe_name}.pdf"
    dest = settings.upload_dir / f"{doc_id}_{filename}"
    dest.write_bytes(content)

    try:
        page_count, chunks = parse_pdf_pages(dest)
    except Exception as exc:
        dest.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=f"Failed to parse downloaded PDF: {exc}")

    doc = Document(
        id=doc_id,
        project_id=payload.project_id,
        filename=filename,
        title=payload.title[:140],
        file_path=str(dest),
        page_count=page_count,
        parse_status="parsed",
    )
    db.add(doc)
    await db.flush()
    for idx, ch in enumerate(chunks):
        emb = await embed_text(ch["content"]) if idx < 20 else []
        db.add(
            DocumentChunk(
                document_id=doc.id,
                page_number=ch["page_number"],
                chunk_index=ch["chunk_index"],
                content=ch["content"],
                embedding_json=json.dumps(emb),
            )
        )
    await db.commit()
    return {
        "id": doc.id,
        "project_id": doc.project_id,
        "filename": doc.filename,
        "title": doc.title,
        "page_count": doc.page_count,
        "parse_status": doc.parse_status,
        "created_at": doc.created_at,
    }


@router.get("/{project_id}")
async def list_documents(project_id: str, db: AsyncSession = Depends(get_db)):
    stmt = select(Document).where(Document.project_id == project_id).order_by(Document.created_at.desc())
    docs = (await db.execute(stmt)).scalars().all()
    return [
        {
            "id": d.id,
            "project_id": d.project_id,
            "filename": d.filename,
            "title": d.title,
            "page_count": d.page_count,
            "parse_status": d.parse_status,
            "created_at": d.created_at,
        }
        for d in docs
    ]


@router.get("/file/{doc_id}")
async def download_pdf(doc_id: str, db: AsyncSession = Depends(get_db)):
    doc = await db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    return FileResponse(
        doc.file_path,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{doc.filename}"'},
    )


@router.get("/{doc_id}/pages")
async def get_document_pages(doc_id: str, db: AsyncSession = Depends(get_db)):
    doc = await db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    stmt = select(DocumentChunk).where(DocumentChunk.document_id == doc_id).order_by(DocumentChunk.page_number, DocumentChunk.chunk_index)
    chunk_rows = (await db.execute(stmt)).scalars().all()
    pages_map: dict[int, list[str]] = {}
    for c in chunk_rows:
        pages_map.setdefault(c.page_number, []).append(c.content)
    return [
        {"page_number": p, "text": "\n\n".join(parts)}
        for p, parts in sorted(pages_map.items())
    ]


@router.post("/sample/{project_id}")
async def create_sample_pdf(project_id: str, db: AsyncSession = Depends(get_db)):
    """Create a real 2-page sample academic PDF for immediate PDF Q&A and comparison testing."""
    existing = (await db.execute(select(Document).where(Document.project_id == project_id, Document.filename == "sample_research_paper.pdf"))).scalars().first()
    if existing:
        return {
            "id": existing.id,
            "project_id": existing.project_id,
            "filename": existing.filename,
            "title": existing.title,
            "page_count": existing.page_count,
            "parse_status": existing.parse_status,
            "created_at": existing.created_at,
        }

    # Build a valid minimal 2-page PDF with real text streams
    page1_text = "Title: Hybrid Forecasting and Evidence Synthesis in Resource-Constrained Settings. Objective: Evaluate lightweight models across 12 regional sites. Dataset: 1,400 observations (2021-2025)."
    page2_text = "Methodology: Cross-validation with statistical significance testing. Key Findings: Lightweight hybrid models reduced error by 18.4% (p < 0.01). Limitations: Sensor calibration drift in rural stations."

    def _pdf_stream(txt: str) -> bytes:
        safe = txt.replace("(", "[").replace(")", "]")
        return f"BT /F1 11 Tf 40 740 Td ({safe[:95]}) Tj 0 -20 Td ({safe[95:190]}) Tj ET".encode("latin-1", "replace")

    s1, s2 = _pdf_stream(page1_text), _pdf_stream(page2_text)
    objs = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
        b"2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >> endobj\n",
        b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >> endobj\n",
        b"4 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >> endobj\n",
        f"5 0 obj << /Length {len(s1)} >> stream\n".encode() + s1 + b"\nendstream endobj\n",
        f"6 0 obj << /Length {len(s2)} >> stream\n".encode() + s2 + b"\nendstream endobj\n",
        b"7 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
    ]
    pdf_bytes = bytearray(b"%PDF-1.4\n")
    offsets = []
    for o in objs:
        offsets.append(len(pdf_bytes))
        pdf_bytes.extend(o)
    xref_pos = len(pdf_bytes)
    pdf_bytes.extend(f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode())
    for off in offsets:
        pdf_bytes.extend(f"{off:010d} 00000 n \n".encode())
    pdf_bytes.extend(f"trailer << /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode())

    doc_id = str(uuid4())
    dest = settings.upload_dir / f"{doc_id}_sample_research_paper.pdf"
    dest.write_bytes(bytes(pdf_bytes))
    page_count, chunks = parse_pdf_pages(dest)
    doc = Document(
        id=doc_id,
        project_id=project_id,
        filename="sample_research_paper.pdf",
        title="Sample Research Paper (Hybrid Forecasting)",
        file_path=str(dest),
        page_count=page_count,
        parse_status="parsed",
    )
    db.add(doc)
    await db.flush()
    for ch in chunks:
        db.add(DocumentChunk(document_id=doc.id, page_number=ch["page_number"], chunk_index=ch["chunk_index"], content=ch["content"], embedding_json="[]"))
    await db.commit()
    return {"id": doc.id, "project_id": doc.project_id, "filename": doc.filename, "title": doc.title, "page_count": doc.page_count, "parse_status": doc.parse_status, "created_at": doc.created_at}


@router.post("/{doc_id}/ask")
async def ask_document(doc_id: str, payload: DocumentAskRequest, db: AsyncSession = Depends(get_db)):
    doc = await db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    stmt = select(DocumentChunk).where(DocumentChunk.document_id == doc_id).order_by(DocumentChunk.chunk_index)
    chunk_rows = (await db.execute(stmt)).scalars().all()
    chunks = [
        {
            "page_number": c.page_number,
            "chunk_index": c.chunk_index,
            "content": c.content,
            "embedding": json.loads(c.embedding_json or "[]"),
        }
        for c in chunk_rows
    ]
    return await answer_document_question(payload.question, doc.title or doc.filename, chunks)


@router.post("/compare")
async def compare_documents(payload: DocumentCompareRequest, db: AsyncSession = Depends(get_db)):
    rows = []
    for doc_id in payload.document_ids[:8]:
        doc = await db.get(Document, doc_id)
        if not doc:
            continue
        stmt = select(DocumentChunk).where(DocumentChunk.document_id == doc_id).order_by(DocumentChunk.chunk_index)
        chunk_rows = (await db.execute(stmt)).scalars().all()
        chunks = [{"page_number": c.page_number, "content": c.content} for c in chunk_rows]
        extracted = await extract_comparison_row(doc.title or doc.filename, chunks, payload.columns)
        rows.append({"document_id": doc.id, "title": doc.title or doc.filename, "columns": extracted})
    return {"columns": payload.columns, "rows": rows}


@router.delete("/{doc_id}")
async def delete_document(doc_id: str, db: AsyncSession = Depends(get_db)):
    doc = await db.get(Document, doc_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    await db.delete(doc)
    await db.commit()
    return {"deleted": True, "id": doc_id}
