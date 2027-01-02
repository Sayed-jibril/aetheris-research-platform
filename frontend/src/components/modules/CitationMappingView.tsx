"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  BookmarkCheck,
  BookmarkPlus,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  GitBranch,
  Layers,
  Loader2,
  Maximize2,
  MessageSquareText,
  Network,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { api } from "@/lib/api";
import { useWorkspace } from "@/context/WorkspaceContext";
import type { GraphData, GraphNode, Paper } from "@/lib/types";

function yearColor(year: number, minYear: number, maxYear: number): string {
  const t = maxYear > minYear ? Math.max(0, Math.min(1, (year - minYear) / (maxYear - minYear))) : 0.7;
  const r = Math.round(99 + (15 - 99) * t);
  const g = Math.round(102 + (203 - 102) * t);
  const b = Math.round(241 + (140 - 241) * t);
  return `rgb(${r}, ${g}, ${b})`;
}

function formatCites(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
  return String(n);
}

function toPaper(n: GraphNode): Paper {
  return {
    id: n.id,
    title: n.title,
    authors: n.authors || [],
    year: n.year,
    venue: n.venue,
    abstract: n.abstract || "",
    tldr: "",
    url: n.url,
    pdf_url: n.pdf_url,
    is_open_access: Boolean(n.pdf_url),
    citation_count: n.citations,
    influential_citation_count: 0,
    source_provider: "graph",
    topics: n.topics,
    is_global_south: n.is_global_south,
    doi: n.doi,
    openalex_id: n.openalex_id,
    s2_id: n.s2_id,
  };
}

