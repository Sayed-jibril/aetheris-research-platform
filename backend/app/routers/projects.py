import json
from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..database import get_db
from ..models import Dataset, Document, LiteratureReview, Project, ProjectPaper
from ..schemas import ExportRequest, ProjectCreate, ProjectOut, ProjectUpdate
from ..services.export_service import papers_to_bibtex, papers_to_ris

router = APIRouter(prefix="/projects", tags=["projects"])


async def _to_project_out(db: AsyncSession, proj: Project) -> ProjectOut:
    p_count = (await db.execute(select(func.count()).select_from(ProjectPaper).where(ProjectPaper.project_id == proj.id))).scalar() or 0
    d_count = (await db.execute(select(func.count()).select_from(Document).where(Document.project_id == proj.id))).scalar() or 0
    ds_count = (await db.execute(select(func.count()).select_from(Dataset).where(Dataset.project_id == proj.id))).scalar() or 0
    r_count = (await db.execute(select(func.count()).select_from(LiteratureReview).where(LiteratureReview.project_id == proj.id))).scalar() or 0
    return ProjectOut(
        id=proj.id,
        title=proj.title,
        description=proj.description,
        discipline=proj.discipline,
        research_questions=json.loads(proj.research_questions_json or "[]"),
        notes_markdown=proj.notes_markdown,
        draft_markdown=proj.draft_markdown,
        paper_count=p_count,
        document_count=d_count,
        dataset_count=ds_count,
        review_count=r_count,
        created_at=proj.created_at,
        updated_at=proj.updated_at,
    )


@router.get("", response_model=list[ProjectOut])
async def list_projects(db: AsyncSession = Depends(get_db)):
    rows = (await db.execute(select(Project).order_by(Project.updated_at.desc()))).scalars().all()
    if not rows:
        # Seed a clean, neutral default workspace so users can start researching immediately without setup
        default_proj = Project(
            title="My Research Workspace",
            description="Default workspace for searching literature, analyzing PDFs and datasets, and drafting reports.",
            discipline="Interdisciplinary",
            research_questions_json=json.dumps([]),
            notes_markdown="",
        )
        db.add(default_proj)
        await db.commit()
        await db.refresh(default_proj)
        rows = [default_proj]
    return [await _to_project_out(db, r) for r in rows]


@router.post("", response_model=ProjectOut)
async def create_project(payload: ProjectCreate, db: AsyncSession = Depends(get_db)):
    proj = Project(
        title=payload.title,
        description=payload.description,
        discipline=payload.discipline,
        research_questions_json=json.dumps(payload.research_questions),
    )
    db.add(proj)
    await db.commit()
    await db.refresh(proj)
    return await _to_project_out(db, proj)


@router.get("/{project_id}", response_model=ProjectOut)
async def get_project(project_id: str, db: AsyncSession = Depends(get_db)):
    proj = await db.get(Project, project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    return await _to_project_out(db, proj)


@router.patch("/{project_id}", response_model=ProjectOut)
async def update_project(project_id: str, payload: ProjectUpdate, db: AsyncSession = Depends(get_db)):
    proj = await db.get(Project, project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    if payload.title is not None:
        proj.title = payload.title
    if payload.description is not None:
        proj.description = payload.description
    if payload.discipline is not None:
        proj.discipline = payload.discipline
    if payload.research_questions is not None:
        proj.research_questions_json = json.dumps(payload.research_questions)
    if payload.notes_markdown is not None:
        proj.notes_markdown = payload.notes_markdown
    if payload.draft_markdown is not None:
        proj.draft_markdown = payload.draft_markdown
    await db.commit()
    await db.refresh(proj)
    return await _to_project_out(db, proj)


@router.delete("/{project_id}")
async def delete_project(project_id: str, db: AsyncSession = Depends(get_db)):
    proj = await db.get(Project, project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    await db.delete(proj)
    await db.commit()
    return {"deleted": True, "id": project_id}


@router.post("/export")
async def export_project_references(payload: ExportRequest, db: AsyncSession = Depends(get_db)):
    proj = await db.get(Project, payload.project_id)
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found")
    stmt = select(ProjectPaper).where(ProjectPaper.project_id == payload.project_id)
    links = (await db.execute(stmt)).scalars().all()
    papers_data = []
    for link in links:
        await db.refresh(link, ["paper"])
        p = link.paper
        if payload.paper_ids and p.id not in payload.paper_ids:
            continue
        papers_data.append({
            "id": p.id,
            "title": p.title,
            "authors": json.loads(p.authors_json or "[]"),
            "year": p.year,
            "venue": p.venue,
            "doi": p.doi,
            "url": p.url,
            "abstract": p.abstract,
        })

    if payload.format == "ris":
        content = papers_to_ris(papers_data)
        return Response(content=content, media_type="application/x-research-info-systems", headers={"Content-Disposition": 'attachment; filename="references.ris"'})
    if payload.format == "markdown":
        md = f"# {proj.title}\n\n{proj.description}\n\n## Draft Manuscript\n\n{proj.draft_markdown}\n\n## Notes\n\n{proj.notes_markdown}\n"
        return Response(content=md, media_type="text/markdown", headers={"Content-Disposition": 'attachment; filename="project_export.md"'})
    content = papers_to_bibtex(papers_data)
    return Response(content=content, media_type="application/x-bibtex", headers={"Content-Disposition": 'attachment; filename="references.bib"'})
