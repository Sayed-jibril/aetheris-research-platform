import json
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..database import get_db
from ..models import Paper, ProjectPaper
from ..schemas import PaperAskRequest, PaperOut, PaperSearchRequest, SavePaperRequest, ScreeningUpdateRequest
from ..services.scholarly import ask_single_paper, federated_search, fetch_paper_citations

router = APIRouter(prefix="/search", tags=["search"])


@router.post("/papers", response_model=list[PaperOut])
async def search_papers(payload: PaperSearchRequest):
    return await federated_search(payload)


@router.post("/papers/ask")
async def ask_paper_endpoint(payload: PaperAskRequest):
    return await ask_single_paper(payload)


@router.get("/citations")
async def get_citations(
    paper_id: str,
    direction: str = "citations",
    openalex_id: str | None = None,
    s2_id: str | None = None,
    doi: str | None = None,
    title: str | None = None,
    page: int = 1,
    per_page: int = 50,
):
    return await fetch_paper_citations(
        paper_id=paper_id,
        direction=direction,
        openalex_id=openalex_id,
        s2_id=s2_id,
        doi=doi,
        title=title,
        page=max(1, page),
        per_page=min(max(1, per_page), 100),
    )


@router.post("/library/save")
async def save_paper_to_library(payload: SavePaperRequest, db: AsyncSession = Depends(get_db)):
    p_in = payload.paper
    existing = await db.get(Paper, p_in.id)
    if not existing:
        existing = Paper(
            id=p_in.id,
            doi=p_in.doi,
            openalex_id=p_in.openalex_id,
            s2_id=p_in.s2_id,
            arxiv_id=p_in.arxiv_id,
            title=p_in.title,
            authors_json=json.dumps(p_in.authors),
            year=p_in.year,
            venue=p_in.venue,
            abstract=p_in.abstract,
            tldr=p_in.tldr,
            url=p_in.url,
            pdf_url=p_in.pdf_url,
            is_open_access=p_in.is_open_access,
            citation_count=p_in.citation_count,
            influential_citation_count=p_in.influential_citation_count,
            source_provider=p_in.source_provider,
            topics_json=json.dumps(p_in.topics),
            is_global_south=p_in.is_global_south,
        )
        db.add(existing)
        await db.flush()

    stmt = select(ProjectPaper).where(
        ProjectPaper.project_id == payload.project_id,
        ProjectPaper.paper_id == existing.id,
    )
    link = (await db.execute(stmt)).scalar_one_or_none()
    if not link:
        link = ProjectPaper(
            project_id=payload.project_id,
            paper_id=existing.id,
            collection_name=payload.collection_name,
            tags_json=json.dumps(payload.tags),
        )
        db.add(link)
        await db.commit()
    return {"saved": True, "paper_id": existing.id, "link_id": link.id}


@router.get("/library/{project_id}")
async def list_project_library(project_id: str, db: AsyncSession = Depends(get_db)):
    stmt = select(ProjectPaper).where(ProjectPaper.project_id == project_id).order_by(ProjectPaper.added_at.desc())
    links = (await db.execute(stmt)).scalars().all()
    results = []
    for link in links:
        await db.refresh(link, ["paper"])
        p = link.paper
        results.append({
            "link_id": link.id,
            "collection_name": link.collection_name,
            "tags": json.loads(link.tags_json or "[]"),
            "screening_status": link.screening_status,
            "screening_reason": link.screening_reason,
            "notes": link.notes,
            "added_at": link.added_at,
            "paper": {
                "id": p.id,
                "doi": p.doi,
                "openalex_id": p.openalex_id,
                "s2_id": p.s2_id,
                "arxiv_id": p.arxiv_id,
                "title": p.title,
                "authors": json.loads(p.authors_json or "[]"),
                "year": p.year,
                "venue": p.venue,
                "abstract": p.abstract,
                "tldr": p.tldr,
                "url": p.url,
                "pdf_url": p.pdf_url,
                "is_open_access": p.is_open_access,
                "citation_count": p.citation_count,
                "influential_citation_count": p.influential_citation_count,
                "source_provider": p.source_provider,
                "topics": json.loads(p.topics_json or "[]"),
                "is_global_south": p.is_global_south,
            },
        })
    return results


@router.patch("/library/screen/{link_id}")
async def update_screening_status(link_id: str, payload: ScreeningUpdateRequest, db: AsyncSession = Depends(get_db)):
    link = await db.get(ProjectPaper, link_id)
    if not link:
        raise HTTPException(status_code=404, detail="Library item not found")
    # Clicking the already-active status resets it back to unscreened
    if payload.screening_status != "unscreened" and link.screening_status == payload.screening_status:
        link.screening_status = "unscreened"
        link.screening_reason = ""
    else:
        link.screening_status = payload.screening_status
        link.screening_reason = payload.screening_reason
    await db.commit()
    return {"updated": True, "link_id": link_id, "screening_status": link.screening_status}


@router.delete("/library/{link_id}")
async def remove_from_library(link_id: str, db: AsyncSession = Depends(get_db)):
    link = await db.get(ProjectPaper, link_id)
    if not link:
        raise HTTPException(status_code=404, detail="Library item not found")
    await db.delete(link)
    await db.commit()
    return {"deleted": True, "link_id": link_id}
