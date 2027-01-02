"use client";

import React, { useEffect, useState } from "react";
import { Copy, Download, ExternalLink, FileText, Library, ListFilter, Loader2, Search, Trash2, X } from "lucide-react";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { API_BASE, api } from "@/lib/api";
import { useWorkspace } from "@/context/WorkspaceContext";
import type { LibraryItem } from "@/lib/types";

export function ResearchLibraryView() {
  const { activeProject, refreshProjects, notify } = useWorkspace();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterText, setFilterText] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const load = async () => {
    if (!activeProject) return;
    setLoading(true);
    try {
      const list = await api.listLibrary(activeProject.id);
      setItems(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [activeProject]);

  const handleRemove = async (linkId: string) => {
    await api.removeLibraryItem(linkId);
    await load();
    await refreshProjects();
    notify("Removed paper from library", "info");
  };

  const handleExport = async (format: "bibtex" | "ris") => {
    if (!activeProject) return;
    const text = items
      .map((item) => {
        const p = item.paper;
        const yr = p.year || "n.d.";
        const authors = p.authors || [];
        const doiUrl = p.doi ? `https://doi.org/${p.doi}` : p.url || "";
        if (format === "ris") {
          return `TY  - JOUR\nTI  - ${p.title}\n${authors.map((a) => `AU  - ${a}`).join("\n")}\nPY  - ${yr}\nJO  - ${p.venue || ""}\nDO  - ${p.doi || ""}\nUR  - ${doiUrl}\nER  - `;
        }
        const key = `${(authors[0] || "ref").split(" ").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "ref"}${yr}`;
        return `@article{${key},\n  title = {${p.title}},\n  author = {${authors.join(" and ")}},\n  year = {${yr}},\n  journal = {${p.venue || ""}},\n  doi = {${p.doi || ""}}\n}`;
      })
      .join("\n\n");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = format === "ris" ? "references.ris" : "references.bib";
    a.click();
    URL.revokeObjectURL(url);
    notify(`Exported ${format.toUpperCase()} references`, "success");
  };

  const filtered = items.filter((item) => {
    const q = filterText.trim().toLowerCase();
    const matchesText =
      !q ||
      item.paper.title.toLowerCase().includes(q) ||
      item.paper.authors.join(" ").toLowerCase().includes(q) ||
      item.paper.venue.toLowerCase().includes(q);
    const matchesStatus = statusFilter === "all" || item.screening_status === statusFilter;
    return matchesText && matchesStatus;
  });

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4"
        style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
      >
        <div className="flex flex-1 items-center gap-2 min-w-[220px]">
          <Search className="h-4 w-4" style={{ color: "var(--text-muted)" }} />
          <input
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filter saved papers..."
            className="w-full bg-transparent text-sm outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <CustomSelect
            value={statusFilter}
            onChange={setStatusFilter}
            ariaLabel="Filter by screening status"
            icon={<ListFilter className="h-3.5 w-3.5" style={{ color: "var(--text-muted)" }} />}
            options={[
              { value: "all", label: "All Statuses" },
              { value: "unscreened", label: "Unscreened" },
              { value: "included", label: "Included" },
              { value: "maybe", label: "Maybe" },
              { value: "excluded", label: "Excluded" },
            ]}
          />
          <button
            onClick={() => handleExport("bibtex")}
            className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <Download className="h-3.5 w-3.5" /> BibTeX
          </button>
          <button
            onClick={() => handleExport("ris")}
            className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <Download className="h-3.5 w-3.5" /> RIS
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--accent)" }} />
        </div>
      ) : filtered.length === 0 ? (
        <div
          className="flex flex-col items-center justify-center rounded-2xl border py-14 text-center space-y-2"
          style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
        >
          <Library className="h-8 w-8" style={{ color: "var(--text-muted)" }} />
          <div className="text-sm font-semibold">
            {items.length === 0 ? "No saved papers yet" : "No matching papers"}
          </div>
          <p className="max-w-md text-xs" style={{ color: "var(--text-muted)" }}>
            {items.length === 0
              ? "Use Discover to search OpenAlex, Semantic Scholar, arXiv, PubMed, and Crossref, then save papers to this workspace."
              : "Try clearing or broadening your search and status filters."}
          </p>
          {items.length > 0 && (
            <button
              onClick={() => {
                setFilterText("");
                setStatusFilter("all");
              }}
              className="flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium"
              style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
            >
              <X className="h-3.5 w-3.5" /> Clear Filters
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => (
            <div
              key={item.link_id}
              className="rounded-xl border p-4 flex flex-col gap-2 md:flex-row md:items-start md:justify-between"
              style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
            >
              <div className="space-y-1 flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="rounded px-1.5 py-0.5 font-medium" style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-text)" }}>
                    {item.collection_name}
                  </span>
                  <span className="rounded px-1.5 py-0.5 capitalize" style={{ backgroundColor: "var(--bg-subtle)", color: "var(--text-muted)" }}>
                    {item.screening_status}
                  </span>
                  {item.paper.year && <span className="font-semibold">{item.paper.year}</span>}
                  {item.paper.venue && <span style={{ color: "var(--text-muted)" }}>· {item.paper.venue}</span>}
                </div>
                {item.paper.doi || item.paper.url ? (
                  <a
                    href={item.paper.doi ? `https://doi.org/${item.paper.doi}` : item.paper.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-serif-academic text-sm font-semibold hover:underline"
                  >
                    {item.paper.title}
                    <ExternalLink className="inline-block ml-1 h-3 w-3 align-baseline opacity-60" />
                  </a>
                ) : (
                  <div className="font-serif-academic text-sm font-semibold">{item.paper.title}</div>
                )}
                <div className="text-xs" style={{ color: "var(--text-muted)" }}>
                  {item.paper.authors.length > 0
                    ? `${item.paper.authors.slice(0, 4).join(", ")}${item.paper.authors.length > 4 ? ", et al." : ""}`
                    : "Unknown author"}{" "}
                  · {item.paper.citation_count} {item.paper.citation_count === 1 ? "citation" : "citations"}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const auth = item.paper.authors.length ? item.paper.authors.slice(0, 3).join(", ") : "Unknown author";
                    const link = item.paper.doi ? `https://doi.org/${item.paper.doi}` : item.paper.url || "";
                    const apa = `${auth} (${item.paper.year || "n.d."}). ${item.paper.title}. ${item.paper.venue || "Scholarly Publication"}. ${link}`.trim();
                    navigator.clipboard.writeText(apa);
                    notify("Copied APA citation", "success");
                  }}
                  className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  <Copy className="h-3.5 w-3.5" /> Cite
                </button>
                {item.paper.pdf_url && (
                  <a
                    href={item.paper.pdf_url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs"
                    style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                  >
                    <FileText className="h-3.5 w-3.5" /> PDF
                  </a>
                )}
                {item.paper.url && (
                  <a
                    href={item.paper.url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Open source for ${item.paper.title}`}
                    className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
                <button
                  onClick={() => handleRemove(item.link_id)}
                  className="rounded-full border p-1.5 hover:opacity-80"
                  style={{ borderColor: "var(--border-subtle)", color: "var(--danger)" }}
                  title="Remove from library"
                  aria-label={`Remove ${item.paper.title}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
