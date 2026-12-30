import json
from typing import Any


def papers_to_bibtex(papers: list[dict[str, Any]]) -> str:
    entries = []
    for idx, p in enumerate(papers, start=1):
        authors = p.get("authors") or ["Unknown"]
        first_last = authors[0].split()[-1].lower() if authors[0] else "ref"
        year = p.get("year") or "nd"
        key = f"{first_last}{year}_{idx}"
        author_str = " and ".join(authors)
        lines = [
            f"@article{{{key},",
            f"  title = {{{p.get('title', '')}}},",
            f"  author = {{{author_str}}},",
            f"  year = {{{year}}},",
        ]
        if p.get("venue"):
            lines.append(f"  journal = {{{p['venue']}}},")
        if p.get("doi"):
            lines.append(f"  doi = {{{p['doi']}}},")
        if p.get("url"):
            lines.append(f"  url = {{{p['url']}}},")
        lines.append("}")
        entries.append("\n".join(lines))
    return "\n\n".join(entries)


def papers_to_ris(papers: list[dict[str, Any]]) -> str:
    blocks = []
    for p in papers:
        lines = ["TY  - JOUR", f"TI  - {p.get('title', '')}"]
        for a in p.get("authors") or []:
            lines.append(f"AU  - {a}")
        if p.get("year"):
            lines.append(f"PY  - {p['year']}")
        if p.get("venue"):
            lines.append(f"JO  - {p['venue']}")
        if p.get("doi"):
            lines.append(f"DO  - {p['doi']}")
        if p.get("url"):
            lines.append(f"UR  - {p['url']}")
        if p.get("abstract"):
            lines.append(f"AB  - {p['abstract']}")
        lines.append("ER  - ")
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks)


def review_to_markdown(query: str, report: dict[str, Any], citations: list[dict[str, Any]]) -> str:
    lines = [f"# Literature Review: {query}", ""]
    for section_key, label in [
        ("executive_summary", "Executive Summary"),
        ("background", "Background & Scope"),
        ("thematic_review", "Thematic Literature Synthesis"),
        ("agreements_and_disagreements", "Areas of Agreement & Contradiction"),
        ("research_gaps", "Identified Research Gaps"),
        ("limitations", "Limitations of Existing Studies"),
        ("future_directions", "Future Research Directions"),
    ]:
        val = report.get(section_key)
        if val:
            lines.extend([f"## {label}", "", str(val), ""])

    lines.extend(["## Verified References", ""])
    for c in citations:
        idx = c.get("index", "?")
        authors = ", ".join((c.get("authors") or [])[:3])
        year = c.get("year") or "n.d."
        doi = f" https://doi.org/{c['doi']}" if c.get("doi") else ""
        lines.append(f"[{idx}] {authors} ({year}). *{c.get('title', '')}*. {c.get('venue', '')}.{doi}")
    return "\n".join(lines)
