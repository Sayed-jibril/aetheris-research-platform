from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from ..database import get_db
from ..schemas import AssistantQueryRequest, PaperSearchRequest
from ..services.ollama_client import check_ollama_status, generate_text
from ..services.scholarly import federated_search

router = APIRouter(prefix="/assistant", tags=["assistant"])


@router.get("/status")
async def get_ai_status():
    return await check_ollama_status()


@router.post("/query")
async def unified_assistant_query(payload: AssistantQueryRequest, db: AsyncSession = Depends(get_db)):
    prompt_l = payload.prompt.lower()
    mode = payload.mode
    if mode == "auto":
        if any(k in prompt_l for k in ("review", "synthesize", "literature", "gaps", "compare")):
            mode = "literature_review"
        elif any(k in prompt_l for k in ("csv", "dataset", "correlation", "regression", "statistical", "plot")):
            mode = "analyze_data"
        elif any(k in prompt_l for k in ("theory", "hypothesis", "hypotheses", "propose explanation")):
            mode = "generate_theories"
        else:
            mode = "find_papers"

    papers = await federated_search(
        PaperSearchRequest(
            query=payload.prompt,
            sources=payload.sources,
            sort_by=payload.sort_by,
            year_from=payload.year_from,
            year_to=payload.year_to,
            open_access_only=payload.open_access_only,
            global_south_only=payload.global_south_only,
            min_citations=payload.min_citations,
            limit=payload.limit,
        )
    )
    sources_ctx = "\n".join(
        f"[{i}] {p.title} ({p.year or 'n.d.'}) - {(p.abstract or p.tldr)[:280]}"
        for i, p in enumerate(papers[:8], start=1)
    )
    llm_reply = await generate_text(
        f"Research Question: {payload.prompt}\n\n"
        f"Retrieved Scholarly Sources:\n{sources_ctx}\n\n"
        "Write a clear, direct, evidence-grounded scientific synthesis answering the question. "
        "Cite sources inline using bracketed numbers like [1], [2]. Do not mention UI tabs or routing.",
        timeout=35.0,
    )
    if not llm_reply:
        items = []
        for i, p in enumerate(papers[:5], start=1):
            body = (p.tldr or p.abstract or "").strip()
            if body:
                snippet = body[:180].rsplit(" ", 1)[0] + ("..." if len(body) > 180 else "")
                items.append(f"- **[{i}] {p.title}** ({p.year or 'n.d.'}) — {snippet}")
            else:
                items.append(f"- **[{i}] {p.title}** ({p.year or 'n.d.'}) — *{p.venue or 'Verified scholarly record'}*")
        llm_reply = (
            f"Here is an evidence-grounded summary from {len(papers)} verified scholarly publications:\n\n"
            + "\n".join(items)
        )

    return {
        "detected_mode": mode,
        "answer": llm_reply,
        "papers": [p.model_dump() for p in papers],
    }
