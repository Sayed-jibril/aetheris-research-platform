import { browserStore, type StoredDocument } from "./storage";
import type {
  AIStatus,
  AutoDiscoveryReport,
  DataAnalysisResult,
  Dataset,
  GraphData,
  LibraryItem,
  LiteratureReview,
  Paper,
  PdfQaTurn,
  Project,
  ResearchChat,
  ResearchDocument,
  TheoryCard,
} from "./types";

const rawApi = process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000/api/v1";
const withProto = rawApi.startsWith("http") ? rawApi : `https://${rawApi}`;
export const API_BASE = withProto.endsWith("/api/v1")
  ? withProto
  : `${withProto.replace(/\/$/, "")}/api/v1`;

function base64ToBlob(b64: string, mime = "application/pdf"): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(text || `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<{ status: string; app: string; version: string }>("/health"),
  warmUp: () => {
    fetch(`${API_BASE}/health`).catch(() => {});
  },
  aiStatus: () => request<AIStatus>("/assistant/status"),

  assistantQuery: (
    project_id: string,
    prompt: string,
    mode = "auto",
    opts?: {
      sources?: string[];
      sort_by?: string;
      year_from?: number | null;
      year_to?: number | null;
      open_access_only?: boolean;
      global_south_only?: boolean;
      min_citations?: number | null;
      limit?: number;
    }
  ) =>
    request<{ detected_mode: string; answer: string; papers: Paper[] }>("/assistant/query", {
      method: "POST",
      body: JSON.stringify({ project_id, prompt, mode, ...(opts || {}) }),
    }),

  // ── Projects (Browser IndexedDB) ──────────────────────────────────────────
  listProjects: () => browserStore.listProjects(),
  createProject: (data: { title: string; description: string; discipline: string; research_questions: string[] }) =>
    browserStore.createProject(data),
  updateProject: (id: string, data: Partial<Project>) => browserStore.updateProject(id, data),
  deleteProject: (id: string) => browserStore.deleteProject(id),

  // ── PaperFinder & Library ─────────────────────────────────────────────────
  searchPapers: (payload: {
    query: string;
    sources: string[];
    sort_by?: string;
    year_from?: number | null;
    year_to?: number | null;
    open_access_only?: boolean;
    global_south_only?: boolean;
    min_citations?: number | null;
    limit?: number;
  }) => request<Paper[]>("/search/papers", { method: "POST", body: JSON.stringify(payload) }),

  askPaper: (payload: {
    question: string;
    title: string;
    abstract?: string;
    tldr?: string;
    doi?: string | null;
    pdf_url?: string | null;
    history?: { question: string; answer: string }[];
  }) =>
    request<{ answer: string; source_used: string }>("/search/papers/ask", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getCitations: (
    paperId: string,
    direction: "citations" | "references",
    openalexId?: string | null,
    s2Id?: string | null,
    doi?: string | null,
    title?: string | null,
    page = 1,
    perPage = 50
  ) => {
    const params = new URLSearchParams({
      paper_id: paperId,
      direction,
      page: String(page),
      per_page: String(perPage),
    });
    if (openalexId) params.set("openalex_id", openalexId);
    if (s2Id) params.set("s2_id", s2Id);
    if (doi) params.set("doi", doi);
    if (title) params.set("title", title);
    return request<Paper[]>(`/search/citations?${params.toString()}`);
  },

  savePaper: (project_id: string, paper: Paper, collection_name = "General") =>
    browserStore.savePaper(project_id, paper, collection_name),
  listLibrary: (projectId: string) => browserStore.listLibrary(projectId),
  updateScreening: (linkId: string, screening_status: string, screening_reason = "") =>
    browserStore.updateScreening(linkId, screening_status, screening_reason),
  removeLibraryItem: (linkId: string) => browserStore.removeLibraryItem(linkId),

  // ── Reviews & Theorizer (Stateless Backend + Browser IndexedDB) ───────────
  generateReview: async (payload: {
    project_id: string;
    query: string;
    include_project_papers?: boolean;
    max_papers?: number;
    mode?: string;
  }): Promise<LiteratureReview> => {
    const lib = payload.include_project_papers ? await browserStore.listLibrary(payload.project_id) : [];
    const res = await request<{
      id: string;
      query: string;
      report: LiteratureReview["report"];
      citations: LiteratureReview["citations"];
      extracted_matrix?: LiteratureReview["report"]["matrix"];
      steps: LiteratureReview["steps"];
      elapsed_seconds: number;
      created_at: string;
    }>("/stateless/reviews/generate", {
      method: "POST",
      body: JSON.stringify({
        query: payload.query,
        include_project_papers: payload.include_project_papers ?? true,
        project_papers: lib.map((item) => item.paper),
        max_papers: payload.max_papers ?? 12,
        mode: payload.mode ?? "balanced",
      }),
    });

    const review: LiteratureReview = {
      id: res.id,
      project_id: payload.project_id,
      query: res.query,
      report: {
        ...res.report,
        matrix: res.extracted_matrix || res.report?.matrix || [],
      },
      citations: res.citations,
      steps: res.steps,
      duration_seconds: res.elapsed_seconds,
      created_at: res.created_at,
    };
    return browserStore.saveReview(review);
  },

  listReviews: (projectId: string) => browserStore.listReviews(projectId),

  generateTheories: async (project_id: string, topic_focus: string): Promise<TheoryCard[]> => {
    const lib = await browserStore.listLibrary(project_id);
    const items = await request<Omit<TheoryCard, "project_id">[]>("/stateless/theorizer/generate", {
      method: "POST",
      body: JSON.stringify({
        topic_focus,
        project_papers: lib.map((x) => x.paper),
      }),
    });
    const cards: TheoryCard[] = items.map((item) => ({ ...item, project_id }));
    await browserStore.saveTheories(cards);
    return cards;
  },

  listTheories: (projectId: string) => browserStore.listTheories(projectId),
  deleteTheory: (theoryId: string) => browserStore.deleteTheory(theoryId),

  // ── Documents / PDFs (Stateless Backend + Browser IndexedDB) ──────────────
  uploadPdf: async (projectId: string, file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    const extracted = await request<
      Omit<StoredDocument, "project_id" | "blob"> & { chunk_count: number }
    >("/stateless/documents/extract", { method: "POST", body: fd });
    await browserStore.saveDocument({
      ...extracted,
      project_id: projectId,
      blob: file,
    });
    return { ...extracted, project_id: projectId };
  },

  listDocuments: (projectId: string) => browserStore.listDocuments(projectId),

  getDocumentPages: async (docId: string) => {
    const doc = await browserStore.getDocument(docId);
    return doc?.pages || [];
  },

  getDocumentBlobUrl: async (docId: string): Promise<string | null> => {
    const doc = await browserStore.getDocument(docId);
    if (!doc?.blob) return null;
    return URL.createObjectURL(doc.blob);
  },

  createSamplePdf: async (projectId: string): Promise<ResearchDocument> => {
    const existing = await browserStore.listDocuments(projectId);
    const found = existing.find((d) => d.filename === "sample_research_paper.pdf");
    if (found) return found;

    const res = await request<
      Omit<StoredDocument, "project_id" | "blob"> & { pdf_base64: string }
    >("/stateless/documents/sample", { method: "POST" });
    const { pdf_base64, ...rest } = res;
    const stored: StoredDocument = {
      ...rest,
      project_id: projectId,
      blob: base64ToBlob(pdf_base64),
    };
    await browserStore.saveDocument(stored);
    return {
      id: stored.id,
      project_id: stored.project_id,
      filename: stored.filename,
      title: stored.title,
      page_count: stored.page_count,
      parse_status: stored.parse_status,
      created_at: stored.created_at,
    };
  },

  importPdfFromUrl: async (project_id: string, title: string, pdf_url: string): Promise<ResearchDocument> => {
    const res = await request<
      Omit<StoredDocument, "project_id" | "blob"> & { pdf_base64: string }
    >("/stateless/documents/import-url", {
      method: "POST",
      body: JSON.stringify({ title, pdf_url }),
    });
    const { pdf_base64, ...rest } = res;
    const stored: StoredDocument = {
      ...rest,
      project_id,
      blob: base64ToBlob(pdf_base64),
    };
    await browserStore.saveDocument(stored);
    return {
      id: stored.id,
      project_id: stored.project_id,
      filename: stored.filename,
      title: stored.title,
      page_count: stored.page_count,
      parse_status: stored.parse_status,
      created_at: stored.created_at,
    };
  },

  askDocument: async (docId: string, question: string, history?: { question: string; answer: string }[]) => {
    const doc = await browserStore.getDocument(docId);
    if (!doc) throw new Error("Document not found in browser storage.");
    return request<{
      answer: string;
      evidence: { page_number: number; chunk_index: number; excerpt: string }[];
      grounded: boolean;
    }>("/stateless/documents/ask", {
      method: "POST",
      body: JSON.stringify({
        title: doc.title || doc.filename,
        question,
        chunks: doc.chunks,
        history: history || [],
      }),
    });
  },

  compareDocuments: async (document_ids: string[], columns?: string[]) => {
    const docs = (await Promise.all(document_ids.map((id) => browserStore.getDocument(id)))).filter(
      (d): d is StoredDocument => Boolean(d)
    );
    return request<{
      columns: string[];
      rows: { document_id: string; title: string; columns: Record<string, string> }[];
    }>("/stateless/documents/compare", {
      method: "POST",
      body: JSON.stringify({
        documents: docs.map((d) => ({
          id: d.id,
          title: d.title || d.filename,
          chunks: d.chunks,
        })),
        ...(columns ? { columns } : {}),
      }),
    });
  },

  deleteDocument: (docId: string) => browserStore.deleteDocument(docId),

  // ── Datasets & AutoDiscovery (Stateless Backend + Browser IndexedDB) ──────
  uploadDataset: async (projectId: string, file: File): Promise<Dataset> => {
    const fd = new FormData();
    fd.append("file", file);
    const res = await request<Omit<Dataset, "project_id"> & { csv_text: string }>(
      "/stateless/datasets/profile",
      { method: "POST", body: fd }
    );
    await browserStore.saveDataset({ ...res, project_id: projectId });
    return {
      id: res.id,
      project_id: projectId,
      name: res.name,
      file_format: res.file_format,
      row_count: res.row_count,
      column_count: res.column_count,
      profile: res.profile,
      created_at: res.created_at,
    };
  },

  createSampleDataset: async (projectId: string): Promise<Dataset> => {
    const existing = await browserStore.listDatasets(projectId);
    const found = existing.find((d) => d.name === "solar_microgrid_africa.csv");
    if (found) return found;

    const res = await request<Omit<Dataset, "project_id"> & { csv_text: string }>(
      "/stateless/datasets/sample",
      { method: "POST" }
    );
    await browserStore.saveDataset({ ...res, project_id: projectId });
    return {
      id: res.id,
      project_id: projectId,
      name: res.name,
      file_format: res.file_format,
      row_count: res.row_count,
      column_count: res.column_count,
      profile: res.profile,
      created_at: res.created_at,
    };
  },

  listDatasets: (projectId: string) => browserStore.listDatasets(projectId),
  deleteDataset: (datasetId: string) => browserStore.deleteDataset(datasetId),

  analyzeDataset: async (datasetId: string, prompt: string) => {
    const ds = await browserStore.getDataset(datasetId);
    if (!ds) throw new Error("Dataset not found in browser storage.");
    return request<DataAnalysisResult>("/stateless/datasets/analyze", {
      method: "POST",
      body: JSON.stringify({ csv_text: ds.csv_text, prompt }),
    });
  },

  runAutoDiscovery: async (datasetId: string, context: string, target_column?: string | null) => {
    const ds = await browserStore.getDataset(datasetId);
    if (!ds) throw new Error("Dataset not found in browser storage.");
    return request<AutoDiscoveryReport>("/stateless/datasets/autodiscovery", {
      method: "POST",
      body: JSON.stringify({
        csv_text: ds.csv_text,
        context,
        target_column: target_column || null,
      }),
    });
  },

  // ── Graphs ─────────────────────────────────────────────────────────────────
  getCitationGraph: async (projectId: string) => {
    const lib = await browserStore.listLibrary(projectId);
    return request<GraphData>("/graphs/build", {
      method: "POST",
      body: JSON.stringify({ papers: lib.map((item) => item.paper) }),
    });
  },

  buildCitationGraph: (papers?: Paper[], projectId?: string) =>
    request<GraphData>("/graphs/build", {
      method: "POST",
      body: JSON.stringify({ papers, project_id: projectId }),
    }),

  // ── Research Chats & PDF Q&A Persistence (Browser IndexedDB) ───────────────
  listChats: () => browserStore.listChats(),
  saveChat: (chat: Omit<ResearchChat, "id" | "created_at" | "updated_at"> & { id?: string; created_at?: string }) =>
    browserStore.saveChat(chat),
  renameChat: (chatId: string, title: string) => browserStore.renameChat(chatId, title),
  deleteChat: (chatId: string) => browserStore.deleteChat(chatId),
  getPdfChat: (docId: string) => browserStore.getPdfChat(docId),
  savePdfChat: (docId: string, turns: PdfQaTurn[]) => browserStore.savePdfChat(docId, turns),

  // ── Portable Workspace Backup ──────────────────────────────────────────────
  exportWorkspace: () => browserStore.exportWorkspaceJson(),
  importWorkspace: (rawJson: string) => browserStore.importWorkspaceJson(rawJson),
};
