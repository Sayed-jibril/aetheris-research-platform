"use client";

import React, { useEffect, useState } from "react";
import {
  Bold,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Heading1,
  Heading2,
  Library,
  List,
  PenTool,
  Plus,
  Save,
} from "lucide-react";
import { MarkdownText } from "@/components/MarkdownText";
import { ResearchLibraryView } from "@/components/modules/ResearchLibraryView";
import { api } from "@/lib/api";
import { useWorkspace } from "@/context/WorkspaceContext";
import type { LibraryItem } from "@/lib/types";

export function LibraryWriteHub() {
  const { activeProject, refreshProjects, notify, queuedLibraryTab, setQueuedLibraryTab } = useWorkspace();
  const [subTab, setSubTab] = useState<"library" | "write">("library");
  const [library, setLibrary] = useState<LibraryItem[]>([]);
  const [draft, setDraft] = useState("");
  const [previewMode, setPreviewMode] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selectedCite, setSelectedCite] = useState<LibraryItem | null>(null);

  useEffect(() => {
    if (queuedLibraryTab) {
      setSubTab(queuedLibraryTab);
      setQueuedLibraryTab(null);
    }
  }, [queuedLibraryTab, setQueuedLibraryTab]);

  useEffect(() => {
    if (!activeProject) return;
    setDraft(activeProject.draft_markdown || `# ${activeProject.title}\n\n## Introduction\n\n## Literature Review\n\n## Methodology\n`);
    api.listLibrary(activeProject.id).then(setLibrary);
  }, [activeProject]);

  const handleSave = async () => {
    if (!activeProject) return;
    setSaving(true);
    try {
      await api.updateProject(activeProject.id, { draft_markdown: draft });
      await refreshProjects();
      notify("Manuscript saved", "success");
    } catch {
      notify("Failed to save draft", "error");
    } finally {
      setSaving(false);
    }
  };

  const appendSnippet = (snippet: string) => {
    setDraft((prev) => (prev.endsWith("\n") || prev.endsWith(" ") ? prev + snippet : prev + " " + snippet));
  };

  const formatFirstAuthor = (author?: string) => {
    if (!author) return "Anon";
    const trimmed = author.trim();
    if (/(university|institute|organization|foundation|world health|committee|consortium|ministry|department)/i.test(trimmed)) {
      return trimmed;
    }
    if (trimmed.includes(",")) {
      return trimmed.split(",")[0].trim() || "Anon";
    }
    const parts = trimmed.split(/\s+/);
    const last = parts[parts.length - 1] || "";
    // PubMed / EuropePMC format: "Akyuz E" or "Saleh AA" -> surname is first token
    if (parts.length >= 2 && /^[A-Z]{1,3}$/.test(last)) {
      return parts[0];
    }
    return last || "Anon";
  };

  const insertCitation = (item: LibraryItem) => {
    const firstAuthor = formatFirstAuthor(item.paper.authors[0]);
    appendSnippet(`(${firstAuthor}, ${item.paper.year || "n.d."})`);
    notify(`Inserted (${firstAuthor}, ${item.paper.year || "n.d."})`, "info");
  };

  const appendReferencesSection = () => {
    const eligible = library.filter((item) => item.screening_status !== "excluded");
    if (eligible.length === 0) {
      notify("No non-excluded papers to add", "info");
      return;
    }
    const refs = eligible
      .map((item, idx) => {
        const rawAuthors = item.paper.authors;
        const authors =
          rawAuthors.length > 3
            ? `${rawAuthors.slice(0, 3).join(", ")}, et al.`
            : rawAuthors.join(", ") || "Unknown author";
        const venuePart = item.paper.venue ? ` ${item.paper.venue}.` : "";
        const linkPart = item.paper.doi
          ? ` https://doi.org/${item.paper.doi}`
          : item.paper.url
          ? ` ${item.paper.url}`
          : "";
        return `${idx + 1}. ${authors} (${item.paper.year || "n.d."}). *${item.paper.title}*.${venuePart}${linkPart}`;
      })
      .join("\n");
    setDraft((prev) => {
      // Replace only the ## References section (up to the next ## heading if any), preserving sections after it
      const refMatch = prev.match(/\n*## References\b[\s\S]*?(?=\n## |\s*$)/i);
      if (refMatch) {
        const idx = refMatch.index ?? prev.length;
        const before = prev.slice(0, idx).trim();
        const after = prev.slice(idx + refMatch[0].length).trim();
        return [before, `## References\n\n${refs}`, after].filter(Boolean).join("\n\n") + "\n";
      }
      return `${prev.trim()}\n\n## References\n\n${refs}\n`.trimStart();
    });
    notify("Updated formatted References list", "success");
  };

  const exportMd = () => {
    const blob = new Blob([draft], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "manuscript_draft.md";
    a.click();
    URL.revokeObjectURL(url);
  };

  const wordCount = draft.trim() ? draft.trim().split(/\s+/).length : 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex justify-center">
        <div className="inline-flex rounded-full border p-1" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
          <button
            onClick={() => setSubTab("library")}
            className="flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium transition-colors"
            style={{
              backgroundColor: subTab === "library" ? "var(--accent-soft)" : "transparent",
              color: subTab === "library" ? "var(--accent-text)" : "var(--text-muted)",
            }}
          >
            <Library className="h-3.5 w-3.5" /> Saved Papers ({library.length})
          </button>
          <button
            onClick={() => setSubTab("write")}
            className="flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium transition-colors"
            style={{
              backgroundColor: subTab === "write" ? "var(--accent-soft)" : "transparent",
              color: subTab === "write" ? "var(--accent-text)" : "var(--text-muted)",
            }}
          >
            <PenTool className="h-3.5 w-3.5" /> Write Manuscript
          </button>
        </div>
      </div>

      {subTab === "library" ? (
        <ResearchLibraryView />
      ) : (
        <div className="grid gap-6 lg:grid-cols-12 items-start">
          <div className="lg:col-span-8 flex flex-col rounded-2xl border overflow-hidden" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
            {/* Clean Formatting Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5" style={{ borderColor: "var(--border-subtle)" }}>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={previewMode}
                  onClick={() => setDraft((d) => `${d}\n# `)}
                  className="rounded p-1.5 hover:opacity-80 disabled:opacity-40 disabled:cursor-not-allowed"
                  title="Heading 1"
                  aria-label="Insert Heading 1"
                >
                  <Heading1 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={previewMode}
                  onClick={() => setDraft((d) => `${d}\n## `)}
                  className="rounded p-1.5 hover:opacity-80 disabled:opacity-40 disabled:cursor-not-allowed"
                  title="Heading 2"
                  aria-label="Insert Heading 2"
                >
                  <Heading2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={previewMode}
                  onClick={() => appendSnippet("**bold text**")}
                  className="rounded p-1.5 hover:opacity-80 disabled:opacity-40 disabled:cursor-not-allowed"
                  title="Bold"
                  aria-label="Insert Bold text"
                >
                  <Bold className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={previewMode}
                  onClick={() => setDraft((d) => `${d}\n- `)}
                  className="rounded p-1.5 hover:opacity-80 disabled:opacity-40 disabled:cursor-not-allowed"
                  title="Bullet list"
                  aria-label="Insert Bullet list"
                >
                  <List className="h-4 w-4" />
                </button>
                <span className="ml-2 rounded-full px-2.5 py-0.5 text-[11px]" style={{ backgroundColor: "var(--bg-subtle)", color: "var(--text-muted)" }}>
                  {wordCount} words
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setPreviewMode((p) => !p)}
                  className="flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium"
                  style={{
                    borderColor: previewMode ? "var(--accent)" : "var(--border-subtle)",
                    color: previewMode ? "var(--accent-text)" : "var(--text-secondary)",
                  }}
                >
                  {previewMode ? <PenTool className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  {previewMode ? "Edit Manuscript" : "Preview"}
                </button>
                <button
                  onClick={exportMd}
                  className="flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  <Download className="h-3.5 w-3.5" /> Export
                </button>
                <button
                  onClick={handleSave}
                  disabled={saving}
                  className="flex items-center gap-1 rounded-full px-3.5 py-1 text-xs font-semibold text-white"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  <Save className="h-3.5 w-3.5" /> {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </div>

            {previewMode ? (
              <div className="min-h-[460px] p-6">
                <MarkdownText content={draft} className="font-serif-academic" />
              </div>
            ) : (
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                className="min-h-[460px] w-full resize-none bg-transparent p-6 font-serif-academic text-sm leading-relaxed outline-none"
              />
            )}
          </div>

          {/* Right Citation Helper */}
          <aside className="lg:col-span-4 rounded-2xl border p-4 space-y-3" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                Cite Saved Papers ({library.length})
              </span>
              {library.length > 0 && (
                <button
                  onClick={appendReferencesSection}
                  className="text-[11px] font-medium hover:underline"
                  style={{ color: "var(--accent-text)" }}
                >
                  + Add References
                </button>
              )}
            </div>

            {library.length === 0 ? (
              <div className="py-8 text-center text-xs" style={{ color: "var(--text-muted)" }}>
                Save papers in Discover to cite them here.
              </div>
            ) : (
              <div className="space-y-2 max-h-[420px] overflow-y-auto">
                {library.map((item) => (
                  <div key={item.link_id} className="rounded-xl border p-3 space-y-1.5" style={{ borderColor: "var(--border-subtle)" }}>
                    <button
                      type="button"
                      onClick={() => setSelectedCite(selectedCite?.link_id === item.link_id ? null : item)}
                      className="flex w-full items-start justify-between gap-1.5 text-left text-xs font-semibold hover:underline"
                    >
                      <span className="line-clamp-2">{item.paper.title}</span>
                      {selectedCite?.link_id === item.link_id ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 mt-0.5 opacity-60" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 mt-0.5 opacity-60" />
                      )}
                    </button>
                    {selectedCite?.link_id === item.link_id && item.paper.abstract && (
                      <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                        {item.paper.abstract.slice(0, 220)}...
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
                      <span>
                        {formatFirstAuthor(item.paper.authors[0])}, {item.paper.year || "n.d."}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {item.paper.pdf_url && (
                          <a
                            href={item.paper.pdf_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[10px] font-medium"
                            style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                          >
                            <FileText className="h-2.5 w-2.5" /> PDF
                          </a>
                        )}
                        {(item.paper.doi || item.paper.url) && (
                          <a
                            href={item.paper.doi ? `https://doi.org/${item.paper.doi}` : item.paper.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[10px] font-medium hover:underline"
                            style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
                          >
                            Source <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        )}
                        <button
                          onClick={() => insertCitation(item)}
                          className="flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium"
                          style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-text)" }}
                        >
                          <Plus className="h-3 w-3" /> Cite
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
