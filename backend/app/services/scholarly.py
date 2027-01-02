import asyncio
import hashlib
import html
import io
import re
import xml.etree.ElementTree as ET
from typing import Any
import httpx
from pypdf import PdfReader

from ..config import settings
from ..schemas import PaperAskRequest, PaperOut, PaperSearchRequest
from .ollama_client import generate_json, generate_text


def _clean_text(text: str | None) -> str:
    if not text:
        return ""
    unescaped = html.unescape(html.unescape(text))
    no_tags = re.sub(r"</?[a-zA-Z][^>]*>", " ", unescaped)
    return re.sub(r"\s+", " ", no_tags).strip()


def _reconstruct_openalex_abstract(inverted_index: dict[str, list[int]] | None) -> str:
    if not inverted_index:
        return ""
    max_pos = 0
    for positions in inverted_index.values():
        if positions:
            max_pos = max(max_pos, max(positions))
    words = [""] * (max_pos + 1)
    for word, positions in inverted_index.items():
        for pos in positions:
            if 0 <= pos <= max_pos:
                words[pos] = word
    return " ".join(w for w in words if w).strip()


def _normalize_doi(doi: str | None) -> str | None:
    if not doi:
        return None
    doi = doi.strip()
    doi = re.sub(r"^https?://(dx\.)?doi\.org/", "", doi, flags=re.IGNORECASE)
    return doi.lower() if doi else None


def _paper_id_from_fields(doi: str | None, openalex_id: str | None, s2_id: str | None, arxiv_id: str | None, title: str) -> str:
    key = doi or openalex_id or s2_id or arxiv_id or title.lower().strip()
    return hashlib.sha1(key.encode("utf-8")).hexdigest()[:24]


STOP_WORDS = {
    "what", "are", "the", "how", "does", "for", "and", "with", "using", "from", "that", "this",
    "into", "about", "which", "where", "when", "why", "can", "most", "effective", "methods",
    "study", "studies", "paper", "papers", "research", "analysis", "review", "between", "among",
    "impact", "effect", "effects", "role", "use", "used", "based", "new", "recent", "approach",
}


def _extract_content_terms(query: str) -> list[str]:
    tokens = re.findall(r"[a-z0-9]{2,}", query.lower())
    filtered = [t for t in tokens if t not in STOP_WORDS and len(t) >= 3 and not re.fullmatch(r"(19|20)\d{2}", t)]
    return filtered if filtered else [t for t in tokens if len(t) >= 2]


def _score_relevance(query: str, title: str, abstract: str, citations: int) -> tuple[float, str]:
    q_terms = _extract_content_terms(query)
    if not q_terms:
        return 0.5, "Matched general search query"
    title_l = title.lower()
    abs_l = abstract.lower()
    combined = f"{title_l} {abs_l}"

    title_hits = [t for t in q_terms if t in title_l]
    abs_hits = [t for t in q_terms if t in abs_l and t not in title_hits]
    covered = len(set(title_hits) | set(abs_hits))
    coverage = covered / len(set(q_terms))

    # Bigram phrase bonus
    bigram_hits = 0
    for i in range(len(q_terms) - 1):
        if f"{q_terms[i]} {q_terms[i + 1]}" in combined:
            bigram_hits += 1

    title_ratio = len(set(title_hits)) / len(set(q_terms))
    cite_boost = min(0.12, (citations ** 0.22) * 0.025) if citations > 0 and coverage >= 0.4 else 0.0
    phrase_boost = min(0.18, bigram_hits * 0.09)
    score = round(min(0.99, 0.15 + coverage * 0.45 + title_ratio * 0.25 + phrase_boost + cite_boost), 2)

    reasons = []
    if title_hits:
        reasons.append(f"title matches {', '.join(list(dict.fromkeys(title_hits))[:3])}")
    if abs_hits:
        reasons.append(f"abstract covers {', '.join(list(dict.fromkeys(abs_hits))[:3])}")
    if bigram_hits:
        reasons.append("exact phrase match")
    if citations >= 100 and coverage >= 0.4:
        reasons.append(f"{citations:,} citations")
    explanation = "; ".join(reasons).capitalize() if reasons else "Partial metadata match"
    return score, explanation


async def _rewrite_query_with_llm(raw_query: str) -> dict[str, Any]:
    """Decompose natural-language query into clean scholarly keywords, strict arXiv Boolean syntax, and inclusion criteria."""
    prompt = (
        f"Research Query: {raw_query}\n\n"
        "Return a JSON object with:\n"
        "- clean_keywords (string: 3 to 6 core scientific terms, no filler words like 'what are the')\n"
        "- arxiv_terms (list of 2 to 4 core technical terms for strict AND matching in title/abstract)\n"
        "- criteria (list of 2 concise inclusion criteria a paper must satisfy to be truly relevant)\n"
    )
    parsed = await generate_json(prompt, timeout=10.0)
    if isinstance(parsed, dict) and parsed.get("clean_keywords"):
        return parsed
    terms = _extract_content_terms(raw_query)
    return {
        "clean_keywords": " ".join(terms[:6]) or raw_query,
        "arxiv_terms": terms[:3],
        "criteria": [f"Directly addresses {raw_query}"],
    }


