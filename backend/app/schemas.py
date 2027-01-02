from datetime import datetime
from typing import Any
from pydantic import BaseModel, Field


class ProjectCreate(BaseModel):
    title: str = Field(..., min_length=2, max_length=255)
    description: str = ""
    discipline: str = "Interdisciplinary"
    research_questions: list[str] = []


class ProjectUpdate(BaseModel):
    title: str | None = None
    description: str | None = None
    discipline: str | None = None
    research_questions: list[str] | None = None
    notes_markdown: str | None = None
    draft_markdown: str | None = None


class ProjectOut(BaseModel):
    id: str
    title: str
    description: str
    discipline: str
    research_questions: list[str]
    notes_markdown: str
    draft_markdown: str
    paper_count: int = 0
    document_count: int = 0
    dataset_count: int = 0
    review_count: int = 0
    created_at: datetime
    updated_at: datetime


class PaperSearchRequest(BaseModel):
    query: str = Field(..., min_length=1)
    sources: list[str] = ["openalex", "semanticscholar", "arxiv", "pubmed", "crossref", "europepmc", "doaj", "openaire", "hal"]
    sort_by: str = "relevance"  # relevance, recent, citations
    year_from: int | None = None
    year_to: int | None = None
    open_access_only: bool = False
    global_south_only: bool = False
    min_citations: int | None = None
    limit: int = Field(default=25, ge=1, le=200)


class PaperAskRequest(BaseModel):
    question: str = Field(..., min_length=2)
    title: str
    abstract: str = ""
    tldr: str = ""
    doi: str | None = None
    pdf_url: str | None = None
    history: list[dict[str, str]] = []


class PaperOut(BaseModel):
    id: str
    doi: str | None = None
    openalex_id: str | None = None
    s2_id: str | None = None
    arxiv_id: str | None = None
    title: str
    authors: list[str] = []
    year: int | None = None
    venue: str = ""
    abstract: str = ""
    tldr: str = ""
    url: str = ""
    pdf_url: str | None = None
    is_open_access: bool = False
    citation_count: int = 0
    influential_citation_count: int = 0
    source_provider: str = "openalex"
    topics: list[str] = []
    is_global_south: bool = False
    relevance_score: float = 0.0
    match_explanation: str = ""


class SavePaperRequest(BaseModel):
    project_id: str
    paper: PaperOut
    collection_name: str = "General"
    tags: list[str] = []


class ScreeningUpdateRequest(BaseModel):
    screening_status: str  # unscreened, included, excluded, maybe
    screening_reason: str = ""


class ReviewGenerateRequest(BaseModel):
    project_id: str
    query: str = Field(..., min_length=3)
    include_project_papers: bool = True
    max_papers: int = Field(default=25, ge=3, le=100)
    mode: str = "balanced"  # fast, balanced, deep


class DocumentAskRequest(BaseModel):
    question: str = Field(..., min_length=2)


class DocumentCompareRequest(BaseModel):
    document_ids: list[str] = Field(..., min_length=1)
    columns: list[str] = [
        "Research Objective",
        "Methodology",
        "Datasets / Sample",
        "Key Findings",
        "Limitations",
    ]


class DatasetAnalyzeRequest(BaseModel):
    prompt: str = Field(..., min_length=2)


class AutoDiscoveryRequest(BaseModel):
    context: str = ""
    target_column: str | None = None
    max_hypotheses: int = Field(default=8, ge=3, le=20)


class TheorizerRequest(BaseModel):
    project_id: str
    topic_focus: str = ""


class AssistantQueryRequest(BaseModel):
    project_id: str
    prompt: str = Field(..., min_length=2)
    mode: str = "auto"  # auto, find_papers, literature_review, analyze_data, generate_theories
    sources: list[str] = ["openalex", "semanticscholar", "arxiv", "pubmed", "crossref", "europepmc", "doaj", "openaire", "hal"]
    sort_by: str = "relevance"
    year_from: int | None = None
    year_to: int | None = None
    open_access_only: bool = False
    global_south_only: bool = False
    min_citations: int | None = None
    limit: int = Field(default=25, ge=1, le=200)


class ExportRequest(BaseModel):
    project_id: str
    format: str = "bibtex"  # bibtex, ris, markdown, csv
    paper_ids: list[str] | None = None
    extra_data: dict[str, Any] | None = None