export function CitationMappingView({
  searchPapers,
  savedIds,
  onSavePaper,
  onAskPaper,
  onCitePaper,
}: {
  searchPapers?: Paper[];
  savedIds?: Set<string>;
  onSavePaper?: (paper: Paper) => Promise<void>;
  onAskPaper?: (paper: Paper) => void;
  onCitePaper?: (paper: Paper) => void;
}) {
  const { activeProject, notify } = useWorkspace();
  const [sourceMode, setSourceMode] = useState<"search" | "library">(
    searchPapers && searchPapers.length >= 2 ? "search" : "library"
  );
  const [graph, setGraph] = useState<GraphData>({ nodes: [], edges: [], prior_works: [], recent_works: [] });
  const [loading, setLoading] = useState(false);
  const [layoutMode, setLayoutMode] = useState<"similarity" | "timeline" | "lineage">("similarity");
  const [showAllTimelineEdges, setShowAllTimelineEdges] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [growing, setGrowing] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (searchPapers && searchPapers.length >= 2 && sourceMode === "search") {
      setLoading(true);
      api
        .buildCitationGraph(searchPapers)
        .then((g) => {
          setGraph(g);
          setSelectedId((prev) => (prev && g.nodes.some((n) => n.id === prev) ? prev : null));
        })
        .finally(() => setLoading(false));
    } else if (activeProject?.id) {
      setLoading(true);
      api
        .getCitationGraph(activeProject.id)
        .then((g) => {
          setGraph(g);
          setSelectedId((prev) => (prev && g.nodes.some((n) => n.id === prev) ? prev : null));
        })
        .finally(() => setLoading(false));
    }
  }, [activeProject?.id, searchPapers, sourceMode]);

  const { minYear, maxYear, maxLogCites, sortedUniqueYears } = useMemo(() => {
    const yrs = graph.nodes.map((n) => n.year || 2024);
    const minY = yrs.length ? Math.min(...yrs) : 2018;
    const maxY = yrs.length ? Math.max(...yrs, minY + 1) : 2026;
    const maxLog = Math.max(...graph.nodes.map((n) => Math.log10((n.citations || 0) + 1)), 2);
    const unique = Array.from(new Set(yrs)).sort((a, b) => a - b);
    return { minYear: minY, maxYear: maxY, maxLogCites: maxLog, sortedUniqueYears: unique };
  }, [graph.nodes]);

  // Quantile / rank-compressed X-position in Timeline mode prevents 85% crowding on recent years
  const timelineXForYear = useMemo(() => {
    const padL = 76;
    const padR = 44;
    const plotW = 860 - padL - padR;
    const n = sortedUniqueYears.length;
    const map = new Map<number, number>();
    sortedUniqueYears.forEach((yr, idx) => {
      const frac = n <= 1 ? 0.5 : idx / (n - 1);
      map.set(yr, padL + frac * plotW);
    });
    return map;
  }, [sortedUniqueYears]);

  const positionedNodes = useMemo(() => {
    const w = 860;
    const h = 480;
    const padT = 44;
    const padB = 56;
    const count = graph.nodes.length;
    if (count === 0) return [];

    if (layoutMode === "timeline") {
      // Group nodes by year and spread horizontally/vertically to avoid overlaps
      const raw = graph.nodes.map((n, idx) => {
        const baseX = timelineXForYear.get(n.year || 2024) ?? 430;
        const logC = Math.log10((n.citations || 0) + 1);
        const baseY = h - padB - (logC / maxLogCites) * (h - padT - padB);
        const r = Math.min(18, Math.max(6.5, 6.5 + logC * 3.4));
        const jitterX = ((idx % 5) - 2) * 11;
        const jitterY = (((idx * 3) % 5) - 2) * 8;
        return {
          ...n,
          x: Math.max(82, Math.min(w - 42, baseX + jitterX)),
          y: Math.max(padT + 8, Math.min(h - padB - 10, baseY + jitterY)),
          r,
        };
      });

      // Iterative collision relaxation so circles never overlap each other or axes
      for (let iter = 0; iter < 25; iter++) {
        for (let i = 0; i < raw.length; i++) {
          for (let j = i + 1; j < raw.length; j++) {
            const dx = raw[i].x - raw[j].x;
            const dy = raw[i].y - raw[j].y;
            const minDist = raw[i].r + raw[j].r + 6;
            const d = Math.hypot(dx, dy) || 0.1;
            if (d < minDist) {
              const push = (minDist - d) * 0.5;
              const ux = dx / d;
              const uy = dy / d;
              raw[i].x = Math.max(82, Math.min(w - 42, raw[i].x + ux * push));
              raw[i].y = Math.max(padT + 8, Math.min(h - padB - 10, raw[i].y + uy * push));
              raw[j].x = Math.max(82, Math.min(w - 42, raw[j].x - ux * push));
              raw[j].y = Math.max(padT + 8, Math.min(h - padB - 10, raw[j].y - uy * push));
            }
          }
        }
      }
      return raw;
    }

    // Force-Directed Spring-Embedder for Similarity Clusters
    const pos = graph.nodes.map((n, idx) => {
      const angle = (idx / count) * Math.PI * 2;
      const rad = 110 + (idx % 3) * 42;
      return {
        id: n.id,
        x: w / 2 + Math.cos(angle) * rad,
        y: h / 2 + Math.sin(angle) * rad,
      };
    });
    const idxById = new Map(pos.map((p, i) => [p.id, i]));
    const k = Math.sqrt(((w - 160) * (h - 120)) / Math.max(count, 1)) * 0.85;

    for (let iter = 0; iter < 75; iter++) {
      const disp = pos.map(() => ({ dx: 0, dy: 0 }));
      for (let i = 0; i < count; i++) {
        for (let j = i + 1; j < count; j++) {
          const dx = pos[i].x - pos[j].x;
          const dy = pos[i].y - pos[j].y;
          const dist = Math.hypot(dx, dy) || 0.01;
          const force = (k * k) / dist;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          disp[i].dx += fx;
          disp[i].dy += fy;
          disp[j].dx -= fx;
          disp[j].dy -= fy;
        }
      }
      for (const e of graph.edges) {
        const i = idxById.get(e.source);
        const j = idxById.get(e.target);
        if (i === undefined || j === undefined) continue;
        const dx = pos[i].x - pos[j].x;
        const dy = pos[i].y - pos[j].y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const force = ((dist * dist) / k) * (0.4 + e.weight);
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        disp[i].dx -= fx;
        disp[i].dy -= fy;
        disp[j].dx += fx;
        disp[j].dy += fy;
      }
      const temp = Math.max(4, 28 * (1 - iter / 75));
      for (let i = 0; i < count; i++) {
        disp[i].dx += (w / 2 - pos[i].x) * 0.06;
        disp[i].dy += (h / 2 - pos[i].y) * 0.06;
        const mag = Math.hypot(disp[i].dx, disp[i].dy) || 0.01;
        const step = Math.min(mag, temp);
        pos[i].x = Math.max(76, Math.min(w - 76, pos[i].x + (disp[i].dx / mag) * step));
        pos[i].y = Math.max(54, Math.min(h - 54, pos[i].y + (disp[i].dy / mag) * step));
      }
    }

    return graph.nodes.map((n, idx) => {
      const logC = Math.log10((n.citations || 0) + 1);
      const r = Math.min(20, Math.max(7, 7 + logC * 3.5));
      return { ...n, x: pos[idx].x, y: pos[idx].y, r };
    });
  }, [graph.nodes, graph.edges, layoutMode, timelineXForYear, maxLogCites]);

  const nodeMap = useMemo(() => new Map(positionedNodes.map((n) => [n.id, n])), [positionedNodes]);
  const focusId = hoveredId || selectedId;
  const selectedNode = selectedId ? nodeMap.get(selectedId) || null : null;
  const hoveredNode = hoveredId ? nodeMap.get(hoveredId) || null : null;

  const connectedIds = useMemo(() => {
    const set = new Set<string>();
    if (!focusId) return set;
    set.add(focusId);
    for (const e of graph.edges) {
      if (e.source === focusId) set.add(e.target);
      if (e.target === focusId) set.add(e.source);
    }
    return set;
  }, [focusId, graph.edges]);

  // Strict label collision avoidance against BOTH other labels AND all node circles
  const visibleLabelIds = useMemo(() => {
    const shown: { x: number; y: number }[] = [];
    const ids = new Set<string>();
    const sorted = [...positionedNodes].sort((a, b) => b.citations - a.citations);
    for (const n of sorted) {
      if (ids.size >= 8) break;
      const ly = n.y + n.r + 13;
      const hitsLabel = shown.some((p) => Math.abs(p.x - n.x) < 88 && Math.abs(p.y - ly) < 22);
      const hitsCircle = positionedNodes.some((other) => other.id !== n.id && Math.abs(other.x - n.x) < 42 && Math.abs(other.y - ly) < other.r + 10);
      if (!hitsLabel && !hitsCircle) {
        ids.add(n.id);
        shown.push({ x: n.x, y: ly });
      }
    }
    return ids;
  }, [positionedNodes]);

  const handleGrowCitations = async (node: GraphNode) => {
    setGrowing(true);
    try {
      const cited = await api.getCitations(node.id, "citations", node.openalex_id, node.s2_id, node.doi);
      if (cited.length === 0) {
        notify("No additional citations returned for this node", "info");
        return;
      }
      const existingIds = new Set(graph.nodes.map((n) => n.id));
      const mergedPapers = [
        ...graph.nodes.map((n) => toPaper(n)),
        ...cited.filter((c) => !existingIds.has(c.id)).slice(0, 8),
      ];
      const rebuilt = await api.buildCitationGraph(mergedPapers);
      setGraph(rebuilt);
      notify(`Expanded map with ${Math.min(8, cited.length)} citing works`, "success");
    } catch {
      notify("Could not expand citations", "error");
    } finally {
      setGrowing(false);
    }
  };

  const timelineYearTicks = useMemo(() => {
    if (sortedUniqueYears.length <= 6) return sortedUniqueYears;
    const step = Math.ceil(sortedUniqueYears.length / 6);
    const out = sortedUniqueYears.filter((_, i) => i % step === 0);
    const last = sortedUniqueYears[sortedUniqueYears.length - 1];
    if (out[out.length - 1] !== last) out.push(last);
    return out;
  }, [sortedUniqueYears]);

  const { priorWorksClean, recentWorksClean, splitCutoffYear } = useMemo(() => {
    const sortedByYear = [...graph.nodes].sort((a, b) => (a.year || 0) - (b.year || 0) || b.citations - a.citations);
    if (sortedByYear.length === 0) return { priorWorksClean: [], recentWorksClean: [], splitCutoffYear: 2024 };
    const years = sortedByYear.map((n) => n.year || 2024);
    const midIdx = Math.floor(years.length / 2);
    const cutoff = years[midIdx];
    let prior = sortedByYear.filter((n) => (n.year || 0) < cutoff);
    let recent = sortedByYear.filter((n) => (n.year || 0) >= cutoff);
    if (prior.length === 0 && sortedByYear.length > 1) {
      prior = [...sortedByYear].sort((a, b) => b.citations - a.citations).slice(0, Math.ceil(sortedByYear.length / 2));
      const priorIds = new Set(prior.map((p) => p.id));
      recent = sortedByYear.filter((n) => !priorIds.has(n.id));
    }
    const citedPrior = prior.filter((n) => n.citations > 0);
    const finalPrior = citedPrior.length > 0 ? citedPrior : prior;
    return {
      priorWorksClean: finalPrior.sort((a, b) => b.citations - a.citations).slice(0, 8),
      recentWorksClean: recent.sort((a, b) => (b.year || 0) - (a.year || 0) || b.citations - a.citations).slice(0, 8),
      splitCutoffYear: cutoff,
    };
  }, [graph.nodes]);

  const renderLineageCard = (item: GraphNode) => {
    const p = toPaper(item);
    const isSaved = savedIds?.has(item.id);
    return (
      <div key={item.id} className="rounded-xl border p-4 space-y-2" style={{ borderColor: "var(--border-subtle)" }}>
        <div className="flex items-start justify-between gap-2">
          <button
            type="button"
            onClick={() => (onAskPaper ? onAskPaper(p) : setSelectedId(item.id))}
            className="font-serif-academic text-left text-sm font-semibold leading-snug hover:underline"
          >
            {item.title}
          </button>
          <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-mono-code font-medium" style={{ backgroundColor: "var(--bg-subtle)", color: "var(--text-secondary)" }}>
            {item.citations.toLocaleString()} {item.citations === 1 ? "cite" : "cites"}
          </span>
        </div>
        <div className="text-xs" style={{ color: "var(--text-muted)" }}>
          {item.short_label}
          {item.venue ? ` · ${item.venue}` : ""}
        </div>
        {item.abstract && (
          <p className="text-xs leading-relaxed line-clamp-2" style={{ color: "var(--text-secondary)" }}>
            {item.abstract}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t" style={{ borderColor: "var(--border-subtle)" }}>
          <button
            type="button"
            onClick={() => {
              setSelectedId(item.id);
              setLayoutMode("similarity");
            }}
            className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium"
            style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
          >
            <Eye className="h-3 w-3" /> View
          </button>
          {onSavePaper && (
            <button
              onClick={() => onSavePaper(p)}
              disabled={isSaved}
              className="flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
              style={{
                backgroundColor: isSaved ? "var(--accent-soft)" : "var(--accent)",
                color: isSaved ? "var(--accent-text)" : "#ffffff",
              }}
            >
              {isSaved ? <BookmarkCheck className="h-3 w-3" /> : <BookmarkPlus className="h-3 w-3" />}
              {isSaved ? "Saved" : "Save"}
            </button>
          )}
          {onAskPaper && (
            <button
              onClick={() => onAskPaper(p)}
              className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium"
              style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
            >
              <MessageSquareText className="h-3 w-3" /> Ask Paper
            </button>
          )}
          {onCitePaper && (
            <button
              onClick={() => onCitePaper(p)}
              className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium"
              style={{ borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
            >
              <Copy className="h-3 w-3" /> Cite
            </button>
          )}
          {item.pdf_url && (
            <a
              href={item.pdf_url}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium"
              style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
            >
              <FileText className="h-3 w-3" /> PDF
            </a>
          )}
          {item.url && (
            <a
              href={item.url}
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
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-3.5"
        style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
      >
        <div className="flex flex-wrap items-center gap-2">
          {searchPapers && searchPapers.length >= 2 && (
            <div className="flex items-center gap-1 rounded-full p-1" style={{ backgroundColor: "var(--bg-subtle)" }}>
              <button
                onClick={() => setSourceMode("search")}
                className="flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium"
                style={{
                  backgroundColor: sourceMode === "search" ? "var(--bg-surface)" : "transparent",
                  color: sourceMode === "search" ? "var(--text-primary)" : "var(--text-muted)",
                }}
              >
                <Network className="h-3 w-3" /> Search Results ({searchPapers.length})
              </button>
              <button
                onClick={() => setSourceMode("library")}
                className="flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium"
                style={{
                  backgroundColor: sourceMode === "library" ? "var(--bg-surface)" : "transparent",
                  color: sourceMode === "library" ? "var(--text-primary)" : "var(--text-muted)",
                }}
              >
                <Layers className="h-3 w-3" /> Saved Library
              </button>
            </div>
          )}

          <div className="flex items-center gap-1 rounded-full p-1" style={{ backgroundColor: "var(--bg-subtle)" }}>
            {[
              { id: "similarity" as const, label: "Similarity Clusters", icon: Network },
              { id: "timeline" as const, label: "Citation Timeline", icon: GitBranch },
              { id: "lineage" as const, label: "Prior & Recent", icon: Layers },
            ].map((m) => {
              const Icon = m.icon;
              return (
                <button
                  key={m.id}
                  onClick={() => setLayoutMode(m.id)}
                  className="flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium"
                  style={{
                    backgroundColor: layoutMode === m.id ? "var(--bg-surface)" : "transparent",
                    color: layoutMode === m.id ? "var(--text-primary)" : "var(--text-muted)",
                  }}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {layoutMode !== "lineage" && (
          <div className="flex items-center gap-1.5 text-xs">
            {layoutMode === "timeline" && (
              <button
                onClick={() => setShowAllTimelineEdges((v) => !v)}
                className="mr-1 flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium"
                style={{
                  backgroundColor: showAllTimelineEdges ? "var(--accent-soft)" : "var(--bg-subtle)",
                  borderColor: showAllTimelineEdges ? "var(--accent)" : "var(--border-subtle)",
                  color: showAllTimelineEdges ? "var(--accent-text)" : "var(--text-secondary)",
                }}
              >
                <GitBranch className="h-3 w-3" />
                {showAllTimelineEdges ? "All Links: On" : "Links: On Hover"}
              </button>
            )}
            <span className="hidden md:inline mr-1" style={{ color: "var(--text-muted)" }}>
              {graph.nodes.length} papers
            </span>
            <button onClick={() => setZoom((z) => Math.min(1.6, z + 0.15))} className="rounded-full border p-1.5" style={{ borderColor: "var(--border-subtle)" }} title="Zoom in" aria-label="Zoom in">
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button onClick={() => setZoom((z) => Math.max(0.7, z - 0.15))} className="rounded-full border p-1.5" style={{ borderColor: "var(--border-subtle)" }} title="Zoom out" aria-label="Zoom out">
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button onClick={() => setZoom(1)} className="rounded-full border p-1.5" style={{ borderColor: "var(--border-subtle)" }} title="Reset zoom" aria-label="Reset zoom">
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border py-24" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
          <Loader2 className="h-6 w-6 animate-spin" style={{ color: "var(--accent)" }} />
        </div>
      ) : graph.nodes.length === 0 ? (
        <div className="rounded-2xl border p-12 text-center text-xs space-y-2" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)", color: "var(--text-muted)" }}>
          <Network className="h-8 w-8 mx-auto" style={{ color: "var(--accent-text)" }} />
          <div className="text-sm font-semibold" style={{ color: "var(--text-primary)" }}>No papers to map yet</div>
          <p>Run a search in Discover or save papers to your workspace to visualize their similarity clusters and citation timeline.</p>
        </div>
      ) : layoutMode === "lineage" ? (
        <div className="grid gap-5 md:grid-cols-2">
          <div className="rounded-2xl border p-5 space-y-3" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
            <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--accent-text)" }}>
              Prior / Foundational Works ({priorWorksClean.length})
            </div>
            {priorWorksClean.map((pw) => renderLineageCard(pw))}
          </div>
          <div className="rounded-2xl border p-5 space-y-3" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
            <div className="text-xs font-semibold uppercase tracking-wider" style={{ color: "var(--amber)" }}>
              Recent / Emerging Works ({splitCutoffYear}+ · {recentWorksClean.length})
            </div>
            {recentWorksClean.length === 0 ? (
              <div className="text-xs py-6" style={{ color: "var(--text-muted)" }}>
                No papers in this range. Switch Sort to Most Recent in Papers view.
              </div>
            ) : (
              recentWorksClean.map((rw) => renderLineageCard(rw))
            )}
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-5">
          {/* Interactive Graph Canvas */}
          <div className="flex-1 min-w-0 rounded-2xl border p-4 space-y-3 relative overflow-hidden" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
            <div className="overflow-auto">
              <svg
                viewBox="0 0 860 480"
                className="w-full h-auto transition-transform origin-center"
                style={{ transform: `scale(${zoom})` }}
              >
                {layoutMode === "timeline" && (
                  <>
                    {[0, 1, 10, 100, 1000, 10000]
                      .filter((v) => v === 0 || Math.log10(v + 1) <= maxLogCites + 0.15)
                      .map((rawCites) => {
                        const logVal = Math.log10(rawCites + 1);
                        const y = 424 - Math.min(1, logVal / maxLogCites) * 380;
                        return (
                          <g key={rawCites}>
                            <line x1={76} y1={y} x2={824} y2={y} stroke="currentColor" strokeOpacity={rawCites === 0 ? 0.28 : 0.1} strokeDasharray={rawCites === 0 ? undefined : "4 4"} />
                            <text x={66} y={y + 3} textAnchor="end" fontSize="10" fill="currentColor" opacity={0.75}>
                              {formatCites(rawCites)}
                            </text>
                          </g>
                        );
                      })}
                    {timelineYearTicks.map((yr) => {
                      const x = timelineXForYear.get(yr) ?? 430;
                      return (
                        <g key={yr}>
                          <line x1={x} y1={40} x2={x} y2={424} stroke="currentColor" strokeOpacity={0.09} strokeDasharray="4 4" />
                          <text x={x} y={448} textAnchor="middle" fontSize="10" fontWeight="500" fill="currentColor" opacity={0.8}>
                            {yr}
                          </text>
                        </g>
                      );
                    })}
                    <text x={20} y={230} textAnchor="middle" fontSize="10" fontWeight="500" fill="currentColor" opacity={0.65} transform="rotate(-90 20 230)">
                      Citations (Log Scale)
                    </text>
                  </>
                )}

                {/* Curved Edges (In Timeline mode, hidden unless hovered/selected or toggled On!) */}
                {graph.edges.map((e, idx) => {
                  const a = nodeMap.get(e.source);
                  const b = nodeMap.get(e.target);
                  if (!a || !b) return null;
                  const isConnected = focusId && (focusId === a.id || focusId === b.id);
                  if (layoutMode === "timeline" && !showAllTimelineEdges && !isConnected) {
                    return null;
                  }
                  const mx = (a.x + b.x) / 2;
                  const my = (a.y + b.y) / 2 - 18;
                  return (
                    <path
                      key={idx}
                      d={`M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`}
                      fill="none"
                      stroke={isConnected ? "var(--accent)" : "currentColor"}
                      strokeOpacity={focusId ? (isConnected ? 0.85 : 0.06) : Math.min(0.4, 0.14 + e.weight * 0.45)}
                      strokeWidth={isConnected ? 2.2 : 1 + e.weight * 1.3}
                    />
                  );
                })}

                {/* Keyboard-accessible Paper Nodes */}
                {positionedNodes.map((n) => {
                  const isSelected = selectedId === n.id;
                  const isHovered = hoveredId === n.id;
                  const isSaved = savedIds?.has(n.id);
                  const inFocus = !focusId || connectedIds.has(n.id);
                  const showLabel = isSelected || isHovered || (focusId ? connectedIds.has(n.id) : visibleLabelIds.has(n.id));
                  const fill = yearColor(n.year || 2024, minYear, maxYear);

                  return (
                    <g
                      key={n.id}
                      tabIndex={0}
                      role="button"
                      aria-label={`${n.title} (${n.year}, ${n.citations} citations)`}
                      onClick={() => setSelectedId(n.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedId(n.id);
                        }
                      }}
                      onMouseEnter={() => setHoveredId(n.id)}
                      onMouseLeave={() => setHoveredId(null)}
                      onFocus={() => setHoveredId(n.id)}
                      onBlur={() => setHoveredId(null)}
                      className="cursor-pointer transition-opacity outline-none"
                      opacity={inFocus ? 1 : 0.2}
                    >
                      {(isSelected || isSaved) && (
                        <circle
                          cx={n.x}
                          cy={n.y}
                          r={n.r + 4}
                          fill="none"
                          stroke={isSelected ? "var(--amber)" : "var(--accent)"}
                          strokeWidth={2}
                        />
                      )}
                      <circle cx={n.x} cy={n.y} r={n.r} fill={fill} stroke="var(--bg-surface)" strokeWidth={2} />
                      {showLabel && (
                        <text
                          x={n.x}
                          y={n.y + n.r + 13}
                          textAnchor="middle"
                          fontSize="10"
                          fontWeight={isSelected || isHovered ? "600" : "500"}
                          fill="currentColor"
                        >
                          {n.short_label}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-[11px]" style={{ borderColor: "var(--border-subtle)", color: "var(--text-muted)" }}>
              <div className="flex items-center gap-4">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: "rgb(99, 102, 241)" }} />
                  Older ({minYear})
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: "rgb(57, 152, 190)" }} />
                  Mid ({Math.round((minYear + maxYear) / 2)})
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: "rgb(15, 203, 140)" }} />
                  Recent ({maxYear})
                </span>
                <span>Size = Citations</span>
              </div>
              {hoveredNode && (
                <div className="truncate max-w-md font-medium" style={{ color: "var(--text-primary)" }}>
                  {hoveredNode.title} ({hoveredNode.citations.toLocaleString()} citations)
                </div>
              )}
            </div>
          </div>

          {selectedNode && (
            <>
              <div className="fixed inset-x-0 top-16 bottom-0 z-40 bg-black/40 lg:hidden" onClick={() => setSelectedId(null)} />
              <aside
                role="dialog"
                aria-modal="true"
                aria-label="Paper Node Inspector"
                className="fixed top-16 bottom-0 right-0 lg:inset-auto z-50 w-full max-w-sm lg:z-auto lg:w-84 lg:max-w-none shrink-0 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] overflow-y-auto flex flex-col border-l lg:border lg:rounded-2xl p-4 space-y-3 shadow-2xl lg:shadow-none"
                style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
              >
                <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: "var(--border-subtle)" }}>
                  <span className="text-xs font-semibold" style={{ color: "var(--accent-text)" }}>
                    Paper Node Inspector
                  </span>
                  <button onClick={() => setSelectedId(null)} className="p-2 -mr-1" aria-label="Close node inspector">
                    <X className="h-4 w-4" style={{ color: "var(--text-muted)" }} />
                  </button>
                </div>

                <h4 className="font-serif-academic text-sm font-semibold leading-snug">{selectedNode.title}</h4>
                <div className="text-xs" style={{ color: "var(--text-muted)" }}>
                  {selectedNode.short_label} · {selectedNode.venue || "Scholarly Index"} · {selectedNode.citations.toLocaleString()} citations
                </div>

                {selectedNode.abstract && (
                  <p className="text-xs leading-relaxed line-clamp-5" style={{ color: "var(--text-secondary)" }}>
                    {selectedNode.abstract}
                  </p>
                )}

                <div className="flex flex-wrap gap-2 pt-2 border-t" style={{ borderColor: "var(--border-subtle)" }}>
                  {onSavePaper && (
                    <button
                      onClick={() => onSavePaper(toPaper(selectedNode))}
                      disabled={savedIds?.has(selectedNode.id)}
                      className="flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium"
                      style={{
                        backgroundColor: savedIds?.has(selectedNode.id) ? "var(--accent-soft)" : "var(--accent)",
                        color: savedIds?.has(selectedNode.id) ? "var(--accent-text)" : "#ffffff",
                      }}
                    >
                      {savedIds?.has(selectedNode.id) ? <BookmarkCheck className="h-3.5 w-3.5" /> : <BookmarkPlus className="h-3.5 w-3.5" />}
                      {savedIds?.has(selectedNode.id) ? "Saved" : "Save"}
                    </button>
                  )}

                  {onAskPaper && (
                    <button
                      onClick={() => onAskPaper(toPaper(selectedNode))}
                      className="flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium"
                      style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                    >
                      <MessageSquareText className="h-3.5 w-3.5" /> Ask Paper
                    </button>
                  )}

                  {onCitePaper && (
                    <button
                      onClick={() => onCitePaper(toPaper(selectedNode))}
                      className="flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <Copy className="h-3.5 w-3.5" /> Cite
                    </button>
                  )}

                  <button
                    onClick={() => handleGrowCitations(selectedNode)}
                    disabled={growing}
                    className="flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium"
                    style={{ borderColor: "var(--border-subtle)" }}
                  >
                    {growing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Maximize2 className="h-3.5 w-3.5" />}
                    Grow Map
                  </button>

                  {selectedNode.pdf_url && (
                    <a
                      href={selectedNode.pdf_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium"
                      style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                    >
                      <FileText className="h-3.5 w-3.5" /> PDF
                    </a>
                  )}

                  {selectedNode.url && (
                    <a
                      href={selectedNode.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium"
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
      )}
    </div>
  );
}
