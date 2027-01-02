import type {
  Dataset,
  LibraryItem,
  LiteratureReview,
  Paper,
  PdfQaTurn,
  Project,
  ResearchChat,
  ResearchDocument,
  TheoryCard,
} from "./types";

const DB_NAME = "aetheris_research_db";
const DB_VERSION = 2;

export interface StoredDocument extends ResearchDocument {
  pages: { page_number: number; text: string }[];
  chunks: { page_number: number; chunk_index: number; content: string; embedding?: number[] }[];
  blob?: Blob;
}

export interface StoredDataset extends Dataset {
  csv_text: string;
}

interface StoredLibraryRow extends LibraryItem {
  project_id: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available in this environment."));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("projects")) {
        db.createObjectStore("projects", { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains("library")) {
        const s = db.createObjectStore("library", { keyPath: "link_id" });
        s.createIndex("project_id", "project_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("reviews")) {
        const s = db.createObjectStore("reviews", { keyPath: "id" });
        s.createIndex("project_id", "project_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("theories")) {
        const s = db.createObjectStore("theories", { keyPath: "id" });
        s.createIndex("project_id", "project_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("documents")) {
        const s = db.createObjectStore("documents", { keyPath: "id" });
        s.createIndex("project_id", "project_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("datasets")) {
        const s = db.createObjectStore("datasets", { keyPath: "id" });
        s.createIndex("project_id", "project_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("chats")) {
        const s = db.createObjectStore("chats", { keyPath: "id" });
        s.createIndex("project_id", "project_id", { unique: false });
      }
      if (!db.objectStoreNames.contains("pdf_chats")) {
        db.createObjectStore("pdf_chats", { keyPath: "doc_id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAllFromStore<T>(storeName: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

async function getByIndex<T>(storeName: string, indexName: string, value: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const idx = tx.objectStore(storeName).index(indexName);
    const req = idx.getAll(value);
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

async function getOne<T>(storeName: string, key: string): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function putOne<T>(storeName: string, item: T): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deleteOne(storeName: string, key: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function syncProjectCounts(projectId: string): Promise<void> {
  const proj = await getOne<Project>("projects", projectId);
  if (!proj) return;
  const [libs, docs, dss, revs] = await Promise.all([
    getByIndex<StoredLibraryRow>("library", "project_id", projectId),
    getByIndex<StoredDocument>("documents", "project_id", projectId),
    getByIndex<StoredDataset>("datasets", "project_id", projectId),
    getByIndex<LiteratureReview>("reviews", "project_id", projectId),
  ]);
  await putOne<Project>("projects", {
    ...proj,
    paper_count: libs.length,
    document_count: docs.length,
    dataset_count: dss.length,
    review_count: revs.length,
    updated_at: nowIso(),
  });
}

let initStarterPromise: Promise<Project[]> | null = null;

export const browserStore = {
  // ── Projects ───────────────────────────────────────────────────────────────
  async listProjects(): Promise<Project[]> {
    if (initStarterPromise) return initStarterPromise;
    initStarterPromise = (async () => {
      let projects = await getAllFromStore<Project>("projects");
      // Auto-heal duplicate empty "General Research Workspace" rows if created concurrently earlier
      const starters = projects.filter((p) => p.title === "General Research Workspace");
      if (starters.length > 1) {
        starters.sort(
          (a, b) =>
            b.paper_count + b.document_count + b.dataset_count + b.review_count -
            (a.paper_count + a.document_count + a.dataset_count + a.review_count)
        );
        const keep = starters[0];
        const extras = starters.slice(1).filter(
          (p) => p.paper_count + p.document_count + p.dataset_count + p.review_count === 0
        );
        if (extras.length > 0) {
          await Promise.all(extras.map((x) => deleteOne("projects", x.id)));
          const extraIds = new Set(extras.map((x) => x.id));
          projects = projects.filter((p) => !extraIds.has(p.id) && p.id !== keep.id);
          projects.unshift(keep);
        }
      }
      if (projects.length === 0) {
        const ts = nowIso();
        const starter: Project = {
          id: makeId(),
          title: "General Research Workspace",
          description: "Personal research workspace stored privately in your browser.",
          discipline: "Interdisciplinary",
          research_questions: [],
          notes_markdown: "",
          draft_markdown: "",
          paper_count: 0,
          document_count: 0,
          dataset_count: 0,
          review_count: 0,
          created_at: ts,
          updated_at: ts,
        };
        await putOne("projects", starter);
        projects = [starter];
      }
      return projects.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    })();
    try {
      return await initStarterPromise;
    } finally {
      initStarterPromise = null;
    }
  },

  async createProject(data: {
    title: string;
    description: string;
    discipline: string;
    research_questions: string[];
  }): Promise<Project> {
    const ts = nowIso();
    const proj: Project = {
      id: makeId(),
      title: data.title,
      description: data.description || "",
      discipline: data.discipline || "Interdisciplinary",
      research_questions: data.research_questions || [],
      notes_markdown: "",
      draft_markdown: "",
      paper_count: 0,
      document_count: 0,
      dataset_count: 0,
      review_count: 0,
      created_at: ts,
      updated_at: ts,
    };
    await putOne("projects", proj);
    return proj;
  },

  async updateProject(id: string, data: Partial<Project>): Promise<Project> {
    const existing = await getOne<Project>("projects", id);
    if (!existing) throw new Error("Project not found in browser storage.");
    const updated: Project = {
      ...existing,
      ...data,
      id: existing.id,
      updated_at: nowIso(),
    };
    await putOne("projects", updated);
    return updated;
  },

  async deleteProject(id: string): Promise<{ deleted: boolean }> {
    const [libs, docs, dss, revs, ths] = await Promise.all([
      getByIndex<StoredLibraryRow>("library", "project_id", id),
      getByIndex<StoredDocument>("documents", "project_id", id),
      getByIndex<StoredDataset>("datasets", "project_id", id),
      getByIndex<LiteratureReview>("reviews", "project_id", id),
      getByIndex<TheoryCard>("theories", "project_id", id),
    ]);
    await Promise.all([
      deleteOne("projects", id),
      ...libs.map((x) => deleteOne("library", x.link_id)),
      ...docs.map((x) => deleteOne("documents", x.id)),
      ...dss.map((x) => deleteOne("datasets", x.id)),
      ...revs.map((x) => deleteOne("reviews", x.id)),
      ...ths.map((x) => deleteOne("theories", x.id)),
    ]);
    return { deleted: true };
  },

  // ── Library ────────────────────────────────────────────────────────────────
  async listLibrary(projectId: string): Promise<LibraryItem[]> {
    const rows = await getByIndex<StoredLibraryRow>("library", "project_id", projectId);
    return rows.sort((a, b) => b.added_at.localeCompare(a.added_at));
  },

  async savePaper(projectId: string, paper: Paper, collectionName = "General"): Promise<{ saved: boolean; paper_id: string }> {
    const existing = await getByIndex<StoredLibraryRow>("library", "project_id", projectId);
    const normTitle = (paper.title || "").trim().toLowerCase();
    const dup = existing.find(
      (item) =>
        (paper.doi && item.paper.doi && item.paper.doi.toLowerCase() === paper.doi.toLowerCase()) ||
        (normTitle && item.paper.title.trim().toLowerCase() === normTitle)
    );
    if (dup) {
      return { saved: true, paper_id: dup.paper.id };
    }
    const row: StoredLibraryRow = {
      link_id: makeId(),
      project_id: projectId,
      collection_name: collectionName,
      tags: [],
      screening_status: "unscreened",
      screening_reason: "",
      notes: "",
      added_at: nowIso(),
      paper: { ...paper, id: paper.id || makeId() },
    };
    await putOne("library", row);
    await syncProjectCounts(projectId);
    return { saved: true, paper_id: row.paper.id };
  },

  async updateScreening(linkId: string, screening_status: string, screening_reason = ""): Promise<{ updated: boolean }> {
    const row = await getOne<StoredLibraryRow>("library", linkId);
    if (!row) return { updated: false };
    await putOne("library", {
      ...row,
      screening_status: screening_status as LibraryItem["screening_status"],
      screening_reason,
    });
    return { updated: true };
  },

  async removeLibraryItem(linkId: string): Promise<{ deleted: boolean }> {
    const row = await getOne<StoredLibraryRow>("library", linkId);
    await deleteOne("library", linkId);
    if (row?.project_id) await syncProjectCounts(row.project_id);
    return { deleted: true };
  },

  // ── Reviews & Theorizer ────────────────────────────────────────────────────
  async listReviews(projectId: string): Promise<LiteratureReview[]> {
    const rows = await getByIndex<LiteratureReview>("reviews", "project_id", projectId);
    return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  },

  async saveReview(review: LiteratureReview): Promise<LiteratureReview> {
    await putOne("reviews", review);
    await syncProjectCounts(review.project_id);
    return review;
  },

  async listTheories(projectId: string): Promise<TheoryCard[]> {
    const rows = await getByIndex<TheoryCard>("theories", "project_id", projectId);
    return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  },

  async saveTheories(theories: TheoryCard[]): Promise<void> {
    await Promise.all(theories.map((t) => putOne("theories", t)));
  },

  async deleteTheory(theoryId: string): Promise<{ deleted: boolean }> {
    await deleteOne("theories", theoryId);
    return { deleted: true };
  },

  // ── Documents (PDFs) ───────────────────────────────────────────────────────
  async listDocuments(projectId: string): Promise<ResearchDocument[]> {
    const rows = await getByIndex<StoredDocument>("documents", "project_id", projectId);
    return rows
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(({ pages: _p, chunks: _c, blob: _b, ...meta }) => meta);
  },

  async getDocument(docId: string): Promise<StoredDocument | undefined> {
    return getOne<StoredDocument>("documents", docId);
  },

  async saveDocument(doc: StoredDocument): Promise<void> {
    await putOne("documents", doc);
    await syncProjectCounts(doc.project_id);
  },

  async deleteDocument(docId: string): Promise<{ deleted: boolean }> {
    const doc = await getOne<StoredDocument>("documents", docId);
    await deleteOne("documents", docId);
    if (doc?.project_id) await syncProjectCounts(doc.project_id);
    return { deleted: true };
  },

  // ── Datasets ───────────────────────────────────────────────────────────────
  async listDatasets(projectId: string): Promise<Dataset[]> {
    const rows = await getByIndex<StoredDataset>("datasets", "project_id", projectId);
    return rows
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(({ csv_text: _c, ...meta }) => meta);
  },

  async getDataset(datasetId: string): Promise<StoredDataset | undefined> {
    return getOne<StoredDataset>("datasets", datasetId);
  },

  async saveDataset(ds: StoredDataset): Promise<void> {
    await putOne("datasets", ds);
    await syncProjectCounts(ds.project_id);
  },

  async deleteDataset(datasetId: string): Promise<{ deleted: boolean }> {
    const ds = await getOne<StoredDataset>("datasets", datasetId);
    await deleteOne("datasets", datasetId);
    if (ds?.project_id) await syncProjectCounts(ds.project_id);
    return { deleted: true };
  },

  // ── Research Chats (Sidebar History) ───────────────────────────────────────
  async listChats(): Promise<ResearchChat[]> {
    const rows = await getAllFromStore<ResearchChat>("chats");
    return rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  },

  async saveChat(chat: Omit<ResearchChat, "id" | "created_at" | "updated_at"> & { id?: string; created_at?: string }): Promise<ResearchChat> {
    const ts = nowIso();
    const existing = chat.id ? await getOne<ResearchChat>("chats", chat.id) : undefined;
    const saved: ResearchChat = {
      id: chat.id || makeId(),
      title: chat.title || chat.query.slice(0, 60) || "New Research Chat",
      project_id: chat.project_id ?? null,
      intent: chat.intent,
      query: chat.query,
      aiAnswer: chat.aiAnswer,
      papers: chat.papers,
      created_at: existing?.created_at || chat.created_at || ts,
      updated_at: ts,
    };
    await putOne("chats", saved);
    return saved;
  },

  async renameChat(chatId: string, title: string): Promise<void> {
    const existing = await getOne<ResearchChat>("chats", chatId);
    if (!existing) return;
    await putOne("chats", { ...existing, title: title.trim() || existing.title, updated_at: nowIso() });
  },

  async deleteChat(chatId: string): Promise<{ deleted: boolean }> {
    await deleteOne("chats", chatId);
    return { deleted: true };
  },

  async getPdfChat(docId: string): Promise<PdfQaTurn[]> {
    const row = await getOne<{ doc_id: string; turns: PdfQaTurn[] }>("pdf_chats", docId);
    return row?.turns || [];
  },

  async savePdfChat(docId: string, turns: PdfQaTurn[]): Promise<void> {
    await putOne("pdf_chats", { doc_id: docId, turns });
  },

  // ── Workspace Backup (Export / Import) ─────────────────────────────────────
  async exportWorkspaceJson(): Promise<string> {
    const [projects, library, reviews, theories, documents, datasets] = await Promise.all([
      getAllFromStore<Project>("projects"),
      getAllFromStore<StoredLibraryRow>("library"),
      getAllFromStore<LiteratureReview>("reviews"),
      getAllFromStore<TheoryCard>("theories"),
      getAllFromStore<StoredDocument>("documents"),
      getAllFromStore<StoredDataset>("datasets"),
    ]);
    // Omit heavy binary blobs in JSON export while keeping extracted pages/chunks & csv_text
    const portableDocs = documents.map(({ blob: _b, ...rest }) => rest);
    return JSON.stringify(
      {
        version: 1,
        exported_at: nowIso(),
        projects,
        library,
        reviews,
        theories,
        documents: portableDocs,
        datasets,
      },
      null,
      2
    );
  },

  async importWorkspaceJson(rawJson: string): Promise<{ projects: number; papers: number }> {
    const parsed = JSON.parse(rawJson);
    const projects: Project[] = Array.isArray(parsed.projects) ? parsed.projects : [];
    const library: StoredLibraryRow[] = Array.isArray(parsed.library) ? parsed.library : [];
    const reviews: LiteratureReview[] = Array.isArray(parsed.reviews) ? parsed.reviews : [];
    const theories: TheoryCard[] = Array.isArray(parsed.theories) ? parsed.theories : [];
    const documents: StoredDocument[] = Array.isArray(parsed.documents) ? parsed.documents : [];
    const datasets: StoredDataset[] = Array.isArray(parsed.datasets) ? parsed.datasets : [];

    await Promise.all([
      ...projects.map((p) => putOne("projects", p)),
      ...library.map((l) => putOne("library", l)),
      ...reviews.map((r) => putOne("reviews", r)),
      ...theories.map((t) => putOne("theories", t)),
      ...documents.map((d) => putOne("documents", d)),
      ...datasets.map((ds) => putOne("datasets", ds)),
    ]);
    return { projects: projects.length, papers: library.length };
  },
};
