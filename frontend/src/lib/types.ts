export type PillarId = "discover" | "synthesize" | "analyze" | "library";

export interface Project {
  id: string;
  title: string;
  description: string;
  discipline: string;
  research_questions: string[];
  notes_markdown: string;
  draft_markdown: string;
  paper_count: number;
  document_count: number;
  dataset_count: number;
  review_count: number;
  created_at: string;
  updated_at: string;
}

export interface Paper {
  id: string;
  doi?: string | null;
  openalex_id?: string | null;
  s2_id?: string | null;
  arxiv_id?: string | null;
  title: string;
  authors: string[];
  year?: number | null;
  venue: string;
  abstract: string;
  tldr: string;
  url: string;
  pdf_url?: string | null;
  is_open_access: boolean;
  citation_count: number;
  influential_citation_count: number;
  source_provider: string;
  topics: string[];
  is_global_south: boolean;
  relevance_score?: number;
  match_explanation?: string;
}

export interface LibraryItem {
  link_id: string;
  collection_name: string;
  tags: string[];
  screening_status: "unscreened" | "included" | "excluded" | "maybe";
  screening_reason: string;
  notes: string;
  added_at: string;
  paper: Paper;
}

export interface CitationItem {
  index: number;
  id: string;
  title: string;
  authors: string[];
  year?: number | null;
  venue: string;
  doi?: string | null;
  url: string;
  pdf_url?: string | null;
  evidence_type: string;
  excerpt: string;
  verified: boolean;
}

export interface ReviewMatrixRow {
  index: number;
  id: string;
  title: string;
  year?: number | null;
  venue: string;
  methodology: string;
  dataset: string;
  key_findings: string;
  doi?: string | null;
  url?: string;
  pdf_url?: string | null;
  citation_count?: number;
}

export interface ReadingOrderItem {
  priority: number;
  index: number;
  title: string;
  year?: number | null;
  citation_count: number;
  rationale: string;
  doi?: string | null;
  url?: string;
  pdf_url?: string | null;
}

export interface LiteratureReview {
  id: string;
  project_id: string;
  query: string;
  report: {
    executive_summary?: string;
    background?: string;
    thematic_review?: string;
    agreements_and_disagreements?: string;
    research_gaps?: string;
    limitations?: string;
    future_directions?: string;
    matrix?: ReviewMatrixRow[];
    reading_order?: ReadingOrderItem[];
  };
  citations: CitationItem[];
  steps: { step: string; detail: string }[];
  duration_seconds: number;
  created_at: string;
}

export interface ResearchDocument {
  id: string;
  project_id: string;
  filename: string;
  title: string;
  page_count: number;
  parse_status: string;
  created_at: string;
}

export interface DatasetColumnProfile {
  name: string;
  dtype: string;
  missing: number;
  missing_pct: number;
  unique: number;
  mean?: number;
  std?: number;
  min?: number;
  max?: number;
}

export interface Dataset {
  id: string;
  project_id: string;
  name: string;
  file_format: string;
  row_count: number;
  column_count: number;
  profile: {
    row_count: number;
    column_count: number;
    duplicate_rows: number;
    numeric_columns: string[];
    categorical_columns: string[];
    columns: DatasetColumnProfile[];
    preview: Record<string, unknown>[];
  };
  created_at: string;
}

export interface ChartSpec {
  type: "bar" | "scatter" | "line";
  title: string;
  x: (string | number)[];
  y: number[];
  x_label: string;
  y_label: string;
}

export interface DataAnalysisResult {
  id?: string;
  prompt: string;
  code: string;
  explanation: string;
  stdout?: string;
  result: Record<string, unknown> | null;
  chart?: ChartSpec | null;
  error?: string | null;
}

export interface AutoDiscoveryExperiment {
  id: number;
  hypothesis: string;
  test_type: string;
  statistic: number;
  p_value: number;
  fdr_q_value: number;
  effect_size: number;
  n: number;
  direction: string;
  code: string;
  finding: string;
  belief_before: number;
  belief_after: number;
  surprisal: number;
  status: string;
}

export interface AutoDiscoveryReport {
  id?: string;
  context: string;
  total_tests_run: number;
  significant_fdr_count: number;
  caveat: string;
  experiments: AutoDiscoveryExperiment[];
}

export interface TheoryCard {
  id: string;
  source_type?: string;
  title: string;
  structured: {
    title?: string;
    gap_type?: string;
    status?: string;
    scientific_background?: string;
    research_problem?: string;
    supporting_evidence?: string;
    contradictory_evidence?: string;
    proposed_explanation?: string;
    testable_predictions?: string;
    proposed_methodology?: string;
    required_data?: string;
    limitations?: string;
    validation_strategy?: string;
    variables?: { independent?: string; dependent?: string; controls?: string };
    citations?: CitationItem[];
  };
  created_at: string;
}

export interface GraphNode {
  id: string;
  title: string;
  short_label: string;
  authors?: string[];
  year: number;
  citations: number;
  venue: string;
  abstract?: string;
  collection: string;
  topics: string[];
  doi?: string | null;
  url: string;
  pdf_url?: string | null;
  openalex_id?: string | null;
  s2_id?: string | null;
  is_global_south: boolean;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: {
    source: string;
    target: string;
    weight: number;
    shared_terms: string[];
  }[];
  prior_works?: GraphNode[];
  recent_works?: GraphNode[];
}

export interface AIStatus {
  available: boolean;
  base_url?: string;
  models: string[];
  active_llm?: string | null;
  active_embed?: string | null;
  error?: string;
}

export interface ResearchChat {
  id: string;
  title: string;
  project_id: string | null;
  intent: "ask" | "papers" | "review";
  query: string;
  aiAnswer: string;
  papers: Paper[];
  created_at: string;
  updated_at: string;
}

export interface PdfQaTurn {
  id: string;
  question: string;
  answer: string;
  evidence: { page_number: number; chunk_index: number; excerpt: string }[];
}