async def _llm_relevance_gate(
    query: str,
    criteria: list[str],
    candidates: list[PaperOut],
) -> list[PaperOut]:
    """Batch-score candidates 0-3 against explicit criteria and strictly exclude off-topic papers (< 2)."""
    if not candidates:
        return []
    sample = candidates[:64]

    async def _score_chunk(chunk: list[tuple[int, PaperOut]]) -> dict[int, tuple[int, str]]:
        lines = [
            f"{i}: {p.title} ({p.year or 'n.d.'}) — {(p.tldr or p.abstract or p.venue)[:180]}"
            for i, p in chunk
        ]
        prompt = (
            f"Query: {query}\n"
            f"Inclusion Criteria: {'; '.join(criteria)}\n\n"
            "Rate each candidate paper strictly from 0 to 3:\n"
            "3 = Directly answers/studies the query\n"
            "2 = Clearly relevant to the core topic\n"
            "1 = Tangential or only shares a generic word\n"
            "0 = Completely irrelevant\n\n"
            "Candidates:\n" + "\n".join(lines) + "\n\n"
            "Return ONLY a JSON array of objects: [{\"i\": 0, \"s\": 3, \"r\": \"brief reason\"}]"
        )
        judged = await generate_json(prompt, timeout=16.0)
        out: dict[int, tuple[int, str]] = {}
        if isinstance(judged, list):
            for row in judged:
                if isinstance(row, dict) and isinstance(row.get("i"), int) and isinstance(row.get("s"), (int, float)):
                    out[row["i"]] = (int(row["s"]), str(row.get("r") or "").strip())
        return out

    indexed = list(enumerate(sample))
    chunk_results = await asyncio.gather(
        *(_score_chunk(indexed[k : k + 32]) for k in range(0, len(indexed), 32))
    )
    scores_map: dict[int, tuple[int, str]] = {}
    for cr in chunk_results:
        scores_map.update(cr)

    if not scores_map:
        terms = _extract_content_terms(query)
        if len(terms) >= 2:
            return [p for p in candidates if p.relevance_score >= 0.34]
        return candidates

    kept: list[PaperOut] = []
    for idx, p in indexed:
        if idx in scores_map:
            s, reason = scores_map[idx]
            if s < 2:
                continue
            p.relevance_score = 0.96 if s >= 3 else 0.78
            if reason:
                p.match_explanation = reason
            kept.append(p)
        elif p.relevance_score >= 0.45:
            kept.append(p)

    for p in candidates[64:]:
        if p.relevance_score >= 0.45:
            kept.append(p)
    return kept


async def search_openalex(client: httpx.AsyncClient, req: PaperSearchRequest, clean_query: str | None = None) -> list[PaperOut]:
    filters = []
    if req.year_from and req.year_to:
        filters.append(f"publication_year:{req.year_from}-{req.year_to}")
    elif req.year_from:
        filters.append(f"publication_year:>{req.year_from - 1}")
    elif req.year_to:
        filters.append(f"publication_year:<{req.year_to + 1}")
    if req.open_access_only:
        filters.append("is_oa:true")
    if req.global_south_only:
        filters.append("authorships.institutions.is_global_south:true")
    if req.min_citations:
        filters.append(f"cited_by_count:>{req.min_citations - 1}")

    params: dict[str, Any] = {
        "search": clean_query or req.query,
        "per-page": min(req.limit, 50),
        "mailto": settings.polite_email,
    }
    if filters:
        params["filter"] = ",".join(filters)

    try:
        resp = await client.get("https://api.openalex.org/works", params=params)
        if resp.status_code != 200:
            return []
        results = resp.json().get("results", [])
    except Exception:
        return []

    papers: list[PaperOut] = []
    for item in results:
        title = _clean_text(item.get("title"))
        if not title:
            continue
        doi = _normalize_doi(item.get("doi"))
        oa_id = (item.get("id") or "").replace("https://openalex.org/", "")
        abstract = _clean_text(_reconstruct_openalex_abstract(item.get("abstract_inverted_index")))
        authors = [
            _clean_text(a.get("author", {}).get("display_name"))
            for a in (item.get("authorships") or [])[:8]
            if a.get("author", {}).get("display_name")
        ]
        is_gs = any(
            inst.get("is_global_south")
            for a in (item.get("authorships") or [])
            for inst in (a.get("institutions") or [])
        )
        primary_loc = item.get("primary_location") or {}
        best_oa = item.get("best_oa_location") or {}
        venue = _clean_text((primary_loc.get("source") or {}).get("display_name"))
        pdf_url = best_oa.get("pdf_url") or primary_loc.get("pdf_url")
        oa_info = item.get("open_access") or {}
        is_oa = bool(oa_info.get("is_oa"))
        citations = int(item.get("cited_by_count") or 0)
        topics = [t.get("display_name", "") for t in (item.get("topics") or [])[:4] if t.get("display_name")]
        url = (f"https://doi.org/{doi}" if doi else item.get("id") or "")
        score, explanation = _score_relevance(req.query, title, abstract, citations)

        papers.append(
            PaperOut(
                id=_paper_id_from_fields(doi, oa_id, None, None, title),
                doi=doi,
                openalex_id=oa_id,
                title=title,
                authors=authors,
                year=item.get("publication_year"),
                venue=venue,
                abstract=abstract,
                url=url,
                pdf_url=pdf_url,
                is_open_access=is_oa,
                citation_count=citations,
                source_provider="openalex",
                topics=topics,
                is_global_south=is_gs,
                relevance_score=score,
                match_explanation=explanation,
            )
        )
    return papers


