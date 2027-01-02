"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  ArrowRight,
  BookmarkCheck,
  BookmarkPlus,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Flame,
  GitBranch,
  Globe,
  Hash,
  Info,
  Loader2,
  MessageSquareText,
  Network,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { MarkdownText } from "@/components/MarkdownText";
import { CitationMappingView } from "@/components/modules/CitationMappingView";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { DatabaseIcon, SCHOLARLY_DATABASES } from "@/components/ui/DatabaseIcon";
import { api } from "@/lib/api";
import { useWorkspace } from "@/context/WorkspaceContext";
import type { Paper } from "@/lib/types";

function formatAuthorsEtAl(authors: string[], max = 3): string {
  if (!authors.length) return "Unknown";
  if (authors.length <= max) return authors.join(", ");
  return `${authors.slice(0, max).join(", ")}, et al.`;
}

function formatCitation(p: Paper, style: "apa" | "ieee" | "harvard" | "bibtex" | "ris"): string {
  const authors = p.authors.length ? p.authors : ["Unknown"];
  const year = p.year || "n.d.";
  const doiUrl = p.doi ? `https://doi.org/${p.doi}` : p.url;
  if (style === "apa") {
    return `${formatAuthorsEtAl(authors, 3)} (${year}). ${p.title}. ${p.venue || "Scholarly Publication"}. ${doiUrl}`;
  }
  if (style === "ieee") {
    return `${formatAuthorsEtAl(authors, 3)}, "${p.title}," ${p.venue || "Scholarly Publication"}, ${year}. ${doiUrl}`;
  }
  if (style === "harvard") {
    return `${formatAuthorsEtAl(authors, 3)} (${year}) '${p.title}', ${p.venue || "Scholarly Publication"}. Available at: ${doiUrl}`;
  }
  if (style === "ris") {
    return `TY  - JOUR\nTI  - ${p.title}\n${authors.map((a) => `AU  - ${a}`).join("\n")}\nPY  - ${year}\nJO  - ${p.venue}\nDO  - ${p.doi || ""}\nUR  - ${doiUrl}\nER  - `;
  }
  const key = `${(authors[0] || "anon").split(" ").pop()?.toLowerCase() || "ref"}${year}`;
  return `@article{${key},\n  title = {${p.title}},\n  author = {${authors.join(" and ")}},\n  year = {${year}},\n  journal = {${p.venue}},\n  doi = {${p.doi || ""}}\n}`;
}

