"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSearch,
  FileText,
  Library,
  Loader2,
  PenTool,
  Plus,
  Search,
  Send,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { MarkdownText } from "@/components/MarkdownText";
import { API_BASE, api } from "@/lib/api";
import { useWorkspace } from "@/context/WorkspaceContext";
import type { LibraryItem, ResearchDocument } from "@/lib/types";

interface QaTurn {
  id: string;
  question: string;
  answer: string;
  evidence: { page_number: number; chunk_index: number; excerpt: string }[];
}

const DEFAULT_COLUMNS = [
  "Research Objective",
  "Methodology",
  "Datasets / Sample",
  "Key Findings",
  "Limitations",
];

const STARTER_QUESTIONS = [
  "Summarize the main objective and key findings",
  "What methodology and sample size were used?",
  "What datasets, metrics, or benchmarks are reported?",
  "What limitations or future work are noted?",
];

export function PdfAnalysisView() {
  const { activeProject, setActivePillar, setQueuedLibraryTab, refreshProjects, notify } = useWorkspace();
  const [docs, setDocs] = useState<ResearchDocument[]>([]);
  const [libraryOAPapers, setLibraryOAPapers] = useState<LibraryItem[]>([]);
  const [selectedDoc, setSelectedDoc] = useState<ResearchDocument | null>(null);
  const [tab, setTab] = useState<"qa" | "matrix">("qa");
  const [uploading, setUploading] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [showImportMenu, setShowImportMenu] = useState(false);

  // Reader state: Visual PDF vs Extracted Text + search
  const [showViewer, setShowViewer] = useState(true);
  const [readerMode, setReaderMode] = useState<"visual" | "text">("visual");
  const [viewerPage, setViewerPage] = useState(1);
  const [pages, setPages] = useState<{ page_number: number; text: string }[]>([]);
  const [loadingPages, setLoadingPages] = useState(false);
  const [textQuery, setTextQuery] = useState("");

  // Multi-turn Q&A per document
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [qaHistoryByDoc, setQaHistoryByDoc] = useState<Record<string, QaTurn[]>>({});
  const askSeqRef = useRef(0);

  // Compare Papers Matrix state
  const [selectedForMatrix, setSelectedForMatrix] = useState<string[]>([]);
  const [compareColumns, setCompareColumns] = useState<string[]>(DEFAULT_COLUMNS);
  const [newColumn, setNewColumn] = useState("");
  const [comparing, setComparing] = useState(false);
  const [matrix, setMatrix] = useState<{ columns: string[]; rows: { document_id: string; title: string; columns: Record<string, string> }[] } | null>(null);

  const load = async () => {
    if (!activeProject) return;
    const [list, lib] = await Promise.all([
      api.listDocuments(activeProject.id),
      api.listLibrary(activeProject.id).catch(() => []),
    ]);
    setDocs(list);
    setLibraryOAPapers(lib.filter((item) => Boolean(item.paper.pdf_url)));
    setSelectedDoc((curr) => (curr && list.some((d) => d.id === curr.id) ? curr : list[0] || null));
  };

  useEffect(() => {
    load();
  }, [activeProject]);

  useEffect(() => {
    if (!selectedDoc) {
      setPages([]);
      return;
    }
    setLoadingPages(true);
    setViewerPage(1);
    api
      .getDocumentPages(selectedDoc.id)
      .then(setPages)
      .catch(() => setPages([]))
      .finally(() => setLoadingPages(false));
    api
      .getPdfChat(selectedDoc.id)
      .then((savedTurns) => {
        if (savedTurns.length > 0) {
          setQaHistoryByDoc((prev) => ({ ...prev, [selectedDoc.id]: savedTurns }));
        }
      })
      .catch(() => {});
  }, [selectedDoc?.id]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length || !activeProject) return;
    setUploading(true);
    try {
      let lastDoc: ResearchDocument | null = null;
      for (const file of files) {
        lastDoc = await api.uploadPdf(activeProject.id, file);
      }
      await load();
      await refreshProjects();
      if (lastDoc) setSelectedDoc(lastDoc);
      notify(`Parsed ${files.length} PDF document${files.length > 1 ? "s" : ""}`, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "PDF upload failed", "error");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const handleLoadSamplePdf = async () => {
    if (!activeProject) return;
    setUploading(true);
    try {
      const doc = await api.createSamplePdf(activeProject.id);
      await load();
      await refreshProjects();
      setSelectedDoc(doc);
      notify("Loaded sample research paper PDF", "success");
    } catch {
      notify("Could not load sample PDF", "error");
    } finally {
      setUploading(false);
    }
  };

  const handleImportFromLibrary = async (item: LibraryItem) => {
    if (!activeProject || !item.paper.pdf_url) return;
    setImportingId(item.link_id);
    try {
      const doc = await api.importPdfFromUrl(activeProject.id, item.paper.title, item.paper.pdf_url);
      await load();
      await refreshProjects();
      setSelectedDoc(doc);
      setShowImportMenu(false);
      notify(`Imported "${doc.title.slice(0, 36)}..."`, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not import remote PDF", "error");
    } finally {
      setImportingId(null);
    }
  };

  const handleAsk = async (e?: React.FormEvent, overrideQ?: string) => {
    e?.preventDefault();
    const q = (overrideQ ?? question).trim();
    if (!selectedDoc || !q) return;
    const targetDocId = selectedDoc.id;
    const seq = ++askSeqRef.current;
    setAsking(true);
    if (!overrideQ) setQuestion("");
    try {
      const priorTurns = (qaHistoryByDoc[targetDocId] || []).map((t) => ({ question: t.question, answer: t.answer }));
      const res = await api.askDocument(targetDocId, q, priorTurns);
      if (seq === askSeqRef.current) {
        const turn: QaTurn = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          question: q,
          answer: res.answer,
          evidence: res.evidence || [],
        };
        setQaHistoryByDoc((prev) => {
          const nextList = [...(prev[targetDocId] || []), turn];
          api.savePdfChat(targetDocId, nextList).catch(() => {});
          return {
            ...prev,
            [targetDocId]: nextList,
          };
        });
        if (res.evidence?.[0]?.page_number) {
          setViewerPage(res.evidence[0].page_number);
        }
      }
    } catch (err) {
      if (seq === askSeqRef.current) {
        notify(err instanceof Error ? err.message : "Question failed", "error");
      }
    } finally {
      if (seq === askSeqRef.current) {
        setAsking(false);
      }
    }
  };

  const handleSendAnswerToManuscript = async (turn: QaTurn) => {
    if (!activeProject || !selectedDoc) return;
    const block = `### Notes from ${selectedDoc.title}\n**Question:** ${turn.question}\n\n${turn.answer}`;
    const nextDraft = `${(activeProject.draft_markdown || "").trim()}\n\n${block}\n`.trim();
    try {
      await api.updateProject(activeProject.id, { draft_markdown: nextDraft });
      await refreshProjects();
      notify("Added PDF insights to Manuscript", "success");
      setQueuedLibraryTab("write");
      setActivePillar("library");
    } catch {
      notify("Failed to send insights to Manuscript", "error");
    }
  };

  const handleCompare = async () => {
    const ids = selectedForMatrix.length > 0 ? selectedForMatrix : docs.slice(0, 4).map((d) => d.id);
    if (ids.length === 0) return;
    setComparing(true);
    try {
      const res = await api.compareDocuments(ids, compareColumns);
      setMatrix(res);
    } catch {
      notify("Comparison failed", "error");
    } finally {
      setComparing(false);
    }
  };

  const handleAddColumn = (e: React.FormEvent) => {
    e.preventDefault();
    const col = newColumn.trim();
    if (!col || compareColumns.includes(col)) return;
    setCompareColumns((prev) => [...prev, col]);
    setNewColumn("");
  };

  const exportMatrixCsv = () => {
    if (!matrix) return;
    const headers = ["Paper", ...matrix.columns];
    const escape = (v: string) => `"${String(v || "").replace(/"/g, '""')}"`;
    const rows = matrix.rows.map((r) => [r.title, ...matrix.columns.map((c) => r.columns[c] || "")].map(escape).join(","));
    const csv = [headers.map(escape).join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "paper_comparison_matrix.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDelete = async (id: string) => {
    await api.deleteDocument(id);
    if (selectedDoc?.id === id) setSelectedDoc(null);
    await load();
    await refreshProjects();
    notify("Deleted PDF document", "info");
  };

  const currentTurns = selectedDoc ? qaHistoryByDoc[selectedDoc.id] || [] : [];
  const activePageData = pages.find((p) => p.page_number === viewerPage) || pages[0];

  const matchingPages = useMemo(() => {
    const q = textQuery.trim().toLowerCase();
    if (!q) return [];
    return pages.filter((p) => p.text.toLowerCase().includes(q)).map((p) => p.page_number);
  }, [pages, textQuery]);

  const [pdfBlobUrl, setPdfBlobUrl] = useState<string>("");

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    if (!selectedDoc) {
      setPdfBlobUrl("");
      return;
    }
    api.getDocumentBlobUrl(selectedDoc.id).then((url) => {
      if (!active) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      if (url) {
        createdUrl = url;
        setPdfBlobUrl(url);
      } else {
        setPdfBlobUrl(`${API_BASE}/documents/file/${selectedDoc.id}`);
      }
    });
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [selectedDoc]);

  const pdfFileUrl = pdfBlobUrl ? `${pdfBlobUrl}#page=${viewerPage}&view=FitH` : "";

  return (
    <div className="space-y-5">
      {/* Step 1 & Mode Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4"
        style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setTab("qa")}
            className="flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium"
            style={{
              backgroundColor: tab === "qa" ? "var(--accent-soft)" : "var(--bg-subtle)",
              color: tab === "qa" ? "var(--accent-text)" : "var(--text-secondary)",
            }}
          >
            <FileSearch className="h-3.5 w-3.5" /> 1. Read & Ask PDF
          </button>
          <button
            onClick={() => setTab("matrix")}
            className="flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium"
            style={{
              backgroundColor: tab === "matrix" ? "var(--accent-soft)" : "var(--bg-subtle)",
              color: tab === "matrix" ? "var(--accent-text)" : "var(--text-secondary)",
            }}
          >
            <Table2 className="h-3.5 w-3.5" /> 2. Compare Papers ({docs.length})
          </button>
          {tab === "qa" && selectedDoc && (
            <button
              onClick={() => setShowViewer((v) => !v)}
              className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium"
              style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
            >
              {showViewer ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {showViewer ? "Hide Reader" : "Show Reader"}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 relative">
          {libraryOAPapers.length > 0 && (
            <button
              type="button"
              onClick={() => setShowImportMenu((s) => !s)}
              className="flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium"
              style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
            >
              <Library className="h-3.5 w-3.5" /> Import from Library ({libraryOAPapers.length})
            </button>
          )}
          {docs.length === 0 && (
            <button
              onClick={handleLoadSamplePdf}
              disabled={uploading}
              className="flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium"
              style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
            >
              <Sparkles className="h-3.5 w-3.5" /> Try Sample PDF
            </button>
          )}
          <label
            className="flex cursor-pointer items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-white"
            style={{ backgroundColor: "var(--accent)" }}
          >
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            {uploading ? "Reading PDF..." : "Upload Research PDF(s)"}
            <input type="file" accept=".pdf" multiple onChange={handleUpload} className="hidden" />
          </label>

          {showImportMenu && (
            <div
              className="absolute right-0 top-full z-50 mt-2 w-80 max-w-[90vw] rounded-xl border p-3 shadow-2xl space-y-2"
              style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-strong)" }}
            >
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>Import Open-Access PDFs</span>
                <button type="button" onClick={() => setShowImportMenu(false)} aria-label="Close import menu">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto space-y-1.5">
                {libraryOAPapers.map((item) => (
                  <div key={item.link_id} className="flex items-center justify-between gap-2 rounded-lg border p-2 text-xs" style={{ borderColor: "var(--border-subtle)" }}>
                    <span className="truncate font-medium">{item.paper.title}</span>
                    <button
                      type="button"
                      disabled={importingId === item.link_id}
                      onClick={() => handleImportFromLibrary(item)}
                      className="shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                      style={{ backgroundColor: "var(--accent)" }}
                    >
                      {importingId === item.link_id ? "..." : "Import"}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {tab === "qa" ? (
        <div className="space-y-4">
          {docs.length === 0 ? (
            <div className="rounded-2xl border p-12 text-center text-xs space-y-3" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)", color: "var(--text-muted)" }}>
              <FileSearch className="h-8 w-8 mx-auto" style={{ color: "var(--accent-text)" }} />
              <div className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>Upload or import an academic PDF</div>
              <p className="max-w-md mx-auto">Read the real PDF side-by-side, ask multi-turn questions in plain English, jump straight to supporting pages, and compare papers in a structured matrix.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  onClick={handleLoadSamplePdf}
                  className="flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-white"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  <Sparkles className="h-3.5 w-3.5" /> Load Sample Research PDF
                </button>
                {libraryOAPapers.length > 0 && (
                  <button
                    onClick={() => setShowImportMenu(true)}
                    className="flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-medium"
                    style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                  >
                    <Library className="h-3.5 w-3.5" /> Import from Library ({libraryOAPapers.length})
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Document Selector Pills */}
              <div className="flex flex-wrap items-center gap-2">
                {docs.map((d) => (
                  <div
                    key={d.id}
                    onClick={() => {
                      askSeqRef.current += 1;
                      setSelectedDoc(d);
                    }}
                    className="flex cursor-pointer items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      backgroundColor: selectedDoc?.id === d.id ? "var(--accent-soft)" : "var(--bg-surface)",
                      borderColor: selectedDoc?.id === d.id ? "var(--accent)" : "var(--border-subtle)",
                      color: selectedDoc?.id === d.id ? "var(--accent-text)" : "var(--text-primary)",
                    }}
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate max-w-[220px] font-medium">{d.title}</span>
                    <span className="text-[10px] opacity-70">({d.page_count}p)</span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(d.id);
                      }}
                      className="p-0.5 opacity-60 hover:opacity-100"
                      style={{ color: "var(--danger)" }}
                      aria-label="Delete PDF"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>

              {/* Dual-Mode Real PDF Reader + Sticky Multi-Turn Q&A Split Workspace */}
              <div className={`grid gap-5 items-start ${showViewer && selectedDoc ? "lg:grid-cols-12" : "grid-cols-1"}`}>
                {showViewer && selectedDoc && (
                  <div className="lg:col-span-6 rounded-2xl border flex flex-col overflow-hidden" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
                    {/* Reader Toolbar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2.5 text-xs" style={{ borderColor: "var(--border-subtle)" }}>
                      <div className="flex items-center gap-1 rounded-full p-0.5" style={{ backgroundColor: "var(--bg-subtle)" }}>
                        <button
                          type="button"
                          onClick={() => setReaderMode("visual")}
                          className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
                          style={{
                            backgroundColor: readerMode === "visual" ? "var(--bg-surface)" : "transparent",
                            color: readerMode === "visual" ? "var(--text-primary)" : "var(--text-muted)",
                          }}
                        >
                          <Eye className="h-3 w-3" /> Visual PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => setReaderMode("text")}
                          className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
                          style={{
                            backgroundColor: readerMode === "text" ? "var(--bg-surface)" : "transparent",
                            color: readerMode === "text" ? "var(--text-primary)" : "var(--text-muted)",
                          }}
                        >
                          <BookOpen className="h-3 w-3" /> Text & Search
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => setViewerPage((p) => Math.max(1, p - 1))}
                          disabled={viewerPage <= 1}
                          className="rounded border p-1 disabled:opacity-40"
                          style={{ borderColor: "var(--border-subtle)" }}
                          aria-label="Previous page"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <span className="font-mono-code text-[11px]" style={{ color: "var(--accent-text)" }}>
                          Page {viewerPage} / {selectedDoc.page_count || 1}
                        </span>
                        <button
                          onClick={() => setViewerPage((p) => Math.min(selectedDoc.page_count || 1, p + 1))}
                          disabled={viewerPage >= (selectedDoc.page_count || 1)}
                          className="rounded border p-1 disabled:opacity-40"
                          style={{ borderColor: "var(--border-subtle)" }}
                          aria-label="Next page"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                        <a
                          href={pdfFileUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium hover:underline"
                          style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                        >
                          Open PDF <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    </div>

                    {readerMode === "visual" ? (
                      <div className="relative bg-slate-900/5 dark:bg-black/20">
                        <object
                          key={`${selectedDoc.id}-${viewerPage}`}
                          data={pdfFileUrl}
                          type="application/pdf"
                          className="w-full h-[580px]"
                          aria-label={`PDF Viewer for ${selectedDoc.title}`}
                        >
                          <div className="p-8 text-center text-xs space-y-3" style={{ color: "var(--text-secondary)" }}>
                            <p>Inline PDF preview is unavailable in this browser pane.</p>
                            <div className="flex justify-center gap-2">
                              <button
                                type="button"
                                onClick={() => setReaderMode("text")}
                                className="rounded-full border px-3.5 py-1.5 font-medium"
                                style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                              >
                                Switch to Text & Search
                              </button>
                              <a
                                href={pdfFileUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 font-semibold text-white"
                                style={{ backgroundColor: "var(--accent)" }}
                              >
                                Open PDF <ExternalLink className="h-3 w-3" />
                              </a>
                            </div>
                          </div>
                        </object>
                      </div>
                    ) : (
                      <div className="flex flex-col">
                        <div className="flex items-center justify-between gap-2 border-b px-4 py-2 text-xs" style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}>
                          <div className="flex items-center gap-2 flex-1">
                            <Search className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--text-muted)" }} />
                            <input
                              value={textQuery}
                              onChange={(e) => setTextQuery(e.target.value)}
                              placeholder="Search inside document..."
                              className="w-full bg-transparent outline-none"
                            />
                          </div>
                          {textQuery.trim() && (
                            <div className="flex items-center gap-1 text-[11px]">
                              <span style={{ color: "var(--text-muted)" }}>Matches:</span>
                              {matchingPages.length === 0 ? (
                                <span>0</span>
                              ) : (
                                matchingPages.slice(0, 5).map((pg) => (
                                  <button
                                    key={pg}
                                    type="button"
                                    onClick={() => setViewerPage(pg)}
                                    className="rounded px-1.5 py-0.5 font-mono-code font-semibold"
                                    style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-text)" }}
                                  >
                                    p.{pg}
                                  </button>
                                ))
                              )}
                            </div>
                          )}
                        </div>
                        <div className="h-[530px] overflow-y-auto p-5 font-serif-academic text-sm leading-relaxed whitespace-pre-wrap" style={{ color: "var(--text-secondary)" }}>
                          {loadingPages ? (
                            <div className="flex justify-center py-16">
                              <Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--accent)" }} />
                            </div>
                          ) : activePageData ? (
                            activePageData.text.replace(/([A-Za-z])\s*\n\s*([a-z])/g, "$1$2")
                          ) : (
                            "No readable text extracted for this page."
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Sticky Right Multi-Turn Ask PDF Panel */}
                <div className={`${showViewer && selectedDoc ? "lg:col-span-6 lg:sticky lg:top-20" : ""} space-y-4`}>
                  <form
                    onSubmit={(e) => handleAsk(e)}
                    className="rounded-2xl border p-4 space-y-3"
                    style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span style={{ color: "var(--text-muted)" }}>
                        Ask about: <strong style={{ color: "var(--text-primary)" }}>{selectedDoc?.title || "Select a PDF"}</strong>
                      </span>
                      {currentTurns.length > 0 && (
                        <button
                          type="button"
                          onClick={() => selectedDoc && setQaHistoryByDoc((prev) => ({ ...prev, [selectedDoc.id]: [] }))}
                          className="text-[11px] hover:underline"
                          style={{ color: "var(--text-muted)" }}
                        >
                          Clear thread
                        </button>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        value={question}
                        onChange={(e) => setQuestion(e.target.value)}
                        disabled={!selectedDoc}
                        placeholder="Ask about methodology, datasets, results, or limitations..."
                        className="flex-1 rounded-xl border px-3.5 py-2 text-sm outline-none disabled:opacity-50"
                        style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
                      />
                      <button
                        type="submit"
                        disabled={!selectedDoc || asking || !question.trim()}
                        className="flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                        style={{ backgroundColor: "var(--accent)" }}
                      >
                        {asking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                        Ask
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {STARTER_QUESTIONS.map((sq) => (
                        <button
                          key={sq}
                          type="button"
                          disabled={!selectedDoc || asking}
                          onClick={() => handleAsk(undefined, sq)}
                          className="rounded-full border px-2.5 py-1 text-[11px] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-50"
                          style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
                        >
                          {sq}
                        </button>
                      ))}
                    </div>
                  </form>

                  {currentTurns.length > 0 && (
                    <div className="space-y-3 max-h-[480px] overflow-y-auto pr-1">
                      {[...currentTurns].reverse().map((turn) => (
                        <div key={turn.id} className="rounded-2xl border p-5 space-y-3" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
                          <div className="flex items-start justify-between gap-2 border-b pb-2" style={{ borderColor: "var(--border-subtle)" }}>
                            <div className="text-xs font-semibold" style={{ color: "var(--accent-text)" }}>
                              {turn.question}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleSendAnswerToManuscript(turn)}
                              className="shrink-0 flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
                              style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                            >
                              <PenTool className="h-3 w-3" /> Send to Manuscript
                            </button>
                          </div>

                          <MarkdownText content={turn.answer} />

                          {turn.evidence.length > 0 && (
                            <div className="border-t pt-3 space-y-1.5" style={{ borderColor: "var(--border-subtle)" }}>
                              <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                                Supporting Passages (Click to jump in Reader)
                              </div>
                              {turn.evidence.map((ev, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => {
                                    setShowViewer(true);
                                    setViewerPage(ev.page_number);
                                  }}
                                  className="w-full text-left rounded-xl p-2.5 text-xs transition-colors hover:bg-[var(--bg-hover)]"
                                  style={{ backgroundColor: "var(--bg-subtle)" }}
                                >
                                  <span className="mr-2 font-mono-code font-semibold" style={{ color: "var(--accent-text)" }}>
                                    Page {ev.page_number} →
                                  </span>
                                  <span style={{ color: "var(--text-secondary)" }}>{ev.excerpt}</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      ) : (
        /* Step 2: Customizable Elicit-Style Paper Comparison Matrix */
        <div className="rounded-2xl border p-5 space-y-4" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs font-semibold">Structured Paper Comparison Matrix</div>
              <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                Select PDFs and customize extraction columns, then click Build Comparison Table.
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {docs.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedForMatrix(selectedForMatrix.length === docs.length ? [] : docs.map((d) => d.id))
                  }
                  className="rounded-full border px-3 py-1.5 text-xs font-medium"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  {selectedForMatrix.length === docs.length ? "Clear Selection" : "Select All"}
                </button>
              )}
              {matrix && (
                <button
                  onClick={exportMatrixCsv}
                  className="flex items-center gap-1.5 rounded-full border px-3.5 py-2 text-xs font-medium"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  <Download className="h-3.5 w-3.5" /> Export CSV
                </button>
              )}
              <button
                onClick={handleCompare}
                disabled={docs.length === 0 || comparing}
                className="flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                style={{ backgroundColor: "var(--accent)" }}
              >
                {comparing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Table2 className="h-4 w-4" />}
                {comparing ? "Extracting..." : "Build Comparison Table"}
              </button>
            </div>
          </div>

          {/* Paper Selector Chips */}
          <div className="flex flex-wrap gap-2">
            {docs.map((d) => {
              const checked = selectedForMatrix.includes(d.id);
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() =>
                    setSelectedForMatrix((prev) => (checked ? prev.filter((x) => x !== d.id) : [...prev, d.id]))
                  }
                  className="flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors"
                  style={{
                    backgroundColor: checked ? "var(--accent-soft)" : "var(--bg-subtle)",
                    borderColor: checked ? "var(--accent)" : "var(--border-subtle)",
                    color: checked ? "var(--accent-text)" : "var(--text-secondary)",
                  }}
                >
                  {checked && <Check className="h-3 w-3" />}
                  {d.title}
                </button>
              );
            })}
          </div>

          {/* Custom Column Builder */}
          <div className="flex flex-wrap items-center gap-2 border-t pt-3" style={{ borderColor: "var(--border-subtle)" }}>
            <span className="text-[11px] font-semibold" style={{ color: "var(--text-muted)" }}>
              Columns:
            </span>
            {compareColumns.map((col) => (
              <span
                key={col}
                className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
                style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
              >
                {col}
                {compareColumns.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setCompareColumns((prev) => prev.filter((c) => c !== col))}
                    className="opacity-60 hover:opacity-100"
                    aria-label={`Remove column ${col}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </span>
            ))}
            <form onSubmit={handleAddColumn} className="inline-flex items-center gap-1">
              <input
                value={newColumn}
                onChange={(e) => setNewColumn(e.target.value)}
                placeholder="+ Add column (e.g. Sample Size)"
                className="rounded-full border px-2.5 py-0.5 text-[11px] outline-none w-44"
                style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
              />
              <button
                type="submit"
                disabled={!newColumn.trim()}
                className="rounded-full border p-1 disabled:opacity-40"
                style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                aria-label="Add column"
              >
                <Plus className="h-3 w-3" />
              </button>
            </form>
          </div>

          {matrix && (
            <div className="overflow-x-auto rounded-xl border" style={{ borderColor: "var(--border-subtle)" }}>
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b" style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}>
                    <th className="p-2.5 text-left font-semibold">Paper</th>
                    {matrix.columns.map((c) => (
                      <th key={c} className="p-2.5 text-left font-semibold">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {matrix.rows.map((r) => (
                    <tr key={r.document_id}>
                      <td className="p-2.5 font-semibold align-top min-w-[180px]">
                        <button
                          type="button"
                          onClick={() => {
                            const found = docs.find((d) => d.id === r.document_id);
                            if (found) {
                              setSelectedDoc(found);
                              setTab("qa");
                            }
                          }}
                          className="text-left hover:underline"
                          style={{ color: "var(--accent-text)" }}
                        >
                          {r.title}
                        </button>
                      </td>
                      {matrix.columns.map((c) => (
                        <td key={c} className="p-2.5 align-top min-w-[150px]" style={{ color: "var(--text-secondary)" }}>
                          {r.columns[c] || "Not reported"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