async def search_semantic_scholar(client: httpx.AsyncClient, req: PaperSearchRequest, clean_query: str | None = None) -> list[PaperOut]:
    params: dict[str, Any] = {
        "query": clean_query or req.query,
        "limit": min(req.limit, 100),
        "fields": "paperId,externalIds,title,authors,year,venue,abstract,tldr,url,openAccessPdf,isOpenAccess,citationCount,influentialCitationCount,fieldsOfStudy",
    }
    if req.year_from or req.year_to:
        y_from = req.year_from or ""
        y_to = req.year_to or ""
        params["year"] = f"{y_from}-{y_to}"
    if req.open_access_only:
        params["openAccessPdf"] = ""
    if req.min_citations:
        params["minCitationCount"] = req.min_citations

    try:
        headers: dict[str, str] = {"User-Agent": f"EvideloResearchOS/1.0 (mailto:{settings.polite_email})"}
        if settings.semantic_scholar_api_key:
            headers["x-api-key"] = settings.semantic_scholar_api_key
        resp = await client.get("https://api.semanticscholar.org/graph/v1/paper/search", params=params, headers=headers)
        if settings.semantic_scholar_api_key:
            for attempt_wait in (1.4, 2.8):
                if resp.status_code != 429:
                    break
                retry_after = resp.headers.get("retry-after")
                wait_s = min(float(retry_after), 4.0) if retry_after and retry_after.replace(".", "", 1).isdigit() else attempt_wait
                await asyncio.sleep(wait_s)
                resp = await client.get("https://api.semanticscholar.org/graph/v1/paper/search", params=params, headers=headers)
        if resp.status_code != 200:
            # Fallback: Semantic Scholar autocomplete endpoint works without an API key even when /paper/search returns 429
            # Use concise original query (not expanded clean_keywords) because autocomplete performs title/phrase matching
            ac_q = " ".join(req.query.split()[:4])
            ac_resp = await client.get(
                "https://api.semanticscholar.org/graph/v1/paper/autocomplete",
                params={"query": ac_q},
                headers=headers,
            )
            matches = ac_resp.json().get("matches", []) if ac_resp.status_code == 200 else []
            if not matches and len(req.query.split()) > 2:
                ac_resp2 = await client.get(
                    "https://api.semanticscholar.org/graph/v1/paper/autocomplete",
                    params={"query": " ".join(req.query.split()[:2])},
                    headers=headers,
                )
                matches = ac_resp2.json().get("matches", []) if ac_resp2.status_code == 200 else []
            if not matches:
                return []
            ac_papers: list[PaperOut] = []
            for m in matches[: min(req.limit, 15)]:
                s2_id = m.get("id")
                title = (m.get("title") or "").strip()
                if not title or not s2_id:
                    continue
                ay = (m.get("authorsYear") or "").strip()
                year_m = re.search(r"\b(19|20)\d{2}\b", ay)
                yr = int(year_m.group(0)) if year_m else None
                if req.year_from and yr and yr < req.year_from:
                    continue
                if req.year_to and yr and yr > req.year_to:
                    continue
                author_part = re.sub(r",?\s*\b(19|20)\d{2}\b.*$", "", ay).strip()
                authors = [author_part] if author_part else []
                score, explanation = _score_relevance(req.query, title, "", 0)
                ac_papers.append(
                    PaperOut(
                        id=_paper_id_from_fields(None, None, s2_id, None, title),
                        s2_id=s2_id,
                        title=title,
                        authors=authors,
                        year=yr,
                        venue="Semantic Scholar",
                        abstract="",
                        tldr="",
                        url=f"https://www.semanticscholar.org/paper/{s2_id}",
                        is_open_access=False,
                        citation_count=0,
                        influential_citation_count=0,
                        source_provider="semanticscholar",
                        topics=[],
                        relevance_score=score,
                        match_explanation=f"{explanation} (Semantic Scholar index)",
                    )
                )
            return ac_papers
        data = resp.json().get("data", [])
    except Exception:
        return []

    papers: list[PaperOut] = []
    for item in data:
        title = (item.get("title") or "").strip()
        if not title:
            continue
        ext = item.get("externalIds") or {}
        doi = _normalize_doi(ext.get("DOI"))
        arxiv_id = ext.get("ArXiv")
        s2_id = item.get("paperId")
        abstract = (item.get("abstract") or "").strip()
        tldr = ((item.get("tldr") or {}).get("text") or "").strip()
        authors = [a.get("name", "") for a in (item.get("authors") or [])[:8] if a.get("name")]
        oa_pdf = (item.get("openAccessPdf") or {}).get("url")
        citations = int(item.get("citationCount") or 0)
        influential = int(item.get("influentialCitationCount") or 0)
        score, explanation = _score_relevance(req.query, title, abstract or tldr, citations)

        papers.append(
            PaperOut(
                id=_paper_id_from_fields(doi, None, s2_id, arxiv_id, title),
                doi=doi,
                s2_id=s2_id,
                arxiv_id=arxiv_id,
                title=title,
                authors=authors,
                year=item.get("year"),
                venue=(item.get("venue") or "").strip(),
                abstract=abstract,
                tldr=tldr,
                url=item.get("url") or (f"https://doi.org/{doi}" if doi else ""),
                pdf_url=oa_pdf,
                is_open_access=bool(item.get("isOpenAccess") or oa_pdf),
                citation_count=citations,
                influential_citation_count=influential,
                source_provider="semanticscholar",
                topics=(item.get("fieldsOfStudy") or [])[:4],
                relevance_score=score,
                match_explanation=explanation,
            )
        )
    return papers


async def search_arxiv(client: httpx.AsyncClient, req: PaperSearchRequest, arxiv_terms: list[str] | None = None) -> list[PaperOut]:
    terms = [t for t in (arxiv_terms or _extract_content_terms(req.query)) if t][:3]
    if len(terms) >= 2:
        arxiv_q = " AND ".join(f'(ti:"{t}" OR abs:"{t}")' for t in terms)
    else:
        arxiv_q = f"all:{req.query}"
    params = {
        "search_query": arxiv_q,
        "start": 0,
        "max_results": min(req.limit, 35),
    }
    try:
        resp = await client.get("http://export.arxiv.org/api/query", params=params)
        if resp.status_code != 200:
            return []
        root = ET.fromstring(resp.text)
    except Exception:
        return []

    ns = {"atom": "http://www.w3.org/2005/Atom"}
    papers: list[PaperOut] = []
    for entry in root.findall("atom:entry", ns):
        title = " ".join((entry.findtext("atom:title", default="", namespaces=ns) or "").split())
        if not title:
            continue
        abstract = " ".join((entry.findtext("atom:summary", default="", namespaces=ns) or "").split())
        entry_id = entry.findtext("atom:id", default="", namespaces=ns) or ""
        arxiv_id = entry_id.split("/abs/")[-1].split("v")[0] if "/abs/" in entry_id else None
        published = entry.findtext("atom:published", default="", namespaces=ns) or ""
        year = int(published[:4]) if published[:4].isdigit() else None
        if req.year_from and year and year < req.year_from:
            continue
        if req.year_to and year and year > req.year_to:
            continue
        authors = [
            a.findtext("atom:name", default="", namespaces=ns)
            for a in entry.findall("atom:author", ns)[:8]
            if a.findtext("atom:name", default="", namespaces=ns)
        ]
        pdf_url = f"https://arxiv.org/pdf/{arxiv_id}.pdf" if arxiv_id else None
        score, explanation = _score_relevance(req.query, title, abstract, 0)
        papers.append(
            PaperOut(
                id=_paper_id_from_fields(None, None, None, arxiv_id, title),
                arxiv_id=arxiv_id,
                title=title,
                authors=authors,
                year=year,
                venue="arXiv Preprint",
                abstract=abstract,
                url=entry_id,
                pdf_url=pdf_url,
                is_open_access=True,
                citation_count=0,
                source_provider="arxiv",
                topics=["Preprint"],
                relevance_score=score,
                match_explanation=explanation,
            )
        )
    return papers