export function DiscoverHub() {
  const {
    activeProject,
    setActivePillar,
    setQueuedReviewQuery,
    setQueuedAnalyzeTab,
    sidebarOpen,
    setSidebarOpen,
    refreshProjects,
    ensureWorkspaceForQuery,
    notify,
    chats,
    activeChatId,
    setActiveChatId,
    chatScopeProjectId,
    refreshChats,
    newChatNonce,
  } = useWorkspace();

  const [intent, setIntent] = useState<"ask" | "papers" | "review">("ask");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<"relevance" | "recent" | "citations">("relevance");
  const [limit, setLimit] = useState(25);
  const [customLimitMode, setCustomLimitMode] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [openAccessOnly, setOpenAccessOnly] = useState(false);
  const [globalSouthOnly, setGlobalSouthOnly] = useState(false);
  const [yearFrom, setYearFrom] = useState("");
  const [yearTo, setYearTo] = useState("");
  const [minCitations, setMinCitations] = useState("");
  const [selectedSources, setSelectedSources] = useState<string[]>([
    "openalex",
    "semanticscholar",
    "arxiv",
    "pubmed",
    "crossref",
    "europepmc",
    "doaj",
    "openaire",
    "hal",
  ]);

  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [activeSubView, setActiveSubView] = useState<"answer" | "papers" | "map">("answer");

  const [aiAnswer, setAiAnswer] = useState<string>("");
  const [papers, setPapers] = useState<Paper[]>([]);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  // Right Paper Drawer (with concurrency guard)
  const [selectedPaper, setSelectedPaper] = useState<Paper | null>(null);
  const [drawerTab, setDrawerTab] = useState<"details" | "ask" | "citations" | "references">("details");
  const [relatedPapers, setRelatedPapers] = useState<Paper[]>([]);
  const [loadingRelated, setLoadingRelated] = useState(false);
  const [loadingMoreRelated, setLoadingMoreRelated] = useState(false);
  const [citationPage, setCitationPage] = useState(1);
  const [hasMoreCitations, setHasMoreCitations] = useState(false);
  const [importingToReader, setImportingToReader] = useState(false);
  const askSeqRef = useRef(0);
  const paperInspectorRef = useRef<HTMLElement | null>(null);

  // Ask This Paper state (multi-turn per paper)
  const [paperQuestion, setPaperQuestion] = useState("");
  const [askingPaper, setAskingPaper] = useState(false);
  const [paperQaHistory, setPaperQaHistory] = useState<{ question: string; answer: string; source_used: string }[]>([]);
  const paperQaEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (paperQaHistory.length > 0) {
      paperQaEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [paperQaHistory.length]);

  // Citation Style Modal
  const [citeModalPaper, setCiteModalPaper] = useState<Paper | null>(null);
  const [citeStyle, setCiteStyle] = useState<"apa" | "ieee" | "harvard" | "bibtex" | "ris">("apa");
  const [copiedCite, setCopiedCite] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSelectedPaper(null);
        setCiteModalPaper(null);
        setShowFilters(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = JSON.parse(localStorage.getItem("aetheris_recent_searches") || "[]");
        if (Array.isArray(saved)) setRecentSearches(saved.slice(0, 4));
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(() => {
    if (!activeProject) return;
    api.listLibrary(activeProject.id).then((items) => {
      setSavedIds(new Set(items.map((i) => i.paper.id)));
    });
  }, [activeProject]);

  // Restore saved chat when activeChatId changes (including after browser refresh)
  useEffect(() => {
    if (!activeChatId) return;
    const found = chats.find((c) => c.id === activeChatId);
    if (!found) return;
    setQuery(found.query);
    setIntent(found.intent);
    setAiAnswer(found.aiAnswer);
    setPapers(found.papers);
    setHasSearched(true);
    setActiveSubView(found.intent === "ask" && found.aiAnswer ? "answer" : "papers");
    setSelectedPaper(null);
  }, [activeChatId, chats]);

  // Clear composer when user clicks "New Chat" in sidebar
  useEffect(() => {
    if (newChatNonce === 0) return;
    setQuery("");
    setAiAnswer("");
    setPapers([]);
    setHasSearched(false);
    setSelectedPaper(null);
    setActiveSubView("answer");
  }, [newChatNonce]);

  // Prevent 3-column squishing on tablet (<1280px) when user opens left sidebar
  useEffect(() => {
    if (sidebarOpen && typeof window !== "undefined" && window.innerWidth < 1280) {
      setSelectedPaper(null);
    }
  }, [sidebarOpen]);

  // Scroll Paper Inspector into view on mobile (<768px) with sticky header clearance
  useEffect(() => {
    if (selectedPaper && typeof window !== "undefined" && window.innerWidth < 768) {
      setTimeout(() => {
        const el = paperInspectorRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const headerOffset = window.innerWidth < 640 ? 148 : 112;
        window.scrollTo({ top: Math.max(0, rect.top + window.scrollY - headerOffset), behavior: "smooth" });
      }, 80);
    }
  }, [selectedPaper?.id]);

  // Instant 0ms client-side filtering & sorting across both Ask and Find Papers modes
  const displayedPapers = useMemo(() => {
    const minCit = minCitations ? Number(minCitations) : null;
    const yFrom = yearFrom ? Number(yearFrom) : null;
    const yTo = yearTo ? Number(yearTo) : null;
    const filtered = papers.filter((p) => {
      if (minCit !== null && !Number.isNaN(minCit) && (p.citation_count || 0) < minCit) return false;
      if (yFrom !== null && !Number.isNaN(yFrom) && (!p.year || p.year < yFrom)) return false;
      if (yTo !== null && !Number.isNaN(yTo) && (!p.year || p.year > yTo)) return false;
      if (openAccessOnly && !p.is_open_access && !p.pdf_url) return false;
      if (globalSouthOnly && !p.is_global_south) return false;
      return true;
    });
    if (sortBy === "recent") {
      return filtered.sort((a, b) => (b.year || 0) - (a.year || 0) || (b.relevance_score || 0) - (a.relevance_score || 0));
    }
    if (sortBy === "citations") {
      return filtered.sort((a, b) => b.citation_count - a.citation_count);
    }
    return filtered;
  }, [papers, sortBy, minCitations, yearFrom, yearTo, openAccessOnly, globalSouthOnly]);

  const openPaperDrawer = (p: Paper, tab: "details" | "ask") => {
    askSeqRef.current += 1;
    setSelectedPaper(p);
    setDrawerTab(tab);
    setPaperQaHistory([]);
    setPaperQuestion("");
    setAskingPaper(false);
    if (typeof window !== "undefined" && window.innerWidth < 1280) {
      setSidebarOpen(false);
    }
  };

  const runSearch = async (
    overrideQuery?: string,
    overrideIntent?: "ask" | "papers" | "review",
    overrideLimit?: number
  ) => {
    const q = (overrideQuery ?? query).trim();
    const mode = overrideIntent ?? intent;
    const targetLimit = overrideLimit ?? limit;
    if (!q || selectedSources.length === 0) return;
    if (overrideQuery) setQuery(overrideQuery);
    if (overrideIntent) setIntent(overrideIntent);

    if (typeof window !== "undefined") {
      setRecentSearches((prev) => {
        const next = [q, ...prev.filter((item) => item !== q)].slice(0, 4);
        localStorage.setItem("aetheris_recent_searches", JSON.stringify(next));
        return next;
      });
    }

    if (mode === "review") {
      setQueuedReviewQuery(q);
      setActivePillar("synthesize");
      return;
    }

    setLoading(true);
    setHasSearched(true);
    setSelectedPaper(null);
    if (!overrideLimit) setPapers([]);

    try {
      const targetProj = await ensureWorkspaceForQuery(q);
      const projId = targetProj?.id || activeProject?.id;
      const filterOpts = {
        sources: selectedSources,
        sort_by: sortBy,
        year_from: yearFrom ? Number(yearFrom) : null,
        year_to: yearTo ? Number(yearTo) : null,
        min_citations: minCitations ? Number(minCitations) : null,
        open_access_only: openAccessOnly,
        global_south_only: globalSouthOnly,
        limit: targetLimit,
      };
      const activeChat = activeChatId ? chats.find((c) => c.id === activeChatId) : undefined;
      const sameQuery = Boolean(activeChat && activeChat.query.trim().toLowerCase() === q.toLowerCase());
      if (mode === "ask" && projId) {
        setActiveSubView(overrideLimit ? activeSubView : "answer");
        const res = await api.assistantQuery(projId, q, "auto", filterOpts);
        setAiAnswer(res.answer);
        setPapers(res.papers);
        const savedChat = await api.saveChat({
          id: sameQuery ? activeChat!.id : undefined,
          title: q.slice(0, 60),
          project_id: chatScopeProjectId,
          intent: "ask",
          query: q,
          aiAnswer: res.answer,
          papers: res.papers,
        });
        setActiveChatId(savedChat.id);
        await refreshChats();
      } else {
        setActiveSubView("papers");
        const res = await api.searchPapers({
          query: q,
          ...filterOpts,
        });
        setPapers(res);
        if (!overrideLimit) setAiAnswer("");
        const savedChat = await api.saveChat({
          id: sameQuery ? activeChat!.id : undefined,
          title: q.slice(0, 60),
          project_id: chatScopeProjectId,
          intent: "papers",
          query: q,
          aiAnswer: "",
          papers: res,
        });
        setActiveChatId(savedChat.id);
        await refreshChats();
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Search failed", "error");
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async (paper: Paper) => {
    if (!activeProject) return;
    try {
      await api.savePaper(activeProject.id, paper, "Saved");
      setSavedIds((prev) => new Set(prev).add(paper.id));
      await refreshProjects();
      notify(`Saved "${paper.title.slice(0, 40)}..."`, "success");
    } catch {
      notify("Could not save paper", "error");
    }
  };

  const openCitationsDrawer = async (p: Paper, dir: "citations" | "references") => {
    askSeqRef.current += 1;
    setSelectedPaper(p);
    setDrawerTab(dir);
    setPaperQaHistory([]);
    setCitationPage(1);
    setHasMoreCitations(false);
    setLoadingRelated(true);
    if (typeof window !== "undefined" && window.innerWidth < 1280) {
      setSidebarOpen(false);
    }
    try {
      const batch = await api.getCitations(p.id, dir, p.openalex_id, p.s2_id, p.doi, p.title, 1, 50);
      setRelatedPapers(batch);
      setHasMoreCitations(batch.length >= 50);
    } catch {
      setRelatedPapers([]);
      setHasMoreCitations(false);
    } finally {
      setLoadingRelated(false);
    }
  };

  const handleLoadMoreCitations = async () => {
    if (!selectedPaper || (drawerTab !== "citations" && drawerTab !== "references") || loadingMoreRelated) return;
    const nextPage = citationPage + 1;
    setLoadingMoreRelated(true);
    try {
      const batch = await api.getCitations(
        selectedPaper.id,
        drawerTab,
        selectedPaper.openalex_id,
        selectedPaper.s2_id,
        selectedPaper.doi,
        selectedPaper.title,
        nextPage,
        50
      );
      setRelatedPapers((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        const extra = batch.filter((x) => !seen.has(x.id));
        return [...prev, ...extra];
      });
      setCitationPage(nextPage);
      setHasMoreCitations(batch.length >= 50);
    } catch {
      setHasMoreCitations(false);
    } finally {
      setLoadingMoreRelated(false);
    }
  };

  const handleOpenInPdfReader = async () => {
    if (!selectedPaper?.pdf_url || !activeProject) return;
    setImportingToReader(true);
    try {
      await api.importPdfFromUrl(activeProject.id, selectedPaper.title, selectedPaper.pdf_url);
      await refreshProjects();
      notify("Imported PDF into Analyze → PDF Reader", "success");
      setQueuedAnalyzeTab("pdfs");
      setActivePillar("analyze");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not import remote PDF", "error");
    } finally {
      setImportingToReader(false);
    }
  };

  const handleAskPaper = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = paperQuestion.trim();
    if (!selectedPaper || !q) return;
    const seq = ++askSeqRef.current;
    setAskingPaper(true);
    setPaperQuestion("");
    try {
      const res = await api.askPaper({
        question: q,
        title: selectedPaper.title,
        abstract: selectedPaper.abstract,
        tldr: selectedPaper.tldr,
        doi: selectedPaper.doi,
        pdf_url: selectedPaper.pdf_url,
        history: paperQaHistory.map((h) => ({ question: h.question, answer: h.answer })),
      });
      if (seq === askSeqRef.current) {
        setPaperQaHistory((prev) => [...prev, { question: q, answer: res.answer, source_used: res.source_used }]);
      }
    } catch (err) {
      if (seq === askSeqRef.current) {
        notify(err instanceof Error ? err.message : "Could not answer paper question", "error");
      }
    } finally {
      if (seq === askSeqRef.current) {
        setAskingPaper(false);
      }
    }
  };

  const researchDomains = [
    "Computer Science & AI",
    "Biomedical & Healthcare",
    "Renewable Energy",
    "Climate & Agriculture",
    "Economics & Policy",
    "Education & Learning",
  ];

  const hasActiveFilters = openAccessOnly || globalSouthOnly || Boolean(yearFrom) || Boolean(yearTo) || Boolean(minCitations) || selectedSources.length < 9;

  return (
    <div className="space-y-8">
      {/* Centered Hero Search Bar */}
      <div className={`mx-auto transition-all ${hasSearched ? "max-w-4xl" : "max-w-3xl pt-6 sm:pt-12"}`}>
        {!hasSearched && (
          <div className="mb-8 text-center space-y-3">
            <h1 className="font-serif-academic text-3xl sm:text-4xl font-semibold tracking-tight">
              What would you like to research today?
            </h1>
            <p className="text-sm sm:text-base max-w-xl mx-auto" style={{ color: "var(--text-secondary)" }}>
              Ask a scientific question, search 9 scholarly databases, or launch a full literature review, all grounded in real publications.
            </p>
          </div>
        )}

        <div
          className="rounded-2xl border p-3 shadow-sm transition-shadow focus-within:shadow-md"
          style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runSearch();
            }}
            className="space-y-3"
          >
            <div className="flex items-center gap-2 px-1">
              <Search className="h-4.5 w-4.5 shrink-0" style={{ color: "var(--text-muted)" }} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ask a research question or search scientific papers..."
                className="w-full bg-transparent py-2 text-sm sm:text-base outline-none"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} className="p-1.5 opacity-60 hover:opacity-100" aria-label="Clear search">
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5" style={{ borderColor: "var(--border-subtle)" }}>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: "ask" as const, label: "Ask & Synthesize", icon: Sparkles },
                  { id: "papers" as const, label: "Find Papers", icon: Search },
                  { id: "review" as const, label: "Literature Review", icon: BookOpen },
                ].map((m) => {
                  const Icon = m.icon;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setIntent(m.id)}
                      className="flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors"
                      style={{
                        backgroundColor: intent === m.id ? "var(--accent-soft)" : "var(--bg-subtle)",
                        color: intent === m.id ? "var(--accent-text)" : "var(--text-secondary)",
                      }}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {m.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <CustomSelect
                  value={customLimitMode || ![10, 25, 50, 100].includes(limit) ? "custom" : String(limit)}
                  onChange={(v) => {
                    if (v === "custom") {
                      setCustomLimitMode(true);
                    } else {
                      setCustomLimitMode(false);
                      setLimit(Number(v));
                    }
                  }}
                  ariaLabel="Number of papers"
                  align="right"
                  icon={<Hash className="h-3.5 w-3.5" style={{ color: "var(--text-muted)" }} />}
                  options={[
                    { value: "10", label: "10 papers" },
                    { value: "25", label: "Auto (25)" },
                    { value: "50", label: "50 papers" },
                    { value: "100", label: "100 papers" },
                    { value: "custom", label: "Custom..." },
                  ]}
                />
                {(customLimitMode || ![10, 25, 50, 100].includes(limit)) && (
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={limit}
                    onChange={(e) => {
                      const val = parseInt(e.target.value, 10);
                      if (!Number.isNaN(val)) setLimit(Math.max(1, Math.min(200, val)));
                    }}
                    aria-label="Custom paper count"
                    placeholder="1-200"
                    className="w-20 rounded-full border px-3 py-1.5 text-xs font-medium outline-none"
                    style={{
                      backgroundColor: "var(--bg-subtle)",
                      borderColor: "var(--accent)",
                      color: "var(--text-primary)",
                    }}
                  />
                )}
                <button
                  type="button"
                  onClick={() => setShowFilters((s) => !s)}
                  className="flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium"
                  style={{
                    borderColor: hasActiveFilters ? "var(--accent)" : "var(--border-subtle)",
                    color: hasActiveFilters ? "var(--accent-text)" : "var(--text-secondary)",
                  }}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" /> Filters
                </button>
                <button
                  type="submit"
                  disabled={loading || !query.trim() || selectedSources.length === 0}
                  className="flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed"
                  style={{
                    backgroundColor: loading || !query.trim() || selectedSources.length === 0 ? "var(--bg-subtle)" : "var(--accent)",
                    color: loading || !query.trim() || selectedSources.length === 0 ? "var(--text-muted)" : "#ffffff",
                  }}
                >
                  {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowRight className="h-3.5 w-3.5" />}
                  {loading ? "Searching..." : intent === "review" ? "Draft Review" : "Search"}
                </button>
              </div>
            </div>
          </form>

          {showFilters && (
            <div className="mt-3 space-y-3 border-t pt-3 text-xs" style={{ borderColor: "var(--border-subtle)" }}>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 font-medium" style={{ color: "var(--text-muted)" }}>
                  Databases:
                </span>
                {SCHOLARLY_DATABASES.map((db) => {
                  const active = selectedSources.includes(db.id);
                  return (
                    <button
                      key={db.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        setSelectedSources((prev) =>
                          active ? prev.filter((x) => x !== db.id) : [...prev, db.id]
                        )
                      }
                      className="flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors"
                      style={{
                        backgroundColor: active ? "var(--accent-soft)" : "var(--bg-subtle)",
                        borderColor: active ? "var(--accent)" : "var(--border-subtle)",
                        color: active ? "var(--accent-text)" : "var(--text-secondary)",
                      }}
                    >
                      <DatabaseIcon provider={db.id} className="h-3.5 w-3.5 shrink-0" />
                      <span>{db.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <button
                  type="button"
                  onClick={() => setOpenAccessOnly((v) => !v)}
                  className="flex items-center justify-between rounded-lg border px-3 py-2 text-left"
                  style={{
                    backgroundColor: openAccessOnly ? "var(--accent-soft)" : "var(--bg-subtle)",
                    borderColor: openAccessOnly ? "var(--accent)" : "var(--border-subtle)",
                    color: openAccessOnly ? "var(--accent-text)" : "var(--text-secondary)",
                  }}
                >
                  <span>Free Full Text (OA)</span>
                  <span className="font-semibold">{openAccessOnly ? "On" : "Off"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setGlobalSouthOnly((v) => !v)}
                  className="flex items-center justify-between rounded-lg border px-3 py-2 text-left"
                  style={{
                    backgroundColor: globalSouthOnly ? "var(--accent-soft)" : "var(--bg-subtle)",
                    borderColor: globalSouthOnly ? "var(--accent)" : "var(--border-subtle)",
                    color: globalSouthOnly ? "var(--accent-text)" : "var(--text-secondary)",
                  }}
                >
                  <span>Global South Research</span>
                  <span className="font-semibold">{globalSouthOnly ? "On" : "Off"}</span>
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    placeholder="From year"
                    value={yearFrom}
                    onChange={(e) => setYearFrom(e.target.value)}
                    className="w-full min-w-0 rounded-lg border px-2.5 py-2 outline-none"
                    style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
                  />
                  <input
                    type="number"
                    placeholder="To year"
                    value={yearTo}
                    onChange={(e) => setYearTo(e.target.value)}
                    className="w-full min-w-0 rounded-lg border px-2.5 py-2 outline-none"
                    style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
                  />
                </div>

                <input
                  type="number"
                  placeholder="Min citations (e.g. 20)"
                  value={minCitations}
                  onChange={(e) => setMinCitations(e.target.value)}
                  className="w-full rounded-lg border px-2.5 py-2 outline-none"
                  style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
                />
              </div>
            </div>
          )}
        </div>

        {!hasSearched && (
          <div className="mt-8 space-y-6">
            {activeProject && activeProject.research_questions.length > 0 && (
              <div className="space-y-2">
                <div className="text-center text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                  From Your Project: {activeProject.title}
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {activeProject.research_questions.map((q, i) => (
                    <button
                      key={i}
                      onClick={() => runSearch(q, "ask")}
                      className="flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium transition-colors hover:opacity-85 max-w-full"
                      style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
                    >
                      <Sparkles className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--accent-text)" }} />
                      <span className="truncate">{q}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {recentSearches.length > 0 && (
              <div className="space-y-2">
                <div className="text-center text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                  Recent Searches
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {recentSearches.map((rs, i) => (
                    <button
                      key={i}
                      onClick={() => runSearch(rs, rs.includes("?") ? "ask" : "papers")}
                      className="rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors hover:opacity-85 max-w-full truncate"
                      style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
                    >
                      {rs}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="text-center text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                Explore by Discipline
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {researchDomains.map((dom) => (
                  <button
                    key={dom}
                    onClick={() => runSearch(dom, "papers")}
                    className="rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all hover:shadow-sm"
                    style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
                  >
                    {dom}
                  </button>
                ))}
              </div>
            </div>

            <div className="text-center">
              <button
                onClick={() => setActivePillar("analyze")}
                className="inline-flex items-center gap-1.5 text-xs font-medium hover:underline"
                style={{ color: "var(--accent-text)" }}
              >
                <Upload className="h-3.5 w-3.5" /> Or upload a PDF paper or CSV dataset to analyze <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Results Area */}
      {hasSearched && (
        <div className="mx-auto max-w-6xl space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3" style={{ borderColor: "var(--border-subtle)" }}>
            <div className="flex flex-wrap items-center gap-2">
              {aiAnswer && (
                <button
                  onClick={() => setActiveSubView("answer")}
                  className="flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium"
                  style={{
                    backgroundColor: activeSubView === "answer" ? "var(--accent-soft)" : "transparent",
                    color: activeSubView === "answer" ? "var(--accent-text)" : "var(--text-muted)",
                  }}
                >
                  <Sparkles className="h-3.5 w-3.5" /> AI Answer
                </button>
              )}
              <button
                onClick={() => setActiveSubView("papers")}
                className="flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium"
                style={{
                  backgroundColor: activeSubView === "papers" ? "var(--accent-soft)" : "transparent",
                  color: activeSubView === "papers" ? "var(--accent-text)" : "var(--text-muted)",
                }}
              >
                <FileText className="h-3.5 w-3.5" /> Papers ({displayedPapers.length})
              </button>
              <button
                onClick={() => setActiveSubView("map")}
                className="flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium"
                style={{
                  backgroundColor: activeSubView === "map" ? "var(--accent-soft)" : "transparent",
                  color: activeSubView === "map" ? "var(--accent-text)" : "var(--text-muted)",
                }}
              >
                <Network className="h-3.5 w-3.5" /> Citation Map
              </button>
            </div>

            <div className="flex items-center gap-3">
              {activeSubView !== "map" && (
                <CustomSelect
                  value={sortBy}
                  onChange={(v) => setSortBy(v as "relevance" | "recent" | "citations")}
                  ariaLabel="Sort papers"
                  align="right"
                  icon={<ArrowDownUp className="h-3.5 w-3.5" style={{ color: "var(--text-muted)" }} />}
                  options={[
                    { value: "relevance", label: "Sort: Best Match" },
                    { value: "recent", label: "Sort: Most Recent" },
                    { value: "citations", label: "Sort: Most Cited" },
                  ]}
                />
              )}
              <button
                onClick={() => {
                  setQueuedReviewQuery(query);
                  setActivePillar("synthesize");
                }}
                className="flex items-center gap-1 text-xs font-medium hover:underline"
                style={{ color: "var(--accent-text)" }}
              >
                <BookOpen className="h-3.5 w-3.5" /> Draft Literature Review <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {activeSubView === "map" ? (
            <CitationMappingView
              searchPapers={displayedPapers}
              savedIds={savedIds}
              onSavePaper={handleSave}
              onAskPaper={(p) => {
                setActiveSubView("papers");
                openPaperDrawer(p, "ask");
              }}
              onCitePaper={(p) => {
                setCiteModalPaper(p);
                setCiteStyle("apa");
                setCopiedCite(false);
              }}
            />
          ) : (
            <div className="flex flex-col-reverse md:flex-row md:items-start gap-5 md:gap-6">
              <div className="flex-1 min-w-0 space-y-4">
                {loading && (
                  <div className="space-y-3">
                    {[1, 2, 3].map((n) => (
                      <div key={n} className="rounded-xl border p-5 space-y-3 animate-pulse" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
                        <div className="h-3 w-32 rounded" style={{ backgroundColor: "var(--bg-subtle)" }} />
                        <div className="h-5 w-3/4 rounded" style={{ backgroundColor: "var(--bg-subtle)" }} />
                        <div className="h-3 w-full rounded" style={{ backgroundColor: "var(--bg-subtle)" }} />
                      </div>
                    ))}
                  </div>
                )}

                {!loading && activeSubView === "answer" && aiAnswer && (
                  <div
                    className="rounded-2xl border p-6 space-y-3"
                    style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold" style={{ color: "var(--accent-text)" }}>
                      <Sparkles className="h-4 w-4" /> Evidence-Grounded Synthesis
                    </div>
                    <MarkdownText
                      content={aiAnswer}
                      onCitationClick={(idx) => {
                        const target = displayedPapers[idx - 1];
                        if (target) openPaperDrawer(target, "details");
                      }}
                    />
                  </div>
                )}

                {!loading && displayedPapers.length === 0 && (
                  <div className="rounded-2xl border p-10 text-center space-y-3" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
                    <div className="text-sm font-semibold">No papers returned for this combination</div>
                    <p className="text-xs max-w-md mx-auto" style={{ color: "var(--text-muted)" }}>
                      One of the selected providers may be rate-limited or your filters may be too narrow.
                    </p>
                    <button
                      onClick={() => {
                        const all = ["openalex", "semanticscholar", "arxiv", "pubmed", "crossref", "europepmc", "doaj", "openaire", "hal"];
                        setSelectedSources(all);
                        setOpenAccessOnly(false);
                        setGlobalSouthOnly(false);
                        setYearFrom("");
                        setYearTo("");
                        setMinCitations("");
                        runSearch(query, "papers", 20);
                      }}
                      className="rounded-full px-4 py-2 text-xs font-semibold text-white"
                      style={{ backgroundColor: "var(--accent)" }}
                    >
                      Search All 5 Databases Without Filters
                    </button>
                  </div>
                )}

                <div className="space-y-3">
                  {displayedPapers.map((p) => (
                    <div
                      key={p.id}
                      className="rounded-xl border p-5 transition-colors break-words overflow-hidden"
                      style={{
                        backgroundColor: "var(--bg-surface)",
                        borderColor: selectedPaper?.id === p.id ? "var(--accent)" : "var(--border-subtle)",
                      }}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="space-y-1.5 flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-[11px]">
                            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono-code uppercase" style={{ backgroundColor: "var(--bg-subtle)", color: "var(--text-muted)" }}>
                              <DatabaseIcon provider={p.source_provider} className="h-3 w-3 shrink-0" />
                              {p.source_provider}
                            </span>
                            {p.year && <span className="font-semibold">{p.year}</span>}
                            {p.venue && <span style={{ color: "var(--text-muted)" }}>· {p.venue}</span>}
                            {p.is_open_access && (
                              <span className="rounded-full px-2 py-0.5 font-medium" style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-text)" }}>
                                Free Full Text
                              </span>
                            )}
                            {p.is_global_south && (
                              <span className="flex items-center gap-1 rounded-full px-2 py-0.5 font-medium" style={{ backgroundColor: "var(--amber-soft)", color: "var(--amber)" }}>
                                <Globe className="h-3 w-3" /> Global South
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => openPaperDrawer(p, "details")}
                            className="font-serif-academic text-left text-base font-semibold leading-snug hover:underline [overflow-wrap:anywhere]"
                          >
                            {p.title}
                          </button>

                          <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
                            {p.authors.slice(0, 4).map((author, aIdx) => {
                              const hasMore = aIdx < Math.min(p.authors.length, 4) - 1 || p.authors.length > 4;
                              return (
                                <button
                                  key={`${author}-${aIdx}`}
                                  type="button"
                                  onClick={() => runSearch(author, "papers")}
                                  className="hover:underline text-left"
                                  title={`Search papers by ${author}`}
                                >
                                  {author}{hasMore ? "," : ""}
                                </button>
                              );
                            })}
                            {p.authors.length > 4 && <span>et al.</span>}
                            {p.authors.length === 0 && <span>Unknown author</span>}
                          </div>
                        </div>

                        <div className="text-right shrink-0 text-xs">
                          <div className="font-semibold tabular-nums">
                            {p.citation_count.toLocaleString()} {p.citation_count === 1 ? "citation" : "citations"}
                          </div>
                          {p.influential_citation_count > 0 && (
                            <div className="flex items-center justify-end gap-1 text-[11px]" style={{ color: "var(--amber)" }}>
                              <Flame className="h-3 w-3" /> {p.influential_citation_count} key
                            </div>
                          )}
                        </div>
                      </div>

                      {(p.tldr || p.abstract) && (
                        <p className="mt-2.5 text-xs leading-relaxed line-clamp-3" style={{ color: "var(--text-secondary)" }}>
                          {p.tldr || p.abstract}
                        </p>
                      )}

                      <div className="mt-3.5 flex flex-wrap items-center gap-2 border-t pt-3" style={{ borderColor: "var(--border-subtle)" }}>
                        <button
                          onClick={() => handleSave(p)}
                          disabled={savedIds.has(p.id)}
                          className="flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors"
                          style={{
                            backgroundColor: savedIds.has(p.id) ? "var(--accent-soft)" : "var(--accent)",
                            color: savedIds.has(p.id) ? "var(--accent-text)" : "#ffffff",
                          }}
                        >
                          {savedIds.has(p.id) ? <BookmarkCheck className="h-3.5 w-3.5" /> : <BookmarkPlus className="h-3.5 w-3.5" />}
                          {savedIds.has(p.id) ? "Saved" : "Save"}
                        </button>
                        <button
                          onClick={() => openPaperDrawer(p, "ask")}
                          className="flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium"
                          style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                        >
                          <MessageSquareText className="h-3.5 w-3.5" /> Ask Paper
                        </button>
                        <button
                          onClick={() => openCitationsDrawer(p, "citations")}
                          className="flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium"
                          style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
                        >
                          <Network className="h-3.5 w-3.5" /> Cited By
                        </button>
                        <button
                          onClick={() => {
                            setCiteModalPaper(p);
                            setCiteStyle("apa");
                            setCopiedCite(false);
                          }}
                          className="flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium"
                          style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
                        >
                          <Copy className="h-3.5 w-3.5" /> Cite
                        </button>
                        {p.pdf_url && (
                          <a
                            href={p.pdf_url}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium"
                            style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                          >
                            <FileText className="h-3.5 w-3.5" /> PDF
                          </a>
                        )}
                        {p.url && (
                          <a
                            href={p.url}
                            target="_blank"
                            rel="noreferrer"
                            className="ml-auto flex items-center gap-1 text-xs hover:underline"
                            style={{ color: "var(--text-muted)" }}
                          >
                            Source <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {!loading && displayedPapers.length > 0 && limit < 100 && (
                  <div className="flex justify-center pt-2">
                    <button
                      onClick={() => {
                        const nextLimit = Math.min(100, limit + 25);
                        setLimit(nextLimit);
                        runSearch(undefined, intent === "ask" ? "ask" : "papers", nextLimit);
                      }}
                      className="flex items-center gap-1.5 rounded-full border px-5 py-2 text-xs font-semibold transition-colors hover:opacity-85"
                      style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                    >
                      <Plus className="h-3.5 w-3.5" /> Load More Papers (Showing {displayedPapers.length})
                    </button>
                  </div>
                )}
              </div>

              {/* In-flow Side-by-Side Drawer on md+, Clean In-Flow Top Panel on < md (Zero Overlap) */}
              {selectedPaper && (
                <aside
                  ref={paperInspectorRef}
                  role="dialog"
                  aria-label="Paper Inspector"
                  className="w-full md:w-80 xl:w-96 shrink-0 md:sticky md:top-20 max-h-[75vh] md:max-h-none md:h-[calc(100vh-6rem)] flex flex-col border rounded-2xl overflow-hidden"
                  style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                >
                    {/* Pinned Paper Context Header */}
                    <div className="border-b p-3.5 space-y-2.5" style={{ borderColor: "var(--border-subtle)" }}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold leading-snug line-clamp-2">{selectedPaper.title}</div>
                          <div className="mt-0.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
                            {selectedPaper.year || "n.d."} · {selectedPaper.citation_count.toLocaleString()} citations
                          </div>
                        </div>
                        <button onClick={() => setSelectedPaper(null)} className="p-2 -mr-1 shrink-0" aria-label="Close details">
                          <X className="h-4 w-4" style={{ color: "var(--text-muted)" }} />
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {[
                          { id: "details" as const, label: "Details", icon: Info },
                          { id: "ask" as const, label: "Ask Paper", icon: MessageSquareText },
                          { id: "citations" as const, label: "Citations", icon: Network },
                          { id: "references" as const, label: "References", icon: GitBranch },
                        ].map((t) => {
                          const Icon = t.icon;
                          return (
                            <button
                              key={t.id}
                              onClick={() => (t.id === "details" || t.id === "ask" ? setDrawerTab(t.id) : openCitationsDrawer(selectedPaper, t.id))}
                              className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
                              style={{
                                backgroundColor: drawerTab === t.id ? "var(--accent-soft)" : "var(--bg-subtle)",
                                color: drawerTab === t.id ? "var(--accent-text)" : "var(--text-muted)",
                              }}
                            >
                              <Icon className="h-3 w-3" /> {t.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex-1 overflow-y-auto p-4 space-y-3">
                      {drawerTab === "details" ? (
                        <>
                          <div className="text-xs" style={{ color: "var(--text-muted)" }}>
                            {selectedPaper.authors.join(", ")}
                          </div>
                          {selectedPaper.doi && (
                            <a
                              href={`https://doi.org/${selectedPaper.doi}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-mono-code hover:underline"
                              style={{ backgroundColor: "var(--bg-subtle)", color: "var(--accent-text)" }}
                            >
                              DOI: {selectedPaper.doi} <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                          <p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                            {selectedPaper.abstract || "No abstract returned by provider."}
                          </p>
                          <div className="flex flex-wrap gap-2 pt-2 border-t" style={{ borderColor: "var(--border-subtle)" }}>
                            <button
                              onClick={() => handleSave(selectedPaper)}
                              disabled={savedIds.has(selectedPaper.id)}
                              className="flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium"
                              style={{
                                backgroundColor: savedIds.has(selectedPaper.id) ? "var(--accent-soft)" : "var(--accent)",
                                color: savedIds.has(selectedPaper.id) ? "var(--accent-text)" : "#ffffff",
                              }}
                            >
                              {savedIds.has(selectedPaper.id) ? <BookmarkCheck className="h-3.5 w-3.5" /> : <BookmarkPlus className="h-3.5 w-3.5" />}
                              {savedIds.has(selectedPaper.id) ? "Saved" : "Save"}
                            </button>
                            <button
                              onClick={() => {
                                setCiteModalPaper(selectedPaper);
                                setCiteStyle("apa");
                                setCopiedCite(false);
                              }}
                              className="flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium"
                              style={{ borderColor: "var(--border-subtle)" }}
                            >
                              <Copy className="h-3.5 w-3.5" /> Cite
                            </button>
                            {selectedPaper.pdf_url && (
                              <a
                                href={selectedPaper.pdf_url}
                                target="_blank"
                                rel="noreferrer"
                                className="flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium"
                                style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                              >
                                <FileText className="h-3.5 w-3.5" /> Open PDF
                              </a>
                            )}
                          </div>
                        </>
                      ) : drawerTab === "ask" ? (
                        <div className="space-y-3">
                          {selectedPaper.pdf_url && (
                            <button
                              type="button"
                              onClick={handleOpenInPdfReader}
                              disabled={importingToReader}
                              className="w-full flex items-center justify-center gap-1.5 rounded-xl border py-1.5 text-[11px] font-medium hover:opacity-85 disabled:opacity-50"
                              style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)", backgroundColor: "var(--bg-subtle)" }}
                            >
                              {importingToReader ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                              {importingToReader ? "Importing PDF..." : "Open in Full PDF Reader (Analyze)"}
                            </button>
                          )}
                          {paperQaHistory.map((turn, idx) => (
                            <div key={idx} className="rounded-xl p-3.5 space-y-2 border" style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}>
                              <div className="text-xs font-semibold">{turn.question}</div>
                              <div className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: "var(--accent-text)" }}>
                                Grounded in: {turn.source_used}
                              </div>
                              <MarkdownText content={turn.answer} className="text-xs" />
                            </div>
                          ))}
                          <div ref={paperQaEndRef} />
                          <form onSubmit={handleAskPaper} className="sticky bottom-0 pt-2 pb-1 space-y-2 border-t" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
                            <textarea
                              rows={2}
                              value={paperQuestion}
                              onChange={(e) => setPaperQuestion(e.target.value)}
                              placeholder="Ask about this paper's methods, findings, datasets, or limitations..."
                              className="w-full rounded-xl border p-2.5 text-xs outline-none resize-none"
                              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
                            />
                            <button
                              type="submit"
                              disabled={askingPaper || !paperQuestion.trim()}
                              className="w-full flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed"
                              style={{
                                backgroundColor: askingPaper || !paperQuestion.trim() ? "var(--bg-subtle)" : "var(--accent)",
                                color: askingPaper || !paperQuestion.trim() ? "var(--text-muted)" : "#ffffff",
                              }}
                            >
                              {askingPaper ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MessageSquareText className="h-3.5 w-3.5" />}
                              {askingPaper ? "Reading paper..." : "Ask This Paper"}
                            </button>
                          </form>
                        </div>
                      ) : loadingRelated ? (
                        <div className="flex justify-center py-10">
                          <Loader2 className="h-5 w-5 animate-spin" style={{ color: "var(--accent)" }} />
                        </div>
                      ) : relatedPapers.length === 0 ? (
                        <div className="py-8 text-center text-xs space-y-2" style={{ color: "var(--text-muted)" }}>
                          <div>No linked {drawerTab} returned for this paper.</div>
                          {selectedPaper.url && (
                            <a href={selectedPaper.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium hover:underline" style={{ color: "var(--accent-text)" }}>
                              View on Source Page <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      ) : (
                        relatedPapers.map((rp) => {
                          const isSaved = savedIds.has(rp.id);
                          return (
                            <div key={rp.id} className="rounded-xl border p-3 space-y-1.5" style={{ borderColor: "var(--border-subtle)" }}>
                              <button
                                type="button"
                                onClick={() => openPaperDrawer(rp, "details")}
                                className="text-left text-xs font-semibold hover:underline"
                              >
                                {rp.title}
                              </button>
                              <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                                {formatAuthorsEtAl(rp.authors, 2)} · {rp.year || "n.d."} · {rp.citation_count} cites
                              </div>
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => handleSave(rp)}
                                  disabled={isSaved}
                                  className="flex items-center gap-1 text-[11px] font-medium"
                                  style={{ color: "var(--accent-text)" }}
                                >
                                  {isSaved ? <BookmarkCheck className="h-3 w-3" /> : <BookmarkPlus className="h-3 w-3" />}
                                  {isSaved ? "Saved" : "Save"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openPaperDrawer(rp, "ask")}
                                  className="flex items-center gap-1 text-[11px] font-medium"
                                  style={{ color: "var(--text-secondary)" }}
                                >
                                  <MessageSquareText className="h-3 w-3" /> Ask
                                </button>
                                {(rp.doi || rp.url) && (
                                  <a
                                    href={rp.doi ? `https://doi.org/${rp.doi}` : rp.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="ml-auto flex items-center gap-1 text-[11px] hover:underline"
                                    style={{ color: "var(--text-muted)" }}
                                  >
                                    Source <ExternalLink className="h-3 w-3" />
                                  </a>
                                )}
                              </div>
                            </div>
                          );
                        })
                      )}
                      {!loadingRelated && hasMoreCitations && (drawerTab === "citations" || drawerTab === "references") && (
                        <button
                          type="button"
                          onClick={handleLoadMoreCitations}
                          disabled={loadingMoreRelated}
                          className="w-full flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-semibold hover:opacity-85 disabled:opacity-50"
                          style={{ borderColor: "var(--border-subtle)", backgroundColor: "var(--bg-subtle)", color: "var(--accent-text)" }}
                        >
                          {loadingMoreRelated ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                          {loadingMoreRelated ? "Loading more..." : `Load 50 More (${relatedPapers.length} loaded)`}
                        </button>
                      )}
                    </div>
                  </aside>
              )}
            </div>
          )}
        </div>
      )}

      {/* Multi-Style Citation Modal */}
      {citeModalPaper && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="cite-modal-title">
          <div
            className="w-full max-w-lg rounded-2xl border p-6 shadow-xl space-y-4"
            style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
          >
            <div className="flex items-center justify-between">
              <h2 id="cite-modal-title" className="text-base font-semibold">Generate Citation</h2>
              <button onClick={() => setCiteModalPaper(null)} className="p-2" aria-label="Close citation modal">
                <X className="h-4 w-4" style={{ color: "var(--text-muted)" }} />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(["apa", "ieee", "harvard", "bibtex", "ris"] as const).map((st) => (
                <button
                  key={st}
                  onClick={() => {
                    setCiteStyle(st);
                    setCopiedCite(false);
                  }}
                  className="rounded-full px-3 py-1 text-xs font-medium uppercase"
                  style={{
                    backgroundColor: citeStyle === st ? "var(--accent-soft)" : "var(--bg-subtle)",
                    color: citeStyle === st ? "var(--accent-text)" : "var(--text-secondary)",
                  }}
                >
                  {st}
                </button>
              ))}
            </div>
            <pre className="whitespace-pre-wrap rounded-xl p-4 text-xs font-mono-code" style={{ backgroundColor: "var(--bg-subtle)" }}>
              {formatCitation(citeModalPaper, citeStyle)}
            </pre>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => {
                  navigator.clipboard.writeText(formatCitation(citeModalPaper, citeStyle));
                  setCopiedCite(true);
                  notify(`${citeStyle.toUpperCase()} citation copied`, "success");
                }}
                className="flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-semibold text-white"
                style={{ backgroundColor: "var(--accent)" }}
              >
                {copiedCite ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedCite ? "Copied!" : `Copy ${citeStyle.toUpperCase()}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
