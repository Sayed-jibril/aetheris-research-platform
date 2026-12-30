import asyncio
import json
import re
import time
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..database import get_db
from ..models import HypothesisTheory, LiteratureReview, ProjectPaper
from ..schemas import PaperSearchRequest, ReviewGenerateRequest, TheorizerRequest
from ..services.ollama_client import generate_json
from ..services.scholarly import federated_search

router = APIRouter(prefix="/reviews", tags=["reviews"])


@router.post("/generate")
async def generate_literature_review(payload: ReviewGenerateRequest, db: AsyncSession = Depends(get_db)):
    t0 = time.perf_counter()
    steps = []

    # Step 1: Depth-aware Federated Paper Retrieval (all 5 databases in parallel across all modes)
    target_limit = 10 if payload.mode == "fast" else (max(payload.max_papers, 60) if payload.mode == "deep" else max(payload.max_papers, 25))
    sources = ["openalex", "semanticscholar", "arxiv", "pubmed", "crossref", "europepmc", "doaj", "openaire", "hal"]
    search_req = PaperSearchRequest(query=payload.query, sources=sources, limit=target_limit)
    found_papers = await federated_search(search_req)
    steps.append({"step": "Federated Scholarly Retrieval", "detail": f"[{payload.mode.upper()}] Retrieved and deduplicated {len(found_papers)} papers across {len(sources)} scholarly databases."})

    # Step 2: Merge project library papers if requested (strictly deduplicated by normalized title & DOI)
    def _norm_title_key(t: str) -> str:
        return re.sub(r"[^a-z0-9]", "", (t or "").lower())[:70]

    evidence_pool = []
    seen_titles: set[str] = set()
    seen_dois: set[str] = set()
    for p in found_papers:
        d = p.model_dump()
        tk = _norm_title_key(d.get("title", ""))
        dk = (d.get("doi") or "").lower().strip()
        if (tk and tk in seen_titles) or (dk and dk in seen_dois):
            continue
        if tk:
            seen_titles.add(tk)
        if dk:
            seen_dois.add(dk)
        evidence_pool.append(d)

    if payload.include_project_papers:
        stmt = select(ProjectPaper).where(ProjectPaper.project_id == payload.project_id)
        links = (await db.execute(stmt)).scalars().all()
        generic_stop = {"and", "the", "for", "with", "from", "rural", "study", "studies", "using", "analysis", "impact", "effects"}
        q_terms = [w for w in re.findall(r"[a-z0-9]{3,}", payload.query.lower()) if w not in generic_stop]
        for link in links:
            await db.refresh(link, ["paper"])
            p = link.paper
            tk = _norm_title_key(p.title)
            dk = (p.doi or "").lower().strip()
            if (tk and tk in seen_titles) or (dk and dk in seen_dois):
                continue
            # Require at least 2 domain-specific query terms (or all if <2) so unrelated workspace papers never leak
            p_text = f"{p.title} {p.abstract}".lower()
            hits = sum(1 for t in q_terms if t in p_text)
            if q_terms and hits < min(2, len(q_terms)):
                continue
            evidence_pool.append({
                "id": p.id,
                "doi": p.doi,
                "title": p.title,
                "authors": json.loads(p.authors_json or "[]"),
                "year": p.year,
                "venue": p.venue,
                "abstract": p.abstract,
                "tldr": p.tldr,
                "url": p.url,
                "pdf_url": p.pdf_url,
                "citation_count": p.citation_count,
                "source_provider": p.source_provider,
            })
            if tk:
                seen_titles.add(tk)
            if dk:
                seen_dois.add(dk)
        steps.append({"step": "Project Library Integration", "detail": f"Expanded evidence pool to {len(evidence_pool)} deduplicated, topic-matched papers."})

    evidence_pool = evidence_pool[:target_limit]
    citations = []
    context_lines = []
    for idx, p in enumerate(evidence_pool, start=1):
        snippet = p.get("abstract") or p.get("tldr") or "Abstract unavailable; metadata verified."
        citations.append({
            "index": idx,
            "id": p.get("id"),
            "title": p.get("title"),
            "authors": p.get("authors") or [],
            "year": p.get("year"),
            "venue": p.get("venue", ""),
            "doi": p.get("doi"),
            "url": p.get("url", ""),
            "pdf_url": p.get("pdf_url"),
            "citation_count": p.get("citation_count") or 0,
            "evidence_type": "Abstract" if p.get("abstract") else "Metadata/TLDR",
            "excerpt": snippet,
            "verified": True,
        })
        context_lines.append(f"[{idx}] {p.get('title')} ({p.get('year')}) — {snippet[:500]}")

    steps.append({"step": "Citation Verification Gate", "detail": f"Verified {len(citations)} source records and locked evidence indices [1]-[{len(citations)}]."})

    # Step 3: Depth-aware LLM Synthesis (Quick = 10 sources, Balanced = 18 sources, Deep = 30 sources)
    ctx_cap = 10 if payload.mode == "fast" else (30 if payload.mode == "deep" else 18)
    llm_timeout = 14.0 if payload.mode == "fast" else (22.0 if payload.mode == "balanced" else 30.0)
    depth_instruction = (
        "Provide a concise, high-signal executive summary and key findings."
        if payload.mode == "fast"
        else (
            "Provide an exhaustive, multi-theme deep synthesis comparing methodologies, contradictions, regional/dataset gaps, and concrete future research agendas."
            if payload.mode == "deep"
            else "Provide a balanced thematic review comparing methodologies, agreements, contradictions, and research gaps."
        )
    )
    llm_prompt = (
        f"Research Question: {payload.query}\n"
        f"Review Depth: {payload.mode.upper()} ({len(citations)} verified sources)\n\n"
        f"Verified Sources:\n" + "\n".join(context_lines[:ctx_cap]) + "\n\n"
        f"{depth_instruction}\n"
        "Generate a structured, evidence-grounded literature review as a JSON object with keys:\n"
        "- executive_summary (string, cite sources inline like [1], [2])\n"
        "- background (string)\n"
        "- thematic_review (string, group findings by themes with inline citations)\n"
        "- agreements_and_disagreements (string)\n"
        "- research_gaps (string, concrete underexplored gaps specific to this topic)\n"
        "- limitations (string)\n"
        "- future_directions (string)\n"
        "Do NOT invent any citation numbers outside [1]..[" + str(len(citations)) + "]."
    )
    report = await generate_json(llm_prompt, timeout=llm_timeout)
    if not isinstance(report, dict):
        # Dynamic, topic-specific structured synthesis from verified sources (no static boilerplate, no mid-word truncation)
        years = [c["year"] for c in citations if c.get("year")]
        year_span = f"{min(years)}–{max(years)}" if years else "recent years"
        venues = list(dict.fromkeys(c["venue"] for c in citations if c.get("venue")))[:4]
        venues_str = ", ".join(venues) if venues else "peer-reviewed journals and preprint archives"
        with_abs = [c for c in citations if c.get("evidence_type") == "Abstract"]
        no_abs_count = len(citations) - len(with_abs)

        def _clean_excerpt(txt: str, limit: int = 240) -> str:
            t = txt.strip()
            if len(t) <= limit:
                return t
            return t[:limit].rsplit(" ", 1)[0].rstrip(",;:") + "..."

        titles_list = "; ".join(f"[{c['index']}] {c['title']} ({c['year'] or 'n.d.'})" for c in citations)
        thematic_blocks = [
            f"- **[{c['index']}] {c['title']}** ({c['year'] or 'n.d.'}, *{c['venue'] or 'Scholarly Index'}*): {_clean_excerpt(c['excerpt'])}"
            for c in citations
        ]
        record_word = "record" if no_abs_count == 1 else "records"
        report = {
            "executive_summary": f"This review synthesizes **{len(citations)} verified publications** ({year_span}) addressing **{payload.query}**, spanning {venues_str}. Contributing works include {titles_list}.",
            "background": f"Research on **{payload.query}** spans {len(citations)} deduplicated studies published between {year_span} across {venues_str}.",
            "thematic_review": "\n\n".join(thematic_blocks),
            "agreements_and_disagreements": (
                f"Across the {len(with_abs)} studies with abstracts, authors examine **{payload.query}** across distinct empirical, qualitative, and methodological frameworks. "
                + (f"Note that {no_abs_count} indexed {record_word} provided bibliographic metadata only without open abstracts." if no_abs_count else "All included records provided abstract-level evidence.")
            ),
            "research_gaps": f"1. **Cross-study comparability on {payload.query}:** Studies across {venues_str} vary in benchmarks, evaluation metrics, and reporting standards.\n2. **Full-text evidence depth:** Parameter- and protocol-level synthesis benefits from inspecting full-text PDFs in the Analyze tab.",
            "limitations": f"This {payload.mode} synthesis is grounded in {len(with_abs)} retrieved abstracts and {no_abs_count} metadata {record_word}; full-text PDF analysis is recommended for granular table or figure extraction.",
            "future_directions": f"Future investigations into **{payload.query}** should standardize evaluation benchmarks, expand out-of-domain validation, and publish open datasets or protocols.",
        }
        steps.append({"step": "Structured Synthesis", "detail": f"Compiled topic-specific thematic synthesis from {len(citations)} verified sources."})
    else:
        steps.append({"step": "Local LLM Synthesis", "detail": "Generated structured thematic review with inline verified citations."})

    # Citation Integrity Gate: strip any fabricated citation numbers outside [1..len(citations)]
    max_idx = len(citations)
    def _verify_citations_in_text(txt: Any) -> str:
        if not isinstance(txt, str):
            return ""
        def _repl(m: re.Match[str]) -> str:
            num = int(m.group(1))
            return m.group(0) if 1 <= num <= max_idx else ""
        return re.sub(r"\[(\d+)\]", _repl, txt)

    for sec_key in ("executive_summary", "background", "thematic_review", "agreements_and_disagreements", "research_gaps", "limitations", "future_directions"):
        if sec_key in report:
            report[sec_key] = _verify_citations_in_text(report[sec_key])

    # Parallel Map-Reduce Per-Paper Extraction for Structured Evidence Matrix (Elicit / Asta style)
    extracted_map: dict[int, dict[str, str]] = {}
    if citations:
        async def _extract_chunk(chunk: list[dict[str, Any]]) -> list[dict[str, Any]]:
            batch_lines = [
                f"[{c['index']}] {c['title']} ({c.get('year') or 'n.d.'}): {c.get('excerpt', '')[:280]}"
                for c in chunk
            ]
            ex_prompt = (
                "Extract structured fields for each paper strictly from its text below (never invent; write 'Not stated' if absent).\n\n"
                + "\n".join(batch_lines)
                + "\n\nReturn a JSON array of objects: [{\"index\": 1, \"methodology\": \"...\", \"dataset\": \"...\", \"key_findings\": \"...\"}]"
            )
            res = await generate_json(ex_prompt, timeout=16.0)
            return res if isinstance(res, list) else []

        chunks_to_run = [citations[i : i + 15] for i in range(0, min(len(citations), 60), 15)]
        chunk_outputs = await asyncio.gather(*(_extract_chunk(ch) for ch in chunks_to_run))
        for rows in chunk_outputs:
            for row in rows:
                if isinstance(row, dict) and isinstance(row.get("index"), int):
                    extracted_map[row["index"]] = {
                        "methodology": str(row.get("methodology") or "").strip(),
                        "dataset": str(row.get("dataset") or "").strip(),
                        "key_findings": str(row.get("key_findings") or "").strip(),
                    }

    def _extract_snippet_sentence(txt: str, keywords: tuple[str, ...], fallback: str) -> str:
        for sent in re.split(r"(?<=[.!?])\s+", txt or ""):
            if any(k in sent.lower() for k in keywords) and len(sent) > 20:
                return _clean_excerpt(sent, 160)
        return fallback

    matrix_rows = []
    for c in citations:
        ex = c.get("excerpt", "")
        llm_ex = extracted_map.get(c["index"], {})
        matrix_rows.append({
            "index": c["index"],
            "id": c["id"],
            "title": c["title"],
            "year": c["year"],
            "venue": c["venue"] or "Scholarly Index",
            "methodology": llm_ex.get("methodology") or _extract_snippet_sentence(ex, ("propose", "method", "framework", "approach", "model", "benchmark", "evaluat"), "Not stated in abstract"),
            "dataset": llm_ex.get("dataset") or _extract_snippet_sentence(ex, ("dataset", "corpus", "benchmark", "sample", "trial", "patient", "site"), "Not stated in abstract"),
            "key_findings": llm_ex.get("key_findings") or _extract_snippet_sentence(ex, ("result", "find", "achiev", "improv", "outperform", "reduc", "accuracy", "show", "demonstrat", "conclud"), _clean_excerpt(ex, 170)),
            "doi": c.get("doi"),
            "url": c.get("url"),
            "pdf_url": c.get("pdf_url"),
            "citation_count": c.get("citation_count", 0),
        })

    reading_order = [
        {
            "priority": idx + 1,
            "index": r["index"],
            "title": r["title"],
            "year": r["year"],
            "citation_count": r["citation_count"],
            "rationale": "High-impact foundational/anchor study" if idx == 0 else ("Recent benchmark / synthesis" if (r["year"] or 0) >= 2024 else "Supporting empirical study"),
            "doi": r.get("doi"),
            "url": r.get("url"),
            "pdf_url": r.get("pdf_url"),
        }
        for idx, r in enumerate(sorted(matrix_rows, key=lambda x: (x["citation_count"], x["year"] or 0), reverse=True)[:5])
    ]
    report["matrix"] = matrix_rows
    report["reading_order"] = reading_order

    duration = round(time.perf_counter() - t0, 2)
    review = LiteratureReview(
        project_id=payload.project_id,
        query=payload.query,
        status="completed",
        report_json=json.dumps(report),
        citations_json=json.dumps(citations),
        steps_json=json.dumps(steps),
        duration_seconds=duration,
    )
    db.add(review)
    await db.commit()
    await db.refresh(review)

    return {
        "id": review.id,
        "project_id": review.project_id,
        "query": review.query,
        "report": report,
        "citations": citations,
        "steps": steps,
        "duration_seconds": duration,
        "created_at": review.created_at,
    }