async def search_pubmed(client: httpx.AsyncClient, req: PaperSearchRequest, clean_query: str | None = None) -> list[PaperOut]:
    q_terms = _extract_content_terms(clean_query or req.query)[:4]
    pm_term = " AND ".join(f"{t}[Title/Abstract]" for t in q_terms) if len(q_terms) >= 2 else (clean_query or req.query)
    try:
        esearch = await client.get(
            "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi",
            params={"db": "pubmed", "term": pm_term, "retmode": "json", "retmax": min(req.limit, 25)},
        )
        if esearch.status_code != 200:
            return []
        id_list = (esearch.json().get("esearchresult") or {}).get("idlist") or []
        if not id_list:
            return []
        esum = await client.get(
            "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi",
            params={"db": "pubmed", "id": ",".join(id_list), "retmode": "json"},
        )
        if esum.status_code != 200:
            return []
        result = esum.json().get("result") or {}
    except Exception:
        return []

    papers: list[PaperOut] = []
    for pmid in id_list:
        item = result.get(str(pmid))
        if not isinstance(item, dict):
            continue
        title = (item.get("title") or "").strip().rstrip(".")
        if not title:
            continue
        pubdate = item.get("pubdate") or ""
        year_m = re.search(r"\b(19|20)\d{2}\b", pubdate)
        year = int(year_m.group(0)) if year_m else None
        if req.year_from and year and year < req.year_from:
            continue
        if req.year_to and year and year > req.year_to:
            continue
        doi = None
        for aid in item.get("articleids") or []:
            if aid.get("idtype") == "doi":
                doi = _normalize_doi(aid.get("value"))
                break
        authors = [a.get("name", "") for a in (item.get("authors") or [])[:6] if a.get("name")]
        venue = (item.get("fulljournalname") or item.get("source") or "").strip()
        url = f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/"
        score, explanation = _score_relevance(req.query, title, venue, 0)
        papers.append(
            PaperOut(
                id=_paper_id_from_fields(doi, None, None, None, title),
                doi=doi,
                title=title,
                authors=authors,
                year=year,
                venue=venue,
                abstract="",
                url=url,
                pdf_url=None,
                is_open_access=False,
                citation_count=0,
                source_provider="pubmed",
                topics=["Biomedical / PubMed"],
                relevance_score=score,
                match_explanation=explanation,
            )
        )
    return papers


async def search_crossref(client: httpx.AsyncClient, req: PaperSearchRequest) -> list[PaperOut]:
    params: dict[str, Any] = {
        "query": req.query,
        "rows": min(req.limit, 25),
        "mailto": settings.polite_email,
    }
    try:
        resp = await client.get("https://api.crossref.org/works", params=params)
        if resp.status_code != 200:
            return []
        items = (resp.json().get("message") or {}).get("items") or []
    except Exception:
        return []

    papers: list[PaperOut] = []
    for item in items:
        titles = item.get("title") or []
        title = _clean_text(titles[0] if titles else "")
        if not title:
            continue
        doi = _normalize_doi(item.get("DOI"))
        date_parts = ((item.get("published") or item.get("issued") or {}).get("date-parts") or [[]])[0]
        year = int(date_parts[0]) if date_parts and str(date_parts[0]).isdigit() else None
        if req.year_from and year and year < req.year_from:
            continue
        if req.year_to and year and year > req.year_to:
            continue
        authors = [
            f"{a.get('given', '')} {a.get('family', '')}".strip()
            for a in (item.get("author") or [])[:6]
            if a.get("family") or a.get("given")
        ]
        venue = _clean_text((item.get("container-title") or [""])[0])
        abstract = _clean_text(re.sub(r"<[^>]+>", " ", (item.get("abstract") or "")))
        citations = int(item.get("is-referenced-by-count") or 0)
        if req.min_citations and citations < req.min_citations:
            continue
        score, explanation = _score_relevance(req.query, title, abstract, citations)
        papers.append(
            PaperOut(
                id=_paper_id_from_fields(doi, None, None, None, title),
                doi=doi,
                title=title,
                authors=authors,
                year=year,
                venue=venue,
                abstract=abstract,
                url=f"https://doi.org/{doi}" if doi else (item.get("URL") or ""),
                pdf_url=None,
                is_open_access=False,
                citation_count=citations,
                source_provider="crossref",
                topics=(item.get("subject") or [])[:3],
                relevance_score=score,
                match_explanation=explanation,
            )
        )
    return papers


async def search_europepmc(client: httpx.AsyncClient, req: PaperSearchRequest, clean_query: str | None = None) -> list[PaperOut]:
    q = clean_query or req.query
    if req.year_from or req.year_to:
        y1 = req.year_from or 1900
        y2 = req.year_to or 2030
        q = f"({q}) AND PUB_YEAR:[{y1} TO {y2}]"
    if req.open_access_only:
        q = f"({q}) AND OPEN_ACCESS:y"
    params: dict[str, Any] = {
        "query": q,
        "format": "json",
        "resultType": "core",
        "pageSize": min(req.limit, 25),
    }
    try:
        resp = await client.get("https://www.ebi.ac.uk/europepmc/webservices/rest/search", params=params)
        if resp.status_code != 200:
            return []
        items = (resp.json().get("resultList") or {}).get("result") or []
    except Exception:
        return []

    import html as _html
    papers: list[PaperOut] = []
    for item in items:
        raw_title = _html.unescape(item.get("title") or "")
        title = re.sub(r"<[^>]+>", "", raw_title).strip().rstrip(".")
        if not title:
            continue
        doi = _normalize_doi(item.get("doi"))
        yr = None
        try:
            yr = int(item.get("pubYear")) if item.get("pubYear") else None
        except Exception:
            yr = None
        abstract = re.sub(r"<[^>]+>", " ", (item.get("abstractText") or "")).strip()
        authors = [
            a.get("fullName", "")
            for a in ((item.get("authorList") or {}).get("author") or [])[:8]
            if a.get("fullName")
        ]
        venue = ((item.get("journalInfo") or {}).get("journal") or {}).get("title") or ""
        citations = int(item.get("citedByCount") or 0)
        if req.min_citations and citations < req.min_citations:
            continue

        pdf_url = None
        for ft in (item.get("fullTextUrlList") or {}).get("fullTextUrl") or []:
            style = (ft.get("documentStyle") or "").lower()
            avail = (ft.get("availability") or "").lower()
            if style == "pdf" or "open access" in avail or "free" in avail:
                pdf_url = ft.get("url")
                if style == "pdf":
                    break
        src = item.get("source") or "MED"
        eid = item.get("id") or ""
        url = (f"https://doi.org/{doi}" if doi else f"https://europepmc.org/article/{src}/{eid}")
        score, explanation = _score_relevance(req.query, title, abstract, citations)
        papers.append(
            PaperOut(
                id=_paper_id_from_fields(doi, None, None, None, title),
                doi=doi,
                title=title,
                authors=authors,
                year=yr,
                venue=venue,
                abstract=abstract,
                url=url,
                pdf_url=pdf_url,
                is_open_access=bool(item.get("isOpenAccess") == "Y" or pdf_url),
                citation_count=citations,
                source_provider="europepmc",
                topics=[],
                relevance_score=score,
                match_explanation=explanation,
            )
        )
    return papers


