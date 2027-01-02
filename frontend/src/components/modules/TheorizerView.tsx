"use client";

import React, { useEffect, useState } from "react";
import { Atom, ExternalLink, FileText, FlaskConical, Loader2, PenTool, Sparkles, Trash2, X } from "lucide-react";
import { MarkdownText } from "@/components/MarkdownText";
import { api } from "@/lib/api";
import { useWorkspace } from "@/context/WorkspaceContext";
import type { CitationItem, TheoryCard } from "@/lib/types";

export function TheorizerView() {
  const { activeProject, setActivePillar, setQueuedLibraryTab, refreshProjects, notify } = useWorkspace();
  const [topicFocus, setTopicFocus] = useState("");
  const [generating, setGenerating] = useState(false);
  const [theories, setTheories] = useState<TheoryCard[]>([]);
  const [activeCitation, setActiveCitation] = useState<CitationItem | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!activeProject) return;
    api.listTheories(activeProject.id).then(setTheories);
  }, [activeProject]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveCitation(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !topicFocus.trim()) return;
    setGenerating(true);
    try {
      const created = await api.generateTheories(activeProject.id, topicFocus.trim());
      setTheories((prev) => [...created, ...prev]);
      notify(`Generated ${created.length} evidence-grounded ${created.length === 1 ? "hypothesis" : "hypotheses"}`, "success");
    } catch {
      notify("Theory generation failed", "error");
    } finally {
      setGenerating(false);
    }
  };

  const handleDelete = async (id: string) => {
    await api.deleteTheory(id);
    setTheories((prev) => prev.filter((t) => t.id !== id));
    setConfirmDeleteId(null);
    notify("Removed hypothesis card", "info");
  };

  const handleSendToManuscript = async (t: TheoryCard) => {
    if (!activeProject) return;
    const s = t.structured;
    const snippet = [
      `## Proposed Hypothesis: ${t.title}`,
      `**Research Problem:** ${s.research_problem || ""}`,
      `**Proposed Explanation:** ${s.proposed_explanation || ""}`,
      `**Testable Predictions:** ${s.testable_predictions || ""}`,
      `**Proposed Methodology:** ${s.proposed_methodology || ""}`,
    ].join("\n\n");
    const nextDraft = `${(activeProject.draft_markdown || "").trim()}\n\n${snippet}\n`.trim();
    try {
      await api.updateProject(activeProject.id, { draft_markdown: nextDraft });
      await refreshProjects();
      notify("Added hypothesis blueprint to Manuscript", "success");
      setQueuedLibraryTab("write");
      setActivePillar("library");
    } catch {
      notify("Could not add to manuscript", "error");
    }
  };

  return (
    <div className="mx-auto max-w-6xl flex items-start gap-6">
      <div className="flex-1 min-w-0 space-y-5">
        <form
          onSubmit={handleGenerate}
          className="rounded-2xl border p-4 flex flex-col sm:flex-row gap-2"
          style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
        >
          <input
            value={topicFocus}
            onChange={(e) => setTopicFocus(e.target.value)}
            placeholder="Enter topic or contradiction to test..."
            className="flex-1 min-w-[220px] rounded-xl border px-3.5 py-2 text-sm outline-none"
            style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
          />
          <button
            type="submit"
            disabled={generating || !topicFocus.trim()}
            className="flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed"
            style={{
              backgroundColor: generating || !topicFocus.trim() ? "var(--bg-subtle)" : "var(--accent)",
              color: generating || !topicFocus.trim() ? "var(--text-muted)" : "#ffffff",
            }}
          >
            {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {generating ? "Synthesizing..." : "Generate Candidate Theories"}
          </button>
        </form>

        <div className="space-y-4">
          {theories.map((t) => {
            const s = (t.structured || t) as NonNullable<TheoryCard["structured"]>;
            const citations = s?.citations || [];
            const vars = s?.variables;
            const onCiteClick = (idx: number) => {
              const found = citations.find((c) => c.index === idx);
              if (found) setActiveCitation(found);
            };
            return (
              <div key={t.id} className="rounded-2xl border p-6 space-y-4" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
                <div className="flex flex-wrap items-start justify-between gap-2 border-b pb-3" style={{ borderColor: "var(--border-subtle)" }}>
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {s?.gap_type && (
                        <span className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold capitalize" style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-text)" }}>
                          {s.gap_type.replace(/_/g, " ")}
                        </span>
                      )}
                      <span className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold" style={{ backgroundColor: "var(--amber-soft)", color: "var(--amber)" }}>
                        {s?.status || "PROPOSED HYPOTHESIS — UNVALIDATED"}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <Atom className="h-4 w-4 shrink-0" style={{ color: "var(--accent-text)" }} />
                      <h3 className="font-serif-academic text-lg font-semibold leading-snug">{t.title}</h3>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleSendToManuscript(t)}
                      className="flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium"
                      style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                    >
                      <PenTool className="h-3.5 w-3.5" /> Send to Manuscript
                    </button>
                    {confirmDeleteId === t.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDelete(t.id)}
                          className="rounded-full px-2.5 py-1 text-[11px] font-semibold text-white"
                          style={{ backgroundColor: "var(--danger)" }}
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-full border px-2 py-1 text-[11px]"
                          style={{ borderColor: "var(--border-subtle)" }}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(t.id)}
                        className="p-1.5 rounded-lg opacity-70 hover:opacity-100"
                        style={{ color: "var(--danger)" }}
                        aria-label="Delete theory"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Experiment Variables Strip */}
                {vars && (vars.independent || vars.dependent || vars.controls) && (
                  <div className="grid gap-2 sm:grid-cols-3 text-xs">
                    {[
                      { k: "Independent Variable", v: vars.independent },
                      { k: "Dependent Outcome", v: vars.dependent },
                      { k: "Controls", v: vars.controls },
                    ].map((item) => (
                      <div key={item.k} className="rounded-xl border px-3 py-2" style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}>
                        <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--accent-text)" }}>
                          <FlaskConical className="h-3 w-3" /> {item.k}
                        </div>
                        <div className="mt-0.5 font-medium" style={{ color: "var(--text-primary)" }}>
                          {item.v || "—"}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid gap-3 md:grid-cols-2 text-xs">
                  {[
                    { label: "Research Problem & Gap", val: s?.research_problem },
                    { label: "Proposed Explanation", val: s?.proposed_explanation },
                    { label: "Supporting Evidence", val: s?.supporting_evidence },
                    { label: "Contradictory / Conflicting Evidence", val: s?.contradictory_evidence },
                    { label: "Testable Predictions", val: s?.testable_predictions },
                    { label: "Proposed Experimental Methodology", val: s?.proposed_methodology },
                    { label: "Required Data & Resources", val: s?.required_data },
                    { label: "Validation Strategy & Limitations", val: [s?.validation_strategy, s?.limitations].filter(Boolean).join(" — ") },
                  ].map((field) => (
                    <div key={field.label} className="rounded-xl p-3.5 space-y-1" style={{ backgroundColor: "var(--bg-subtle)" }}>
                      <div className="font-semibold">{field.label}</div>
                      <MarkdownText
                        content={field.val && String(field.val).trim() ? String(field.val) : "None identified in current evidence."}
                        className="text-xs leading-relaxed"
                        onCitationClick={citations.length > 0 ? onCiteClick : undefined}
                      />
                    </div>
                  ))}
                </div>

                {citations.length > 0 && (
                  <div className="border-t pt-3 space-y-2" style={{ borderColor: "var(--border-subtle)" }}>
                    <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                      Grounded Literature Sources (Click to inspect)
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {citations.map((c) => (
                        <button
                          key={c.index}
                          type="button"
                          onClick={() => setActiveCitation(c)}
                          className="flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium transition-colors hover:opacity-85 max-w-full"
                          style={{
                            backgroundColor: activeCitation?.index === c.index ? "var(--accent-soft)" : "var(--bg-subtle)",
                            borderColor: activeCitation?.index === c.index ? "var(--accent)" : "var(--border-subtle)",
                            color: activeCitation?.index === c.index ? "var(--accent-text)" : "var(--text-secondary)",
                          }}
                        >
                          <span className="font-mono-code font-semibold" style={{ color: "var(--accent-text)" }}>[{c.index}]</span>
                          <span className="truncate max-w-[240px]">{c.title}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {activeCitation && (
        <>
          <div className="fixed inset-x-0 top-16 bottom-0 z-40 bg-black/40 lg:hidden" onClick={() => setActiveCitation(null)} />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Hypothesis Source Evidence"
            className="fixed top-16 bottom-0 right-0 lg:inset-auto z-50 w-full max-w-sm lg:z-auto lg:w-80 lg:max-w-none shrink-0 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] overflow-y-auto flex flex-col border-l lg:border lg:rounded-2xl p-5 space-y-3 shadow-2xl lg:shadow-none"
            style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
          >
            <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: "var(--border-subtle)" }}>
              <span className="text-xs font-semibold" style={{ color: "var(--accent-text)" }}>
                Source Evidence [{activeCitation.index}]
              </span>
              <button onClick={() => setActiveCitation(null)} className="p-2 -mr-1" aria-label="Close source evidence">
                <X className="h-4 w-4" style={{ color: "var(--text-muted)" }} />
              </button>
            </div>
            <h4 className="font-serif-academic text-sm font-semibold">{activeCitation.title}</h4>
            <div className="text-xs" style={{ color: "var(--text-muted)" }}>
              {(activeCitation.authors || []).slice(0, 3).join(", ") || "Unknown author"} ({activeCitation.year || "n.d."})
            </div>
            <div className="rounded-xl p-3.5 text-xs leading-relaxed" style={{ backgroundColor: "var(--bg-subtle)", color: "var(--text-secondary)" }}>
              {activeCitation.excerpt}
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              {activeCitation.pdf_url && (
                <a
                  href={activeCitation.pdf_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium"
                  style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                >
                  <FileText className="h-3 w-3" /> PDF
                </a>
              )}
              {(activeCitation.doi || activeCitation.url) && (
                <a
                  href={activeCitation.doi ? `https://doi.org/${activeCitation.doi}` : activeCitation.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium hover:underline"
                  style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                >
                  Source <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </aside>
        </>
      )}
    </div>
  );
}
