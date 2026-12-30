"use client";

import React, { useEffect, useState } from "react";
import { Check, Download, ExternalLink, HelpCircle, ListChecks, Loader2, Search, X } from "lucide-react";
import { api } from "@/lib/api";
import { useWorkspace } from "@/context/WorkspaceContext";
import type { LibraryItem } from "@/lib/types";

export function SystematicReviewsView() {
  const { activeProject, notify } = useWorkspace();
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [searchText, setSearchText] = useState("");

  const load = async () => {
    if (!activeProject) return;
    setLoading(true);
    try {
      setItems(await api.listLibrary(activeProject.id));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [activeProject]);

  const toggleStatus = async (item: LibraryItem, status: "included" | "excluded" | "maybe") => {
    const next = item.screening_status === status ? "unscreened" : status;
    await api.updateScreening(item.link_id, next, next === "unscreened" ? "" : `Screened as ${next} by researcher`);
    await load();
    notify(next === "unscreened" ? "Reset study to unscreened" : `Marked study as ${next}`, "success");
  };

  const counts = {
    all: items.length,
    unscreened: items.filter((i) => i.screening_status === "unscreened").length,
    included: items.filter((i) => i.screening_status === "included").length,
    maybe: items.filter((i) => i.screening_status === "maybe").length,
    excluded: items.filter((i) => i.screening_status === "excluded").length,
  };

  const filtered = items.filter((i) => {
    const matchStatus = statusFilter === "all" || i.screening_status === statusFilter;
    const q = searchText.trim().toLowerCase();
    if (!q) return matchStatus;
    const hay = `${i.paper.title} ${i.paper.authors.join(" ")} ${i.paper.abstract || ""} ${i.paper.year || ""} ${i.paper.venue || ""}`.toLowerCase();
    return matchStatus && hay.includes(q);
  });

  const exportPrismaCsv = () => {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header = ["Title", "Authors", "Year", "Venue", "Status", "DOI", "URL"].map(esc).join(",");
    const rows = filtered.map((i) =>
      [i.paper.title, i.paper.authors.join("; "), i.paper.year || "", i.paper.venue, i.screening_status, i.paper.doi || "", i.paper.url].map(esc).join(",")
    );
    const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "prisma_screening.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Clickable PRISMA Status Filters */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          { id: "all", label: "Identified", val: counts.all, color: "var(--text-primary)" },
          { id: "unscreened", label: "Unscreened", val: counts.unscreened, color: "var(--text-muted)" },
          { id: "included", label: "Included", val: counts.included, color: "var(--accent-text)" },
          { id: "maybe", label: "Maybe / Conflict", val: counts.maybe, color: "var(--amber)" },
          { id: "excluded", label: "Excluded", val: counts.excluded, color: "var(--danger)" },
        ].map((c, idx) => (
          <button
            key={c.id}
            onClick={() => setStatusFilter(c.id)}
            className={`rounded-xl border p-4 text-left transition-colors ${idx === 4 ? "col-span-2 sm:col-span-1" : ""}`}
            style={{
              backgroundColor: statusFilter === c.id ? "var(--accent-soft)" : "var(--bg-surface)",
              borderColor: statusFilter === c.id ? "var(--accent)" : "var(--border-subtle)",
            }}
          >
            <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              {c.label}
            </div>
            <div className="mt-1 text-2xl font-semibold tabular-nums" style={{ color: c.color }}>
              {c.val}
            </div>
          </button>
        ))}
      </div>

      {/* Screening Table */}
      <div className="rounded-2xl border overflow-hidden" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
        <div className="border-b px-4 py-3 flex flex-wrap items-center justify-between gap-3" style={{ borderColor: "var(--border-subtle)" }}>
          <div className="flex items-center gap-2 text-xs font-semibold">
            <ListChecks className="h-4 w-4" style={{ color: "var(--accent-text)" }} />
            <span>PRISMA Title & Abstract Screening ({filtered.length})</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2 rounded-lg border px-2.5 py-1 text-xs" style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}>
              <Search className="h-3.5 w-3.5" style={{ color: "var(--text-muted)" }} />
              <input
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Filter studies..."
                className="bg-transparent outline-none w-36 sm:w-44"
              />
            </div>
            <button
              type="button"
              onClick={exportPrismaCsv}
              className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium"
              style={{ borderColor: "var(--border-subtle)" }}
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--accent)" }} />
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-xs" style={{ color: "var(--text-muted)" }}>
            {items.length === 0
              ? "Save papers in Discover to begin PRISMA systematic screening."
              : "No studies match the selected filter."}
          </div>
        ) : (
          <div className="divide-y" style={{ borderColor: "var(--border-subtle)" }}>
            {filtered.map((item) => (
              <div key={item.link_id} className="p-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between transition-colors hover:bg-[var(--bg-hover)]">
                <div className="space-y-1 max-w-3xl">
                  {item.paper.url || item.paper.doi ? (
                    <a
                      href={item.paper.doi ? `https://doi.org/${item.paper.doi}` : item.paper.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm font-semibold hover:underline"
                    >
                      {item.paper.title}
                      <ExternalLink className="inline-block ml-1 h-3 w-3 align-baseline opacity-60" />
                    </a>
                  ) : (
                    <div className="text-sm font-semibold">{item.paper.title}</div>
                  )}
                  <div className="text-xs" style={{ color: "var(--text-muted)" }}>
                    {item.paper.authors.length ? item.paper.authors.slice(0, 3).join(", ") : "Unknown author"} · {item.paper.year || "n.d."} · {item.paper.venue || "Scholarly Index"}
                  </div>
                  {item.paper.abstract && (
                    <p className="text-xs line-clamp-2" style={{ color: "var(--text-secondary)" }}>
                      {item.paper.abstract}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => toggleStatus(item, "included")}
                    className="flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium"
                    style={{
                      backgroundColor: item.screening_status === "included" ? "var(--accent-soft)" : "transparent",
                      borderColor: item.screening_status === "included" ? "var(--accent)" : "var(--border-subtle)",
                      color: item.screening_status === "included" ? "var(--accent-text)" : "var(--text-secondary)",
                    }}
                  >
                    <Check className="h-3.5 w-3.5" /> Include
                  </button>
                  <button
                    onClick={() => toggleStatus(item, "maybe")}
                    className="flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium"
                    style={{
                      backgroundColor: item.screening_status === "maybe" ? "var(--amber-soft)" : "transparent",
                      borderColor: item.screening_status === "maybe" ? "var(--amber)" : "var(--border-subtle)",
                      color: item.screening_status === "maybe" ? "var(--amber)" : "var(--text-secondary)",
                    }}
                  >
                    <HelpCircle className="h-3.5 w-3.5" /> Maybe
                  </button>
                  <button
                    onClick={() => toggleStatus(item, "excluded")}
                    className="flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium"
                    style={{
                      backgroundColor: item.screening_status === "excluded" ? "var(--danger-soft)" : "transparent",
                      borderColor: item.screening_status === "excluded" ? "var(--danger)" : "var(--border-subtle)",
                      color: item.screening_status === "excluded" ? "var(--danger)" : "var(--text-secondary)",
                    }}
                  >
                    <X className="h-3.5 w-3.5" /> Exclude
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