async def search_doaj(client: httpx.AsyncClient, req: PaperSearchRequest, clean_query: str | None = None) -> list[PaperOut]:
    from urllib.parse import quote
    q = quote((clean_query or req.query)[:200])
    try:
        resp = await client.get(
            f"https://doaj.org/api/search/articles/{q}",
            params={"pageSize": min(req.limit, 25)},
        )
        if resp.status_code != 200:
            return []
        items = resp.json().get("results") or []
    except Exception:
        return []

    papers: list[PaperOut] = []
    for row in items:
        bib = row.get("bibjson") or {}
        title = (bib.get("title") or "").strip()
        if not title:
            continue
        yr = None
        try:
            yr = int(bib.get("year")) if bib.get("year") else None
        except Exception:
            yr = None
        if req.year_from and yr and yr < req.year_from:
            continue
        if req.year_to and yr and yr > req.year_to:
            continue
        doi = None
        for ident in bib.get("identifier") or []:
            if ident.get("type") == "doi":
                doi = _normalize_doi(ident.get("id"))
                break
        authors = [a.get("name", "") for a in (bib.get("author") or [])[:8] if a.get("name")]
        abstract = (bib.get("abstract") or "").strip()
        venue = ((bib.get("journal") or {}).get("title") or "").strip()
        fulltext_url = None
        for lnk in bib.get("link") or []:
            if lnk.get("url"):
                fulltext_url = lnk.get("url")
                if lnk.get("type") == "fulltext":
                    break
        url = fulltext_url or (f"https://doi.org/{doi}" if doi else "")
        score, explanation = _score_relevance(req.query, title, abstract, 0)
        papers.append(
            PaperOut(
                id=_paper_id_from_fields(doi, None, None, None, title),
                doi=doi,
                title=title,
                authors=authors,
                year=yr,
                venue=venue,
                abstract=abstract,
                url=url,
                pdf_url=fulltext_url if (fulltext_url and ".pdf" in fulltext_url.lower()) else None,
                is_open_access=True,
                citation_count=0,
                source_provider="doaj",
                topics=[str(k) for k in (bib.get("keywords") or [])[:3]],
                relevance_score=score,
                match_explanation=explanation,
            )
        )
    return papers


def _oaf_texts(val: Any) -> list[str]:
    if isinstance(val, str):
        return [val.strip()] if val.strip() else []
    if isinstance(val, dict):
        t = val.get("$")
        return [str(t).strip()] if t else []
    if isinstance(val, list):
        out: list[str] = []
        for item in val:
            out.extend(_oaf_texts(item))
        return out
    return []


async def search_openaire(client: httpx.AsyncClient, req: PaperSearchRequest, clean_query: str | None = None) -> list[PaperOut]:
    params: dict[str, Any] = {
        "keywords": clean_query or req.query,
        "format": "json",
        "size": min(req.limit, 25),
    }
    if req.year_from:
        params["fromDateAccepted"] = f"{req.year_from}-01-01"
    if req.year_to:
        params["toDateAccepted"] = f"{req.year_to}-12-31"
    if req.open_access_only:
        params["OA"] = "true"
    try:
        resp = await client.get("https://api.openaire.eu/search/publications", params=params)
        if resp.status_code != 200:
            return []
        raw_results = ((resp.json().get("response") or {}).get("results") or {}).get("result") or []
        if isinstance(raw_results, dict):
            raw_results = [raw_results]
    except Exception:
        return []

    papers: list[PaperOut] = []
    for entry in raw_results:
        res = (((entry.get("metadata") or {}).get("oaf:entity") or {}).get("oaf:result")) or {}
        titles = _oaf_texts(res.get("title"))
        title = titles[0] if titles else ""
        if not title:
            continue
        authors = _oaf_texts(res.get("creator"))[:8]
        descs = _oaf_texts(res.get("description"))
        abstract = descs[0] if descs else ""
        dates = _oaf_texts(res.get("dateofacceptance"))
        yr = None
        if dates:
            m = re.search(r"\b(19|20)\d{2}\b", dates[0])
            yr = int(m.group(0)) if m else None
        venues = _oaf_texts(res.get("source")) or _oaf_texts(res.get("publisher"))
        venue = venues[0] if venues else ""
        access = ((res.get("bestaccessright") or {}).get("@classid") or "").upper()
        is_oa = access == "OPEN"

        doi = None
        for oid in _oaf_texts(res.get("originalId")):
            if oid.startswith("10."):
                doi = _normalize_doi(oid)
                break
        web_url = ""
        pdf_url = None
        instances = (res.get("children") or {}).get("instance") or []
        if isinstance(instances, dict):
            instances = [instances]
        for inst in instances:
            if not isinstance(inst, dict):
                continue
            wrs = inst.get("webresource") or []
            if isinstance(wrs, dict):
                wrs = [wrs]
            for wr in wrs:
                u = (wr.get("url") or {}).get("$") if isinstance(wr, dict) else None
                if u:
                    if not web_url:
                        web_url = u
                    if ".pdf" in u.lower() and not pdf_url:
                        pdf_url = u
                    if not doi and "doi.org/10." in u.lower():
                        doi = _normalize_doi(u)
        url = web_url or (f"https://doi.org/{doi}" if doi else "")
        score, explanation = _score_relevance(req.query, title, abstract, 0)
        papers.append(
            PaperOut(
                id=_paper_id_from_fields(doi, None, None, None, title),
                doi=doi,
                title=title,
                authors=authors,
                year=yr,
                venue=venue,
                abstract=abstract,
                url=url,
                pdf_url=pdf_url,
                is_open_access=is_oa or bool(pdf_url),
                citation_count=0,
                source_provider="openaire",
                topics=[],
                relevance_score=score,
                match_explanation=explanation,
            )
        )
    return papers


