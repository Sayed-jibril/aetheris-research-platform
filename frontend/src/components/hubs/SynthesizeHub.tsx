"use client";

import React, { useEffect, useState } from "react";
import {
  Atom,
  BookmarkPlus,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  ListChecks,
  Loader2,
  Microscope,
  PenTool,
  ShieldCheck,
  Sparkles,
  Table2,
  X,
  Zap,
} from "lucide-react";
import { MarkdownText } from "@/components/MarkdownText";
import { SystematicReviewsView } from "@/components/modules/SystematicReviewsView";
import { TheorizerView } from "@/components/modules/TheorizerView";
import { api } from "@/lib/api";
import { useWorkspace } from "@/context/WorkspaceContext";
import type { CitationItem, LiteratureReview } from "@/lib/types";

export function SynthesizeHub() {
  const { activeProject, refreshProjects, ensureWorkspaceForQuery, notify, queuedReviewQuery, setQueuedReviewQuery, setActivePillar, setQueuedLibraryTab } = useWorkspace();
  const [subTab, setSubTab] = useState<"review" | "screening" | "theories">("review");

  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("balanced");
  const [generating, setGenerating] = useState(false);
  const [reviews, setReviews] = useState<LiteratureReview[]>([]);
  const [activeReview, setActiveReview] = useState<LiteratureReview | null>(null);
  const [showSteps, setShowSteps] = useState(false);
  const [activeCitation, setActiveCitation] = useState<CitationItem | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveCitation(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (queuedReviewQuery) {
      setQuery(queuedReviewQuery);
      setSubTab("review");
      setQueuedReviewQuery("");
    }
  }, [queuedReviewQuery, setQueuedReviewQuery]);

  useEffect(() => {
    if (!activeProject) return;
    api.listReviews(activeProject.id).then((list) => {
      setReviews(list);
      if (list[0]) setActiveReview(list[0]);
    });
  }, [activeProject]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !query.trim()) return;
    setGenerating(true);
    try {
      const targetProj = await ensureWorkspaceForQuery(query.trim());
      const rev = await api.generateReview({
        project_id: targetProj?.id || activeProject.id,
        query: query.trim(),
        include_project_papers: true,
        max_papers: mode === "fast" ? 10 : mode === "deep" ? 60 : 25,
        mode,
      });
      setReviews((prev) => [rev, ...prev]);
      setActiveReview(rev);
      await refreshProjects();
      notify("Literature review generated with verified citations", "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to generate review", "error");
    } finally {
      setGenerating(false);
    }
  };

  const exportMarkdown = () => {
    if (!activeReview) return;
    const r = activeReview.report;
    const md = [
      `# Literature Review: ${activeReview.query}`,
      `## Executive Summary\n${r.executive_summary || ""}`,
      `## Background\n${r.background || ""}`,
      `## Thematic Synthesis\n${r.thematic_review || ""}`,
      `## Agreements & Contradictions\n${r.agreements_and_disagreements || ""}`,
      `## Research Gaps\n${r.research_gaps || ""}`,
      `## Limitations\n${r.limitations || ""}`,
      `## Future Directions\n${r.future_directions || ""}`,
      `## Verified References\n` +
        activeReview.citations.map((c) => `[${c.index}] ${c.authors.slice(0, 3).join(", ")} (${c.year || "n.d."}). ${c.title}. ${c.doi ? "https://doi.org/" + c.doi : c.url}`).join("\n"),
    ].join("\n\n");
    const blob = new Blob([md], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const slug = activeReview.query.toLowerCase().replace(/[^a-z0-9]+/g, "_").slice(0, 40).replace(/_+$/, "");
    a.download = `${slug || "literature_review"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Centered Sub-Pill Switcher */}
      <div className="flex flex-col items-center gap-2 text-center">
        <div className="inline-flex flex-wrap justify-center rounded-full border p-1" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
          {[
            { id: "review" as const, label: "Literature Review", icon: BookOpen },
            { id: "screening" as const, label: "Screen Studies (PRISMA)", icon: ListChecks },
            { id: "theories" as const, label: "Hypotheses & Gaps", icon: Atom },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id)}
                className="flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: subTab === t.id ? "var(--accent-soft)" : "transparent",
                  color: subTab === t.id ? "var(--accent-text)" : "var(--text-muted)",
                }}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {subTab === "screening" && <SystematicReviewsView />}
      {subTab === "theories" && <TheorizerView />}

      {subTab === "review" && (
        <div className="flex items-start gap-6">
          <div className="flex-1 min-w-0 space-y-5">
            <form
              onSubmit={handleGenerate}
              className="rounded-2xl border p-5 space-y-3"
              style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold">Research Question for Literature Review</span>
                <div className="flex items-center gap-1.5 text-xs">
                  {[
                    { id: "fast", label: "Quick (10)", icon: Zap },
                    { id: "balanced", label: "Balanced (25)", icon: Sparkles },
                    { id: "deep", label: "Deep (50+ papers)", icon: Microscope },
                  ].map((m) => {
                    const Icon = m.icon;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setMode(m.id)}
                        className="flex items-center gap-1 rounded-full px-3 py-1 font-medium"
                        style={{
                          backgroundColor: mode === m.id ? "var(--accent-soft)" : "var(--bg-subtle)",
                          color: mode === m.id ? "var(--accent-text)" : "var(--text-muted)",
                        }}
                      >
                        <Icon className="h-3 w-3" />
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Enter research question to synthesize..."
                  className="flex-1 rounded-xl border px-3.5 py-2.5 text-sm outline-none"
                  style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
                />
                <button
                  type="submit"
                  disabled={generating || !query.trim()}
                  className="flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-xs font-semibold text-white disabled:opacity-45 disabled:cursor-not-allowed"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookOpen className="h-4 w-4" />}
                  {generating ? "Writing..." : "Generate Report"}
                </button>
              </div>
            </form>

            {reviews.length > 1 && (
              <div className="flex flex-wrap items-center gap-2 pb-1">
                {Array.from(
                  reviews.reduce((map, rev) => {
                    const key = rev.query.trim().toLowerCase();
                    if (!map.has(key)) map.set(key, rev);
                    return map;
                  }, new Map<string, LiteratureReview>()).values()
                ).map((rev) => (
                  <button
                    key={rev.id}
                    onClick={() => setActiveReview(rev)}
                    className="max-w-full truncate rounded-full border px-3 py-1 text-xs font-medium"
                    style={{
                      backgroundColor: activeReview?.id === rev.id ? "var(--accent-soft)" : "var(--bg-surface)",
                      borderColor: activeReview?.id === rev.id ? "var(--accent)" : "var(--border-subtle)",
                      color: activeReview?.id === rev.id ? "var(--accent-text)" : "var(--text-secondary)",
                    }}
                  >
                    {rev.query.slice(0, 34)}... · {rev.citations.length} srcs
                  </button>
                ))}
              </div>
            )}

            {activeReview && (
              <div className="rounded-2xl border p-6 sm:p-8 space-y-6" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
                <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4" style={{ borderColor: "var(--border-subtle)" }}>
                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: "var(--accent-text)" }}>
                      <ShieldCheck className="h-4 w-4" />
                      <span>Verified Synthesis · {activeReview.citations.length} Real Sources</span>
                    </div>
                    <h2 className="font-serif-academic text-xl font-semibold leading-snug">{activeReview.query}</h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 max-w-full">
                    <button
                      type="button"
                      onClick={async () => {
                        if (!activeProject) return;
                        let added = 0;
                        for (const c of activeReview.citations) {
                          try {
                            await api.savePaper(activeProject.id, {
                              id: c.id,
                              title: c.title,
                              authors: c.authors,
                              year: c.year,
                              venue: c.venue,
                              doi: c.doi,
                              url: c.url,
                              abstract: c.excerpt,
                              tldr: "",
                              is_open_access: false,
                              citation_count: 0,
                              influential_citation_count: 0,
                              source_provider: "review",
                              topics: [],
                              is_global_south: false,
                              relevance_score: 0.9,
                              match_explanation: "From Literature Review",
                            }, "PRISMA");
                            added += 1;
                          } catch {
                            // ignore duplicates
                          }
                        }
                        await refreshProjects();
                        notify(`Added ${added} studies to PRISMA Screening`, "success");
                        setSubTab("screening");
                      }}
                      className="flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium"
                      style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                    >
                      <ListChecks className="h-3.5 w-3.5" /> Screen in PRISMA
                    </button>
                    <button
                      onClick={exportMarkdown}
                      className="flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <Download className="h-3.5 w-3.5" /> Export Markdown
                    </button>
                    <button
                      onClick={async () => {
                        if (!activeProject || !activeReview) return;
                        const snippet = [
                          `## Literature Review: ${activeReview.query}`,
                          activeReview.report.executive_summary || "",
                          activeReview.report.thematic_review || "",
                          activeReview.report.research_gaps ? `### Research Gaps\n${activeReview.report.research_gaps}` : "",
                        ]
                          .filter(Boolean)
                          .join("\n\n");
                        const nextDraft = `${(activeProject.draft_markdown || "").trim()}\n\n${snippet}\n`.trim();
                        await api.updateProject(activeProject.id, { draft_markdown: nextDraft });
                        await refreshProjects();
                        notify("Added Literature Review to Manuscript", "success");
                        setQueuedLibraryTab("write");
                        setActivePillar("library");
                      }}
                      className="flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium"
                      style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                    >
                      <PenTool className="h-3.5 w-3.5" /> Send to Manuscript
                    </button>
                  </div>
                </div>

                {/* Collapsible Steps */}
                <div className="rounded-xl border" style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}>
                  <button
                    type="button"
                    onClick={() => setShowSteps((s) => !s)}
                    className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-medium"
                  >
                    <span className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4" style={{ color: "var(--accent)" }} />
                      Completed in {activeReview.duration_seconds}s · View {activeReview.steps.length} verification steps
                    </span>
                    {showSteps ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  </button>
                  {showSteps && (
                    <div className="border-t px-4 py-3 space-y-1.5 text-xs" style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}>
                      {activeReview.steps.map((st, idx) => (
                        <div key={idx}>
                          <strong>{st.step}:</strong> {st.detail}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {[
                  { key: "executive_summary", title: "Executive Summary" },
                  { key: "background", title: "Introduction & Background" },
                  { key: "thematic_review", title: "Thematic Literature Synthesis" },
                  { key: "agreements_and_disagreements", title: "Agreements & Contradictions" },
                  { key: "research_gaps", title: "Identified Research Gaps" },
                  { key: "limitations", title: "Limitations" },
                  { key: "future_directions", title: "Future Directions" },
                ].map((sec) => {
                  const text = (activeReview.report as Record<string, string | undefined>)[sec.key];
                  if (!text) return null;
                  return (
                    <section key={sec.key} className="space-y-2">
                      <h3 className="font-serif-academic text-base font-semibold">{sec.title}</h3>
                      <MarkdownText
                        content={text}
                        onCitationClick={(idx) => {
                          const found = activeReview.citations.find((c) => c.index === idx);
                          if (found) setActiveCitation(found);
                        }}
                      />
                    </section>
                  );
                })}

                {/* Structured Evidence Matrix (Elicit / Asta Style) */}
                {activeReview.report.matrix && activeReview.report.matrix.length > 0 && (
                  <section className="space-y-2.5">
                    <div className="flex items-center gap-2">
                      <Table2 className="h-4 w-4" style={{ color: "var(--accent-text)" }} />
                      <h3 className="font-serif-academic text-base font-semibold">Structured Evidence Matrix</h3>
                    </div>
                    <div className="overflow-x-auto rounded-xl border" style={{ borderColor: "var(--border-subtle)" }}>
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="border-b text-left" style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}>
                            <th className="p-2.5 font-semibold">Study</th>
                            <th className="p-2.5 font-semibold">Methodology</th>
                            <th className="p-2.5 font-semibold">Dataset / Setting</th>
                            <th className="p-2.5 font-semibold">Key Findings</th>
                            <th className="p-2.5 font-semibold text-right">Links</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y" style={{ borderColor: "var(--border-subtle)" }}>
                          {activeReview.report.matrix.map((row) => (
                            <tr key={row.index}>
                              <td className="p-2.5 align-top min-w-[180px]">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const found = activeReview.citations.find((c) => c.index === row.index);
                                    if (found) setActiveCitation(found);
                                  }}
                                  className="text-left font-semibold hover:underline"
                                >
                                  <span className="mr-1 font-mono-code" style={{ color: "var(--accent-text)" }}>[{row.index}]</span>
                                  {row.title}
                                </button>
                                <div className="mt-0.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
                                  {row.year || "n.d."} · {row.venue}
                                </div>
                              </td>
                              <td className="p-2.5 align-top min-w-[150px]" style={{ color: "var(--text-secondary)" }}>{row.methodology}</td>
                              <td className="p-2.5 align-top min-w-[140px]" style={{ color: "var(--text-secondary)" }}>{row.dataset}</td>
                              <td className="p-2.5 align-top min-w-[200px]" style={{ color: "var(--text-secondary)" }}>{row.key_findings}</td>
                              <td className="p-2.5 align-top text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  {row.pdf_url && (
                                    <a href={row.pdf_url} target="_blank" rel="noreferrer" className="rounded border px-1.5 py-0.5 text-[10px] font-medium" style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}>
                                      PDF
                                    </a>
                                  )}
                                  {(row.doi || row.url) && (
                                    <a href={row.doi ? `https://doi.org/${row.doi}` : row.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-[11px] hover:underline" style={{ color: "var(--accent-text)" }}>
                                      Source <ExternalLink className="h-3 w-3" />
                                    </a>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}

                {/* Suggested Reading Order (Perplexity Style) */}
                {activeReview.report.reading_order && activeReview.report.reading_order.length > 0 && (
                  <section className="space-y-2.5">
                    <h3 className="font-serif-academic text-base font-semibold">Suggested Reading Order</h3>
                    <div className="overflow-x-auto rounded-xl border" style={{ borderColor: "var(--border-subtle)" }}>
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="border-b text-left" style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}>
                            <th className="p-2.5 font-semibold">#</th>
                            <th className="p-2.5 font-semibold">Paper</th>
                            <th className="p-2.5 font-semibold">Why Start Here</th>
                            <th className="p-2.5 font-semibold text-right">Citations</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y" style={{ borderColor: "var(--border-subtle)" }}>
                          {activeReview.report.reading_order.map((ro) => (
                            <tr key={ro.priority}>
                              <td className="p-2.5 font-mono-code font-semibold" style={{ color: "var(--accent-text)" }}>{ro.priority}</td>
                              <td className="p-2.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const found = activeReview.citations.find((c) => c.index === ro.index);
                                    if (found) setActiveCitation(found);
                                  }}
                                  className="text-left font-medium hover:underline"
                                >
                                  [{ro.index}] {ro.title}
                                </button>
                              </td>
                              <td className="p-2.5" style={{ color: "var(--text-secondary)" }}>{ro.rationale}</td>
                              <td className="p-2.5 text-right tabular-nums">{ro.citation_count.toLocaleString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}

                <div className="border-t pt-5 space-y-3" style={{ borderColor: "var(--border-subtle)" }}>
                  <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                    Verified References (Click any source to inspect exact excerpt)
                  </h3>
                  <div className="grid gap-2.5 md:grid-cols-2">
                    {activeReview.citations.map((c) => (
                      <button
                        key={c.index}
                        type="button"
                        onClick={() => setActiveCitation(c)}
                        className="rounded-xl border p-3.5 text-left text-xs transition-colors"
                        style={{
                          backgroundColor: activeCitation?.index === c.index ? "var(--accent-soft)" : "var(--bg-subtle)",
                          borderColor: activeCitation?.index === c.index ? "var(--accent)" : "var(--border-subtle)",
                        }}
                      >
                        <div className="font-semibold line-clamp-1">
                          <span className="mr-1.5 font-mono-code" style={{ color: "var(--accent-text)" }}>
                            [{c.index}]
                          </span>
                          {c.title}
                        </div>
                        <div className="mt-1 text-[11px]" style={{ color: "var(--text-muted)" }}>
                          {c.authors.slice(0, 2).join(", ")} · {c.year || "n.d."}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          {activeCitation && (
            <>
              <div className="fixed inset-x-0 top-16 bottom-0 z-40 bg-black/40 lg:hidden" onClick={() => setActiveCitation(null)} />
              <aside
                role="dialog"
                aria-modal="true"
                aria-label="Source Evidence"
                className="fixed top-16 bottom-0 right-0 lg:inset-auto z-50 w-full max-w-sm lg:z-auto lg:w-96 lg:max-w-none shrink-0 lg:sticky lg:top-20 lg:h-[calc(100vh-6rem)] overflow-y-auto flex flex-col border-l lg:border lg:rounded-2xl p-5 space-y-3 shadow-2xl lg:shadow-none"
                style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
              >
              <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: "var(--border-subtle)" }}>
                <span className="text-xs font-semibold" style={{ color: "var(--accent-text)" }}>
                  Source Evidence [{activeCitation.index}]
                </span>
                <button onClick={() => setActiveCitation(null)} className="p-2 -mr-1" aria-label="Close evidence">
                  <X className="h-4 w-4" style={{ color: "var(--text-muted)" }} />
                </button>
              </div>
              <h4 className="font-serif-academic text-sm font-semibold">{activeCitation.title}</h4>
              <div className="text-xs" style={{ color: "var(--text-muted)" }}>
                {activeCitation.authors.join(", ")} ({activeCitation.year || "n.d."})
              </div>
              <div className="rounded-xl p-3.5 text-xs leading-relaxed" style={{ backgroundColor: "var(--bg-subtle)", color: "var(--text-secondary)" }}>
                {activeCitation.excerpt}
              </div>
              {activeCitation.url && (
                <a
                  href={activeCitation.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
                  style={{ color: "var(--accent-text)" }}
                >
                  Open Original Paper <ExternalLink className="h-3 w-3" />
                </a>
              )}
              </aside>
            </>
          )}
        </div>
      )}
    </div>
  );
}
