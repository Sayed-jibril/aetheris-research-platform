import json
import math
import re
from typing import Any
from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..database import get_db
from ..models import ProjectPaper

router = APIRouter(prefix="/graphs", tags=["graphs"])


class GraphBuildRequest(BaseModel):
    project_id: str | None = None
    papers: list[dict[str, Any]] | None = None


def _tokenize(text: str) -> set[str]:
    stop = {"with", "from", "that", "this", "using", "based", "study", "analysis", "review", "approach", "system", "model", "models"}
    return {w for w in re.findall(r"[a-z0-9]{4,}", text.lower()) if w not in stop}


def _compute_graph(raw_papers: list[dict[str, Any]]) -> dict[str, Any]:
    if not raw_papers:
        return {"nodes": [], "edges": [], "prior_works": [], "recent_works": []}

    nodes = []
    feature_sets: list[set[str]] = []

    for p in raw_papers[:45]:
        pid = str(p.get("id") or "")
        title = str(p.get("title") or "").strip()
        if not pid or not title:
            continue
        authors = p.get("authors") or []
        topics = p.get("topics") or []
        abstract = str(p.get("abstract") or p.get("tldr") or "")
        year = p.get("year") or 2024
        citations = int(p.get("citation_count") or p.get("citations") or 0)
        first_last = "Anon"
        if authors:
            raw_a = re.sub(r",?\s*et\s+al\.?", "", str(authors[0]), flags=re.IGNORECASE).strip()
            if raw_a and raw_a.lower() not in ("unknown author", "unknown"):
                if "," in raw_a:
                    first_last = raw_a.split(",")[0].strip() or "Anon"
                else:
                    parts = raw_a.split()
                    if len(parts) >= 2 and re.fullmatch(r"[A-Z]{1,3}", parts[-1]):
                        first_last = parts[0]
                    else:
                        first_last = parts[-1]

        nodes.append({
            "id": pid,
            "title": title,
            "short_label": f"{first_last}, {year}",
            "authors": authors[:5],
            "year": int(year),
            "citations": citations,
            "venue": str(p.get("venue") or ""),
            "abstract": abstract,
            "collection": str(p.get("collection") or "Search"),
            "topics": topics[:4],
            "doi": p.get("doi"),
            "url": str(p.get("url") or ""),
            "pdf_url": p.get("pdf_url"),
            "openalex_id": p.get("openalex_id"),
            "s2_id": p.get("s2_id"),
            "is_global_south": bool(p.get("is_global_south", False)),
        })

        feats = _tokenize(title) | _tokenize(abstract[:500]) | {str(t).lower() for t in topics} | {str(a).lower() for a in authors[:3]}
        feature_sets.append(feats)

    # Compute weighted Jaccard similarity edges (keep top 3 strongest edges per node for clean readability)
    edges_by_pair: dict[tuple[str, str], dict[str, Any]] = {}
    for i in range(len(nodes)):
        scored_neighbors: list[tuple[float, int, list[str]]] = []
        for j in range(len(nodes)):
            if i == j:
                continue
            set_a, set_b = feature_sets[i], feature_sets[j]
            if not set_a or not set_b:
                continue
            overlap = set_a & set_b
            if len(overlap) < 2:
                continue
            jaccard = len(overlap) / math.sqrt(len(set_a) * len(set_b))
            if jaccard >= 0.08:
                scored_neighbors.append((jaccard, j, sorted(list(overlap))[:3]))
        scored_neighbors.sort(reverse=True)
        for weight, j, shared in scored_neighbors[:3]:
            a_id, b_id = nodes[i]["id"], nodes[j]["id"]
            key = (a_id, b_id) if a_id < b_id else (b_id, a_id)
            if key not in edges_by_pair or weight > edges_by_pair[key]["weight"]:
                edges_by_pair[key] = {
                    "source": key[0],
                    "target": key[1],
                    "weight": round(float(weight), 3),
                    "shared_terms": shared,
                }

    # Prior (foundational, high-citation older) & Recent (2024+) works
    sorted_by_cites = sorted(nodes, key=lambda n: n["citations"], reverse=True)
    prior_works = [n for n in sorted_by_cites if n["year"] <= 2022 and n["citations"] > 0][:5] or [n for n in sorted_by_cites if n["citations"] > 0][:5] or sorted_by_cites[:5]
    recent_works = sorted([n for n in nodes if n["year"] >= 2024], key=lambda n: n["citations"], reverse=True)[:5]

    return {
        "nodes": nodes,
        "edges": list(edges_by_pair.values()),
        "prior_works": prior_works,
        "recent_works": recent_works,
    }


@router.get("/citations/{project_id}")
async def get_project_citation_graph(project_id: str, db: AsyncSession = Depends(get_db)):
    stmt = select(ProjectPaper).where(ProjectPaper.project_id == project_id)
    links = (await db.execute(stmt)).scalars().all()
    raw_papers = []
    for link in links:
        await db.refresh(link, ["paper"])
        p = link.paper
        raw_papers.append({
            "id": p.id,
            "title": p.title,
            "authors": json.loads(p.authors_json or "[]"),
            "year": p.year or 2024,
            "citation_count": p.citation_count,
            "venue": p.venue,
            "abstract": p.abstract,
            "collection": link.collection_name,
            "topics": json.loads(p.topics_json or "[]"),
            "doi": p.doi,
            "url": p.url,
            "pdf_url": p.pdf_url,
            "openalex_id": p.openalex_id,
            "s2_id": p.s2_id,
            "is_global_south": p.is_global_south,
        })
    return _compute_graph(raw_papers)


@router.post("/build")
async def build_citation_graph(payload: GraphBuildRequest, db: AsyncSession = Depends(get_db)):
    if payload.papers:
        return _compute_graph(payload.papers)
    if payload.project_id:
        return await get_project_citation_graph(payload.project_id, db)
    return {"nodes": [], "edges": [], "prior_works": [], "recent_works": []}