async def search_hal(client: httpx.AsyncClient, req: PaperSearchRequest, clean_query: str | None = None) -> list[PaperOut]:
    params: dict[str, Any] = {
        "q": clean_query or req.query,
        "wt": "json",
        "rows": min(req.limit, 25),
        "fl": "docid,title_s,abstract_s,authFullName_s,uri_s,fileMain_s,producedDateY_i,doiId_s,journalTitle_s",
    }
    fq_parts: list[str] = []
    if req.year_from or req.year_to:
        y1 = req.year_from or "*"
        y2 = req.year_to or "*"
        fq_parts.append(f"producedDateY_i:[{y1} TO {y2}]")
    if req.open_access_only:
        fq_parts.append("submitType_s:file")
    if fq_parts:
        params["fq"] = fq_parts

    try:
        resp = await client.get("https://api.archives-ouvertes.fr/search/", params=params)
        if resp.status_code != 200:
            return []
        docs = (resp.json().get("response") or {}).get("docs") or []
    except Exception:
        return []

    papers: list[PaperOut] = []
    for doc in docs:
        titles = doc.get("title_s") or []
        title = (titles[0] if isinstance(titles, list) and titles else str(titles or "")).strip()
        if not title:
            continue
        abs_list = doc.get("abstract_s") or []
        abstract = (abs_list[0] if isinstance(abs_list, list) and abs_list else str(abs_list or "")).strip()
        authors = [str(a) for a in (doc.get("authFullName_s") or [])[:8]]
        yr = doc.get("producedDateY_i")
        doi = _normalize_doi(doc.get("doiId_s"))
        venue = (doc.get("journalTitle_s") or "HAL Open Archive").strip()
        uri = (doc.get("uri_s") or "").strip()
        pdf_url = (doc.get("fileMain_s") or "").strip() or None
        url = uri or (f"https://doi.org/{doi}" if doi else "")
        score, explanation = _score_relevance(req.query, title, abstract, 0)
        papers.append(
            PaperOut(
                id=_paper_id_from_fields(doi, None, None, None, title),
                doi=doi,
                title=title,
                authors=authors,
                year=int(yr) if yr else None,
                venue=venue,
                abstract=abstract,
                url=url,
                pdf_url=pdf_url,
                is_open_access=bool(pdf_url or uri),
                citation_count=0,
                source_provider="hal",
                topics=[],
                relevance_score=score,
                match_explanation=explanation,
            )
        )
    return papers


async def federated_search(req: PaperSearchRequest) -> list[PaperOut]:
    # Stage 1: LLM Query Decomposition into clean scholarly keywords & strict Boolean terms
    plan = await _rewrite_query_with_llm(req.query)
    clean_q = str(plan.get("clean_keywords") or req.query).strip()
    arxiv_terms = plan.get("arxiv_terms") if isinstance(plan.get("arxiv_terms"), list) else None
    criteria = plan.get("criteria") if isinstance(plan.get("criteria"), list) else [req.query]

    # Fetch wider candidate pool so strict relevance gate can discard off-topic hits cleanly
    wide_req = req.model_copy(update={"limit": min(max(req.limit * 2, 30), 200)})

    async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
        tasks = []
        if "openalex" in req.sources:
            tasks.append(search_openalex(client, wide_req, clean_q))
        if "semanticscholar" in req.sources:
            tasks.append(search_semantic_scholar(client, wide_req, clean_q))
        if "arxiv" in req.sources:
            tasks.append(search_arxiv(client, wide_req, arxiv_terms))
        if "pubmed" in req.sources:
            tasks.append(search_pubmed(client, wide_req, clean_q))
        if "crossref" in req.sources:
            tasks.append(search_crossref(client, wide_req))
        if "europepmc" in req.sources:
            tasks.append(search_europepmc(client, wide_req, clean_q))
        if "doaj" in req.sources:
            tasks.append(search_doaj(client, wide_req, clean_q))
        if "openaire" in req.sources:
            tasks.append(search_openaire(client, wide_req, clean_q))
        if "hal" in req.sources:
            tasks.append(search_hal(client, wide_req, clean_q))

        batches = await asyncio.gather(*tasks, return_exceptions=True)

    # Deduplicate by normalized DOI, then normalized title (catches preprints vs published)
    merged: dict[str, PaperOut] = {}
    title_index: dict[str, str] = {}
    for batch in batches:
        if isinstance(batch, Exception):
            continue
        for p in batch:
            norm_title = re.sub(r"[^a-z0-9]", "", p.title.lower())[:80]
            doi_key = f"doi:{p.doi}" if p.doi else None
            dedup_key = title_index.get(norm_title) or doi_key or f"title:{norm_title}"
            existing = merged.get(dedup_key)
            if not existing:
                if not p.pdf_url:
                    p.is_open_access = False
                merged[dedup_key] = p
                if norm_title:
                    title_index[norm_title] = dedup_key
            else:
                # Merge richer metadata
                if not existing.abstract and p.abstract:
                    existing.abstract = p.abstract
                if not existing.tldr and p.tldr:
                    existing.tldr = p.tldr
                if not existing.pdf_url and p.pdf_url:
                    existing.pdf_url = p.pdf_url
                    existing.is_open_access = True
                if not existing.doi and p.doi:
                    existing.doi = p.doi
                if (not existing.authors or any("reviewer" in a.lower() for a in existing.authors)) and p.authors:
                    existing.authors = p.authors
                if (not existing.venue or existing.venue == "Semantic Scholar") and p.venue:
                    existing.venue = p.venue
                if p.citation_count > existing.citation_count:
                    existing.citation_count = p.citation_count
                if p.influential_citation_count > existing.influential_citation_count:
                    existing.influential_citation_count = p.influential_citation_count
                if p.s2_id and not existing.s2_id:
                    existing.s2_id = p.s2_id
                if p.openalex_id and not existing.openalex_id:
                    existing.openalex_id = p.openalex_id
                if p.is_global_south:
                    existing.is_global_south = True
                existing.relevance_score = max(existing.relevance_score, p.relevance_score)

    # Filter out off-topic noise (e.g. solar astrophysics on microgrid/energy queries) & zero-keyword-hit nonsense
    q_lower = req.query.lower()
    is_energy_query = any(k in q_lower for k in ("microgrid", "photovoltaic", "forecasting", "power", "battery", "grid", "renewable", "solar energy"))
    astro_noise = ("solar flare", "heliosphere", "coronal", "neutrino", "magnetic cloud", "chromosphere", "photosphere", "sunspot", "solar wind", "solar cycle", "meridional flow", "dynamo")
    gs_terms = ("africa", "sub-saharan", "kenya", "nigeria", "ghana", "ethiopia", "tanzania", "uganda", "rwanda", "south africa", "zambia", "zimbabwe", "india", "bangladesh", "pakistan", "indonesia", "brazil", "developing countr", "global south")

    import html as _html
    content_terms = _extract_content_terms(req.query)
    candidates: list[PaperOut] = []
    any_term_hit = False
    for p in merged.values():
        if p.title:
            p.title = re.sub(r"<[^>]+>", " ", _html.unescape(p.title)).strip()
            p.title = re.sub(r"\s+", " ", p.title)
        if p.abstract:
            p.abstract = re.sub(r"<[^>]+>", " ", _html.unescape(p.abstract)).strip()
            p.abstract = re.sub(r"\s+", " ", p.abstract)
        text_l = f"{p.title} {p.abstract}".lower()
        if is_energy_query and any(bad in text_l for bad in astro_noise):
            continue
        if not p.is_global_south and any(gs in text_l for gs in gs_terms):
            p.is_global_south = True
        if content_terms and any(t in text_l for t in content_terms):
            any_term_hit = True
        if not (p.abstract or p.tldr):
            p.relevance_score = round(max(0.05, p.relevance_score - 0.14), 2)
        candidates.append(p)

    # Graceful empty state for nonsense/unmatched queries (never return unrelated fallback papers)
    if content_terms and not any_term_hit:
        return []

    if req.min_citations:
        candidates = [p for p in candidates if p.citation_count >= req.min_citations]
    if req.open_access_only:
        def _is_direct_pdf(u: str | None) -> bool:
            if not u:
                return False
            ul = u.lower()
            if "/doi/full/" in ul or "/article/am/" in ul:
                return False
            return ".pdf" in ul or "/pdf" in ul or "arxiv.org/pdf" in ul or "europepmc.org" in ul
        candidates = [p for p in candidates if p.is_open_access and _is_direct_pdf(p.pdf_url)]

    # Pre-sort by heuristic score before Stage 3 LLM Relevance Gate
    candidates.sort(key=lambda x: (x.relevance_score, 1 if (x.abstract or x.tldr) else 0, x.citation_count), reverse=True)
    candidates = await _llm_relevance_gate(req.query, [str(c) for c in criteria], candidates)

    if req.sort_by == "recent":
        ranked = sorted(candidates, key=lambda x: (x.year or 0, x.relevance_score), reverse=True)
    elif req.sort_by == "citations":
        ranked = sorted(candidates, key=lambda x: (x.citation_count, x.relevance_score), reverse=True)
    else:
        import math
        ranked = sorted(
            candidates,
            key=lambda x: (
                x.relevance_score
                + min(0.20, math.log10(max(1, x.citation_count)) * 0.045)
                + (0.04 if (x.year or 0) >= 2023 else 0.0)
                + (0.05 if (x.abstract or x.tldr) else 0.0),
                x.citation_count,
            ),
            reverse=True,
        )
    return ranked[: req.limit]