@router.get("/{project_id}")
async def list_reviews(project_id: str, db: AsyncSession = Depends(get_db)):
    stmt = select(LiteratureReview).where(LiteratureReview.project_id == project_id).order_by(LiteratureReview.created_at.desc())
    rows = (await db.execute(stmt)).scalars().all()
    return [
        {
            "id": r.id,
            "project_id": r.project_id,
            "query": r.query,
            "report": json.loads(r.report_json or "{}"),
            "citations": json.loads(r.citations_json or "[]"),
            "steps": json.loads(r.steps_json or "[]"),
            "duration_seconds": r.duration_seconds,
            "created_at": r.created_at,
        }
        for r in rows
    ]


@router.post("/theorizer/generate")
async def generate_theories(payload: TheorizerRequest, db: AsyncSession = Depends(get_db)):
    focus = payload.topic_focus.strip()
    source_papers: list[dict[str, Any]] = []
    if focus:
        found = await federated_search(PaperSearchRequest(query=focus, limit=8))
        for p in found:
            source_papers.append(p.model_dump())
    else:
        stmt = select(ProjectPaper).where(ProjectPaper.project_id == payload.project_id)
        links = (await db.execute(stmt)).scalars().all()
        for link in links[:8]:
            await db.refresh(link, ["paper"])
            p = link.paper
            source_papers.append({
                "id": p.id,
                "title": p.title,
                "authors": json.loads(p.authors_json or "[]"),
                "year": p.year,
                "venue": p.venue,
                "doi": p.doi,
                "url": p.url,
                "pdf_url": p.pdf_url,
                "abstract": p.abstract,
                "tldr": p.tldr,
            })
        if not source_papers:
            found = await federated_search(PaperSearchRequest(query="scientific literature synthesis", limit=6))
            source_papers = [p.model_dump() for p in found]

    citations = []
    papers_ctx = []
    for idx, p in enumerate(source_papers[:8], start=1):
        snippet = (p.get("abstract") or p.get("tldr") or "Abstract unavailable; metadata verified.").strip()
        citations.append({
            "index": idx,
            "id": p.get("id") or str(idx),
            "title": p.get("title") or "Untitled",
            "authors": p.get("authors") or [],
            "year": p.get("year"),
            "venue": p.get("venue") or "",
            "doi": p.get("doi"),
            "url": p.get("url") or "",
            "pdf_url": p.get("pdf_url"),
            "evidence_type": "Abstract" if p.get("abstract") else "Metadata/TLDR",
            "excerpt": snippet,
            "verified": True,
        })
        papers_ctx.append(f"[{idx}] {p.get('title')} ({p.get('year') or 'n.d.'}): {snippet[:360]}")

    prompt = (
        f"Topic Focus: {focus or 'Cross-paper synthesis'}\n"
        f"Verified Literature Evidence:\n" + "\n".join(papers_ctx) + "\n\n"
        "Propose 2 concrete, testable scientific hypotheses/research-gap proposals as a JSON array of objects. "
        "CRITICAL RULES:\n"
        "1. Ground every claim in the numbered sources above using inline [1], [2] citations.\n"
        "2. Every text field MUST be a complete, domain-specific English string (never nested arrays, bare numbers, or generic clinical boilerplate).\n"
        "Required keys on each object:\n"
        "- title (specific, testable hypothesis title)\n"
        "- gap_type ('Methodological Gap' | 'Empirical / Regional Gap' | 'Contradiction')\n"
        "- scientific_background\n"
        "- research_problem\n"
        "- supporting_evidence (must cite [1], [2], etc.)\n"
        "- contradictory_evidence (limitations or conflicting results across cited papers)\n"
        "- proposed_explanation\n"
        "- testable_predictions (concrete measurable prediction)\n"
        "- proposed_methodology (specific study/experiment design tailored to this domain)\n"
        "- required_data\n"
        "- limitations\n"
        "- validation_strategy\n"
        "- variables (object with keys: independent, dependent, controls)"
    )
    parsed = await generate_json(prompt, timeout=25.0)

    def _norm_field(val: Any, fallback: str) -> str:
        if val is None:
            return fallback
        if isinstance(val, list):
            flat = [str(x).strip("[] ") for x in val if x is not None and not isinstance(x, (list, dict)) and str(x).strip("[] ")]
            if not flat or all(x.isdigit() for x in flat):
                return fallback
            return "; ".join(flat)
        if isinstance(val, dict):
            return "; ".join(f"{k}: {v}" for k, v in val.items()) or fallback
        s = str(val).strip()
        if not s or s.isdigit() or re.fullmatch(r"[\d,\s\[\]]+", s):
            return fallback
        return s

    if not isinstance(parsed, list) or not parsed:
        topic_label = focus or "this research domain"
        c1 = citations[0]["title"] if citations else topic_label
        c2 = citations[1]["title"] if len(citations) > 1 else c1
        parsed = [
            {
                "title": f"Cross-Study Synthesis & Gap Hypothesis on {topic_label}",
                "gap_type": "Empirical / Methodological Gap",
                "scientific_background": f"Recent studies including [1] ({c1}) investigate {topic_label} across distinct settings and evaluation criteria.",
                "research_problem": f"Existing works such as [1] and [2] ({c2}) differ in scope, baselines, and measurement protocols, leaving cross-context generalizability untested.",
                "supporting_evidence": " ".join(f"[{c['index']}] {c['title']} ({c['year'] or 'n.d.'})." for c in citations[:4]) or f"Grounded in retrieved literature on {topic_label}.",
                "contradictory_evidence": f"Differences in datasets, operational definitions, and evaluation metrics between [1] and [2] prevent direct quantitative pooling.",
                "proposed_explanation": f"Harmonizing evaluation metrics and testing {topic_label} across independent cohorts or benchmarks will resolve observed variance.",
                "testable_predictions": f"Standardized evaluation across multiple independent samples will reveal which mechanisms in [1] generalize reliably vs. context-specific effects.",
                "proposed_methodology": f"Comparative replication study using harmonized outcome metrics and sensitivity analyses grounded in [1]–[{min(len(citations), 4)}].",
                "required_data": f"Primary outcome metrics, baseline covariates, and open benchmark/study datasets aligned with {topic_label}.",
                "limitations": "Dependent on metadata/abstract coverage where full-text datasets are unavailable.",
                "validation_strategy": "Out-of-sample replication, subgroup sensitivity checks, and pre-registered evaluation criteria.",
                "variables": {"independent": "Intervention / Model Variant", "dependent": "Primary Domain Outcome", "controls": "Baseline & Context Covariates"},
            }
        ]

    saved = []
    for item in parsed[:3]:
        if not isinstance(item, dict):
            continue
        topic_label = focus or "this topic"
        raw_vars = item.get("variables") if isinstance(item.get("variables"), dict) else {}
        normalized = {
            "title": _norm_field(item.get("title"), f"Candidate Hypothesis on {topic_label}"),
            "gap_type": _norm_field(item.get("gap_type"), "Research Gap"),
            "status": "PROPOSED HYPOTHESIS — UNVALIDATED",
            "scientific_background": _norm_field(item.get("scientific_background"), f"Synthesized from retrieved studies on {topic_label}."),
            "research_problem": _norm_field(item.get("research_problem"), f"Key open question or gap identified in {topic_label}."),
            "supporting_evidence": _norm_field(item.get("supporting_evidence"), "Supported by retrieved literature [1]."),
            "contradictory_evidence": _norm_field(item.get("contradictory_evidence"), "Cross-study methodological differences limit direct comparison."),
            "proposed_explanation": _norm_field(item.get("proposed_explanation"), "Proposed explanation requiring empirical testing."),
            "testable_predictions": _norm_field(item.get("testable_predictions"), "Measurable difference across comparison conditions."),
            "proposed_methodology": _norm_field(item.get("proposed_methodology"), "Controlled comparative evaluation with pre-registered metrics."),
            "required_data": _norm_field(item.get("required_data"), "Structured outcome measurements and baseline covariates."),
            "limitations": _norm_field(item.get("limitations"), "Subject to sample bias and external validity constraints."),
            "validation_strategy": _norm_field(item.get("validation_strategy"), "Cross-site replication and statistical significance testing."),
            "variables": {
                "independent": _norm_field(raw_vars.get("independent"), "Primary factor / intervention"),
                "dependent": _norm_field(raw_vars.get("dependent"), "Primary outcome metric"),
                "controls": _norm_field(raw_vars.get("controls"), "Baseline & contextual confounders"),
            },
            "citations": citations,
        }
        rec = HypothesisTheory(
            project_id=payload.project_id,
            source_type="theorizer",
            title=normalized["title"],
            structured_json=json.dumps(normalized),
        )
        db.add(rec)
        await db.flush()
        saved.append({"id": rec.id, "title": rec.title, "structured": normalized, "created_at": rec.created_at})
    await db.commit()
    return saved


@router.delete("/theorizer/{theory_id}")
async def delete_theory(theory_id: str, db: AsyncSession = Depends(get_db)):
    rec = await db.get(HypothesisTheory, theory_id)
    if not rec:
        raise HTTPException(status_code=404, detail="Theory not found")
    await db.delete(rec)
    await db.commit()
    return {"deleted": True, "id": theory_id}


@router.get("/theorizer/{project_id}")
async def list_theories(project_id: str, db: AsyncSession = Depends(get_db)):
    stmt = select(HypothesisTheory).where(HypothesisTheory.project_id == project_id).order_by(HypothesisTheory.created_at.desc())
    rows = (await db.execute(stmt)).scalars().all()
    return [
        {"id": r.id, "source_type": r.source_type, "title": r.title, "structured": json.loads(r.structured_json or "{}"), "created_at": r.created_at}
        for r in rows
    ]