async def fetch_paper_citations(
    paper_id: str,
    direction: str = "citations",
    openalex_id: str | None = None,
    s2_id: str | None = None,
    doi: str | None = None,
    title: str | None = None,
    page: int = 1,
    per_page: int = 50,
) -> list[PaperOut]:
    """Fetch paginated forward (citations) or backward (references) papers via OpenAlex or Semantic Scholar."""
    async with httpx.AsyncClient(timeout=18.0, follow_redirects=True) as client:
        clean_doi = _normalize_doi(doi)
        if not openalex_id and clean_doi:
            try:
                lookup = await client.get(
                    f"https://api.openalex.org/works/https://doi.org/{clean_doi}",
                    params={"mailto": settings.polite_email},
                )
                if lookup.status_code == 200:
                    openalex_id = (lookup.json().get("id") or "").replace("https://openalex.org/", "")
            except Exception:
                pass
        if not openalex_id and not s2_id and title:
            try:
                lookup = await client.get(
                    "https://api.openalex.org/works",
                    params={"search": title[:160], "per-page": 1, "mailto": settings.polite_email},
                )
                if lookup.status_code == 200:
                    res = lookup.json().get("results") or []
                    if res:
                        openalex_id = (res[0].get("id") or "").replace("https://openalex.org/", "")
            except Exception:
                pass

        if openalex_id:
            clean_oa = openalex_id.replace("https://openalex.org/", "")
            filter_expr = f"cites:{clean_oa}" if direction == "citations" else f"cited_by:{clean_oa}"
            try:
                resp = await client.get(
                    "https://api.openalex.org/works",
                    params={
                        "filter": filter_expr,
                        "per-page": min(max(1, per_page), 100),
                        "page": max(1, page),
                        "sort": "cited_by_count:desc",
                        "mailto": settings.polite_email,
                    },
                )
                if resp.status_code == 200:
                    out: list[PaperOut] = []
                    for item in resp.json().get("results", []):
                        item_title = (item.get("title") or "").strip()
                        if not item_title:
                            continue
                        item_doi = _normalize_doi(item.get("doi"))
                        oa = item.get("id", "").replace("https://openalex.org/", "")
                        out.append(
                            PaperOut(
                                id=_paper_id_from_fields(item_doi, oa, None, None, item_title),
                                doi=item_doi,
                                openalex_id=oa,
                                title=item_title,
                                authors=[a.get("author", {}).get("display_name", "") for a in (item.get("authorships") or [])[:6]],
                                year=item.get("publication_year"),
                                venue=((item.get("primary_location") or {}).get("source") or {}).get("display_name", ""),
                                abstract=_reconstruct_openalex_abstract(item.get("abstract_inverted_index")),
                                url=f"https://doi.org/{item_doi}" if item_doi else item.get("id", ""),
                                pdf_url=(item.get("best_oa_location") or {}).get("pdf_url"),
                                is_open_access=bool((item.get("open_access") or {}).get("is_oa")),
                                citation_count=int(item.get("cited_by_count") or 0),
                                source_provider="openalex",
                                match_explanation=f"{'Cites' if direction == 'citations' else 'Cited by'} selected paper",
                            )
                        )
                    if out:
                        return out
            except Exception:
                pass

        if s2_id:
            endpoint = "citations" if direction == "citations" else "references"
            url = f"https://api.semanticscholar.org/graph/v1/paper/{s2_id}/{endpoint}"
            try:
                s2_headers = {"x-api-key": settings.semantic_scholar_api_key} if settings.semantic_scholar_api_key else {}
                resp = await client.get(
                    url,
                    params={
                        "offset": (max(1, page) - 1) * min(max(1, per_page), 100),
                        "limit": min(max(1, per_page), 100),
                        "fields": "paperId,externalIds,title,authors,year,venue,abstract,citationCount,isOpenAccess,openAccessPdf",
                    },
                    headers=s2_headers,
                )
                if resp.status_code == 200:
                    key = "citingPaper" if direction == "citations" else "citedPaper"
                    out = []
                    for row in resp.json().get("data", []):
                        item = row.get(key) or {}
                        item_title = (item.get("title") or "").strip()
                        if not item_title:
                            continue
                        ext = item.get("externalIds") or {}
                        item_doi = _normalize_doi(ext.get("DOI"))
                        oa_pdf = (item.get("openAccessPdf") or {}).get("url")
                        out.append(
                            PaperOut(
                                id=_paper_id_from_fields(item_doi, None, item.get("paperId"), ext.get("ArXiv"), item_title),
                                doi=item_doi,
                                s2_id=item.get("paperId"),
                                title=item_title,
                                authors=[a.get("name", "") for a in (item.get("authors") or [])[:6] if a.get("name")],
                                year=item.get("year"),
                                venue=(item.get("venue") or "").strip(),
                                abstract=(item.get("abstract") or "").strip(),
                                url=f"https://doi.org/{item_doi}" if item_doi else "",
                                pdf_url=oa_pdf,
                                is_open_access=bool(item.get("isOpenAccess") or oa_pdf),
                                citation_count=int(item.get("citationCount") or 0),
                                source_provider="semanticscholar",
                                match_explanation=f"{'Cites' if direction == 'citations' else 'Cited by'} selected paper",
                            )
                        )
                    return out
            except Exception:
                pass
    return []


async def ask_single_paper(payload: PaperAskRequest) -> dict[str, Any]:
    """Answer a question grounded in a specific paper's OA PDF (if reachable) or abstract/TLDR."""
    evidence_text = ""
    source_used = "Abstract & Metadata"
    pdf_candidate = (payload.pdf_url or "").strip()
    if "arxiv.org/abs/" in pdf_candidate:
        pdf_candidate = pdf_candidate.replace("arxiv.org/abs/", "arxiv.org/pdf/")

    if pdf_candidate:
        try:
            async with httpx.AsyncClient(timeout=18.0, follow_redirects=True) as client:
                resp = await client.get(
                    pdf_candidate,
                    headers={"User-Agent": "EvideloResearchOS/1.0", "Accept": "application/pdf,*/*"},
                )
                if resp.status_code == 200 and b"%PDF" in resp.content[:1024]:
                    reader = PdfReader(io.BytesIO(resp.content))
                    q_l = payload.question.lower()
                    is_broad = any(
                        k in q_l
                        for k in ("summarize", "summary", "overview", "main finding", "key finding", "objective", "what is this", "about", "conclusion", "methodology", "dataset")
                    )
                    q_terms = set(_extract_content_terms(payload.question))
                    total_pages = len(reader.pages)
                    scored_pages: list[tuple[float, int, str]] = []
                    for i, page in enumerate(reader.pages[:40], start=1):
                        txt = _clean_text(page.extract_text())
                        if txt:
                            hits = float(sum(1 for t in q_terms if t in txt.lower()))
                            if is_broad and (i <= 2 or i >= max(1, total_pages - 1)):
                                hits += 1.5
                            scored_pages.append((hits, i, txt))
                    scored_pages.sort(key=lambda x: (x[0], -x[1]), reverse=True)
                    top_pages = sorted(scored_pages[:7], key=lambda x: x[1])
                    if top_pages:
                        evidence_text = "\n\n".join(f"[Page {i}]: {txt[:1100]}" for _, i, txt in top_pages)
                        source_used = f"Open-Access PDF ({total_pages} pages, top {len(top_pages)} relevant)"
        except Exception:
            pass

    if not evidence_text:
        evidence_text = "\n".join(p for p in [payload.tldr, payload.abstract] if p).strip()

    if not evidence_text:
        return {
            "answer": "This paper does not provide an abstract or open-access PDF text via the index, so I cannot answer content-specific questions without risking fabrication.",
            "source_used": "Metadata only",
        }

    history_block = ""
    if payload.history:
        turns = []
        for h in payload.history[-4:]:
            q_p = (h.get("question") or "").strip()
            a_p = (h.get("answer") or "").strip()
            if q_p and a_p:
                turns.append(f"User: {q_p}\nAssistant: {a_p[:360]}")
        if turns:
            history_block = "Previous Conversation Turns:\n" + "\n---\n".join(turns) + "\n\n"

    prompt = (
        f"Paper Title: {payload.title}\n"
        f"{history_block}"
        f"Source Material ({source_used}):\n{evidence_text[:6800]}\n\n"
        f"User Question: {payload.question}\n\n"
        "RULES FOR 100% ACCURACY:\n"
        "1. Answer STRICTLY from the source material above. Never use outside/pretrained assumptions.\n"
        "2. Cite page numbers inline like (Page 2) when present.\n"
        "3. Include 1-2 brief verbatim supporting quotes from the source material.\n"
        "4. If the source material does not state a requested detail (e.g., sample size, dataset, p-value), explicitly state: 'Not stated in the available source text.'"
    )
    llm_answer = await generate_text(prompt, timeout=35.0)
    if not llm_answer:
        llm_answer = f"**Grounded Excerpt ({source_used}):**\n\n{evidence_text[:650]}"

    return {"answer": llm_answer, "source_used": source_used}
