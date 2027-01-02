"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Code2,
  Compass,
  Copy,
  Database,
  FileSearch,
  Loader2,
  MessageSquareText,
  Play,
  Sparkles,
  Table2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { ModernChart } from "@/components/ModernChart";
import { PdfAnalysisView } from "@/components/modules/PdfAnalysisView";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { api } from "@/lib/api";
import { useWorkspace } from "@/context/WorkspaceContext";
import type { AutoDiscoveryExperiment, AutoDiscoveryReport, ChartSpec, DataAnalysisResult, Dataset } from "@/lib/types";

function friendlyType(dtype: string): string {
  const d = dtype.toLowerCase();
  if (d.includes("int") || d.includes("float")) return "Number";
  if (d.includes("bool")) return "Yes / No";
  if (d.includes("date") || d.includes("time")) return "Date / Time";
  return "Text";
}

function SimpleSvgChart({ chart }: { chart: ChartSpec }) {
  const w = 520;
  const h = 210;
  const pad = 36;
  const yNums = chart.y.map((v) => Number(v) || 0);
  const maxY = Math.max(...yNums, 1);
  const minY = Math.min(...yNums, 0);
  const spanY = maxY - minY || 1;

  return (
    <div className="rounded-xl border p-4" style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}>
      <div className="mb-2 text-xs font-semibold">{chart.title}</div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto">
        <line x1={pad} y1={h - pad} x2={w - 16} y2={h - pad} stroke="currentColor" strokeOpacity={0.25} />
        <line x1={pad} y1={16} x2={pad} y2={h - pad} stroke="currentColor" strokeOpacity={0.25} />

        {chart.type === "bar" &&
          chart.x.slice(0, 16).map((label, idx) => {
            const count = Math.min(chart.x.length, 16);
            const bw = Math.max(10, (w - pad - 24) / count - 6);
            const x = pad + 8 + idx * ((w - pad - 24) / count);
            const val = yNums[idx] ?? 0;
            const barH = ((val - minY) / spanY) * (h - pad - 24);
            return (
              <g key={idx}>
                <rect x={x} y={h - pad - barH} width={bw} height={Math.max(2, barH)} rx={3} fill="var(--accent)" fillOpacity={0.85} />
                <text x={x + bw / 2} y={h - 14} textAnchor="middle" fontSize="9" fill="currentColor" opacity={0.75}>
                  {String(label).slice(0, 14)}
                </text>
              </g>
            );
          })}

        {chart.type !== "bar" &&
          chart.x.slice(0, 80).map((xv, idx) => {
            const xNums = chart.x.map((v) => Number(v) || 0);
            const minX = Math.min(...xNums, 0);
            const spanX = Math.max(...xNums, 1) - minX || 1;
            const cx = pad + 8 + (((Number(xv) || 0) - minX) / spanX) * (w - pad - 28);
            const cy = h - pad - (((yNums[idx] ?? 0) - minY) / spanY) * (h - pad - 24);
            return <circle key={idx} cx={cx} cy={cy} r={3.5} fill="var(--accent)" fillOpacity={0.8} />;
          })}

        <text x={pad - 4} y={24} textAnchor="end" fontSize="9" fill="currentColor" opacity={0.65}>
          {Math.round(maxY * 10) / 10}
        </text>
        <text x={pad - 4} y={h - pad} textAnchor="end" fontSize="9" fill="currentColor" opacity={0.65}>
          {Math.round(minY * 10) / 10}
        </text>
      </svg>
      <div className="mt-1 flex justify-between text-[10px]" style={{ color: "var(--text-muted)" }}>
        <span>{chart.x_label}</span>
        <span>{chart.y_label}</span>
      </div>
    </div>
  );
}

export function AnalyzeHub() {
  const { activeProject, refreshProjects, notify, queuedAnalyzeTab, setQueuedAnalyzeTab } = useWorkspace();
  const [subTab, setSubTabState] = useState<"pdfs" | "data">("data");

  const setSubTab = (tab: "pdfs" | "data") => {
    setSubTabState(tab);
    if (typeof window !== "undefined") {
      localStorage.setItem("evidelo_analyze_subtab", tab);
    }
  };

  useEffect(() => {
    if (queuedAnalyzeTab) {
      setSubTab(queuedAnalyzeTab);
      setQueuedAnalyzeTab(null);
    } else if (typeof window !== "undefined") {
      const saved = localStorage.getItem("evidelo_analyze_subtab");
      if (saved === "pdfs" || saved === "data") setSubTabState(saved);
    }
  }, [queuedAnalyzeTab, setQueuedAnalyzeTab]);

  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [selected, setSelected] = useState<Dataset | null>(null);
  const [tableView, setTableView] = useState<"preview" | "summary">("preview");
  const [dataMode, setDataMode] = useState<"ask" | "discover">("ask");
  const [uploading, setUploading] = useState(false);

  const [prompt, setPrompt] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [results, setResults] = useState<DataAnalysisResult[]>([]);
  const [showCodeId, setShowCodeId] = useState<string | null>(null);

  const [context, setContext] = useState("");
  const [targetColumn, setTargetColumn] = useState<string>("");
  const [discovering, setDiscovering] = useState(false);
  const [discoveryReport, setDiscoveryReport] = useState<AutoDiscoveryReport | null>(null);
  const [selectedExp, setSelectedExp] = useState<AutoDiscoveryExperiment | null>(null);

  const loadDatasets = async () => {
    if (!activeProject) return;
    const list = await api.listDatasets(activeProject.id);
    // Deduplicate by dataset name so UI never shows duplicate entries
    const seen = new Set<string>();
    const unique = list.filter((d) => {
      if (seen.has(d.name)) return false;
      seen.add(d.name);
      return true;
    });
    setDatasets(unique);
    if (unique[0] && !selected) setSelected(unique[0]);
  };

  useEffect(() => {
    loadDatasets();
  }, [activeProject]);

  useEffect(() => {
    setResults([]);
    setDiscoveryReport(null);
    setSelectedExp(null);
    setShowCodeId(null);
    setTargetColumn("");
  }, [selected?.id]);

  useEffect(() => {
    if (!selectedExp) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedExp(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedExp]);

  const handleDeleteDataset = async () => {
    if (!selected) return;
    const idToDelete = selected.id;
    const nameToDelete = selected.name;
    try {
      await api.deleteDataset(idToDelete);
      const remaining = datasets.filter((d) => d.id !== idToDelete);
      setDatasets(remaining);
      setSelected(remaining[0] || null);
      await refreshProjects();
      notify(`Deleted "${nameToDelete}"`, "info");
    } catch {
      notify("Failed to delete dataset", "error");
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeProject) return;
    setUploading(true);
    try {
      const ds = await api.uploadDataset(activeProject.id, file);
      await loadDatasets();
      await refreshProjects();
      setSelected(ds);
      notify(`Loaded "${ds.name}" (${ds.row_count} rows)`, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Upload failed", "error");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const handleLoadSample = async () => {
    if (!activeProject) return;
    setUploading(true);
    try {
      const ds = await api.createSampleDataset(activeProject.id);
      await loadDatasets();
      await refreshProjects();
      setSelected(ds);
      notify("Loaded sample Solar Microgrid dataset", "success");
    } catch {
      notify("Failed to load sample dataset", "error");
    } finally {
      setUploading(false);
    }
  };

  const handleAnalyze = async (e?: React.FormEvent, overridePrompt?: string) => {
    e?.preventDefault();
    const q = (overridePrompt ?? prompt).trim();
    if (!selected || !q) return;
    if (overridePrompt) setPrompt(overridePrompt);
    setAnalyzing(true);
    try {
      const res = await api.analyzeDataset(selected.id, q);
      const stamped = { ...res, id: res.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` };
      setResults((prev) => [stamped, ...prev]);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Analysis failed", "error");
    } finally {
      setAnalyzing(false);
    }
  };

  const handleAutoDiscover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setDiscovering(true);
    try {
      const res = await api.runAutoDiscovery(selected.id, context, targetColumn || null);
      setDiscoveryReport(res);
      if (res.experiments[0]) setSelectedExp(res.experiments[0]);
      notify(`Checked ${res.total_tests_run} patterns across your dataset`, "success");
    } catch {
      notify("Pattern discovery failed", "error");
    } finally {
      setDiscovering(false);
    }
  };

  const previewKeys = useMemo(() => {
    if (!selected?.profile.preview?.length) return [];
    return Object.keys(selected.profile.preview[0]);
  }, [selected]);

  const starterQuestions = useMemo(() => {
    if (!selected) return [];
    const nums = selected.profile.numeric_columns;
    const cats = selected.profile.categorical_columns;
    const target = nums[nums.length - 1];
    const qs: string[] = [];
    if (target && nums.length >= 2) qs.push(`Which variables have the strongest relationship with ${target}?`);
    if (target && cats.length >= 1) qs.push(`Compare average ${target} across ${cats[0]}`);
    if (target) qs.push(`Check the distribution and outliers of ${target}`);
    return qs;
  }, [selected]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Centered Sub-Pill Switcher */}
      <div className="flex justify-center">
        <div className="inline-flex rounded-full border p-1" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
          {[
            { id: "data" as const, label: "Spreadsheets & Data", icon: BarChart3 },
            { id: "pdfs" as const, label: "PDF Documents", icon: FileSearch },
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

      {subTab === "pdfs" ? (
        <PdfAnalysisView />
      ) : (
        <div className="space-y-5">
          {/* Dataset Selector & Upload Bar */}
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4"
            style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
          >
            <div className="flex items-center gap-2.5 min-w-[220px] flex-1">
              <Database className="h-4 w-4 shrink-0" style={{ color: "var(--accent-text)" }} />
              {datasets.length > 0 ? (
                <CustomSelect
                  value={selected?.id || ""}
                  onChange={(val) => setSelected(datasets.find((d) => d.id === val) || null)}
                  ariaLabel="Select dataset"
                  className="min-w-0 max-w-full"
                  options={datasets.map((d) => ({
                    value: d.id,
                    label: `${d.name} (${d.row_count} rows · ${d.column_count} cols)`,
                  }))}
                />
              ) : (
                <span className="text-xs" style={{ color: "var(--text-muted)" }}>
                  No spreadsheet uploaded yet
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {selected && (
                <button
                  type="button"
                  onClick={handleDeleteDataset}
                  className="flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-medium text-rose-500 hover:bg-rose-500/10"
                  style={{ borderColor: "var(--border-subtle)" }}
                  title="Delete selected dataset"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </button>
              )}
              {datasets.length === 0 && (
                <button
                  onClick={handleLoadSample}
                  disabled={uploading}
                  className="flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium"
                  style={{ borderColor: "var(--border-subtle)", color: "var(--accent-text)" }}
                >
                  <Sparkles className="h-3.5 w-3.5" /> Try Sample Solar Data
                </button>
              )}
              <label
                className="flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold text-white"
                style={{ backgroundColor: "var(--accent)" }}
              >
                {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                Upload CSV / Excel
                <input type="file" accept=".csv,.xlsx,.xls,.json,.parquet" onChange={handleUpload} className="hidden" />
              </label>
            </div>
          </div>

          {!selected ? (
            <div className="rounded-2xl border p-12 text-center space-y-3" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
              <BarChart3 className="h-8 w-8 mx-auto" style={{ color: "var(--accent-text)" }} />
              <div className="text-sm font-semibold">Upload a spreadsheet to start analyzing</div>
              <p className="text-xs max-w-md mx-auto" style={{ color: "var(--text-muted)" }}>
                Ask questions in plain English, generate charts automatically, or let Evidelo scan your data for statistically supported patterns.
              </p>
              <button
                onClick={handleLoadSample}
                className="rounded-full px-4 py-2 text-xs font-semibold text-white"
                style={{ backgroundColor: "var(--accent)" }}
              >
                Load Sample Solar Microgrid Dataset
              </button>
            </div>
          ) : (
            <>
              {/* Clean Preview Rows vs Column Summary Card */}
              <div className="rounded-2xl border p-5 space-y-3" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold">
                    {selected.name}{" "}
                    <span className="font-normal" style={{ color: "var(--text-muted)" }}>
                      · {selected.row_count} rows · {selected.column_count} columns ·{" "}
                      {selected.profile.duplicate_rows === 1 ? "1 duplicate" : `${selected.profile.duplicate_rows} duplicates`}
                    </span>
                  </div>
                  <div className="flex gap-1 rounded-full p-0.5 text-xs" style={{ backgroundColor: "var(--bg-subtle)" }}>
                    <button
                      onClick={() => setTableView("preview")}
                      className="rounded-full px-3 py-1 font-medium"
                      style={{
                        backgroundColor: tableView === "preview" ? "var(--bg-surface)" : "transparent",
                        color: tableView === "preview" ? "var(--text-primary)" : "var(--text-muted)",
                      }}
                    >
                      Preview Rows
                    </button>
                    <button
                      onClick={() => setTableView("summary")}
                      className="rounded-full px-3 py-1 font-medium"
                      style={{
                        backgroundColor: tableView === "summary" ? "var(--bg-surface)" : "transparent",
                        color: tableView === "summary" ? "var(--text-primary)" : "var(--text-muted)",
                      }}
                    >
                      Column Summary
                    </button>
                  </div>
                </div>

                {tableView === "preview" ? (
                  <div className="space-y-1.5">
                    <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                      Showing {Math.min(8, selected.profile.preview.length)} of {selected.row_count} rows
                    </div>
                    <div className="overflow-x-auto max-h-72">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b" style={{ borderColor: "var(--border-subtle)" }}>
                          {previewKeys.map((k) => (
                            <th key={k} className="p-2 text-left font-semibold whitespace-nowrap">
                              {k}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {selected.profile.preview.slice(0, 8).map((row, rIdx) => (
                          <tr key={rIdx} className="border-b" style={{ borderColor: "var(--border-subtle)" }}>
                            {previewKeys.map((k) => (
                              <td key={k} className="p-2 whitespace-nowrap" style={{ color: "var(--text-secondary)" }}>
                                {String(row[k] ?? "—")}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b" style={{ borderColor: "var(--border-subtle)" }}>
                          <th className="p-2 text-left">Column</th>
                          <th className="p-2 text-left">Type</th>
                          <th className="p-2 text-left">Missing</th>
                          <th className="p-2 text-left">Average</th>
                          <th className="p-2 text-left">Std Dev</th>
                          <th className="p-2 text-left">Range</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selected.profile.columns.map((c) => (
                          <tr key={c.name} className="border-b" style={{ borderColor: "var(--border-subtle)" }}>
                            <td className="p-2 font-medium">{c.name}</td>
                            <td className="p-2" style={{ color: "var(--text-muted)" }}>{friendlyType(c.dtype)}</td>
                            <td className="p-2">{c.missing} ({c.missing_pct}%)</td>
                            <td className="p-2">{c.mean ?? "—"}</td>
                            <td className="p-2">{c.std ?? "—"}</td>
                            <td className="p-2">{c.min !== undefined ? `${c.min} – ${c.max}` : `${c.unique} unique`}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Analysis Mode Switcher: Ask Questions vs Auto-Discover Patterns */}
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setDataMode("ask")}
                  className="flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium"
                  style={{
                    backgroundColor: dataMode === "ask" ? "var(--accent-soft)" : "var(--bg-surface)",
                    color: dataMode === "ask" ? "var(--accent-text)" : "var(--text-secondary)",
                  }}
                >
                  <MessageSquareText className="h-3.5 w-3.5" /> Ask Questions
                </button>
                <button
                  onClick={() => setDataMode("discover")}
                  className="flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium"
                  style={{
                    backgroundColor: dataMode === "discover" ? "var(--accent-soft)" : "var(--bg-surface)",
                    color: dataMode === "discover" ? "var(--accent-text)" : "var(--text-secondary)",
                  }}
                >
                  <Compass className="h-3.5 w-3.5" /> Auto-Discover Patterns
                </button>
              </div>

              {dataMode === "ask" ? (
                <div className="space-y-4">
                  <div className="rounded-2xl border p-4 space-y-3" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
                    <form onSubmit={(e) => handleAnalyze(e)} className="flex flex-col sm:flex-row gap-2">
                      <input
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        placeholder="Ask about this dataset..."
                        className="flex-1 rounded-xl border px-3.5 py-2 text-sm outline-none"
                        style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
                      />
                      <button
                        type="submit"
                        disabled={analyzing || !prompt.trim()}
                        className="flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                        style={{ backgroundColor: "var(--accent)" }}
                      >
                        {analyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                        Analyze
                      </button>
                    </form>
                    <div className="flex flex-wrap gap-1.5">
                      {starterQuestions.map((sq) => (
                        <button
                          key={sq}
                          onClick={() => handleAnalyze(undefined, sq)}
                          className="rounded-full border px-3 py-1 text-[11px] transition-colors hover:opacity-80"
                          style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
                        >
                          {sq}
                        </button>
                      ))}
                    </div>
                  </div>

                  {results.map((r, idx) => {
                    const rKey = r.id || `${r.prompt}-${idx}`;
                    const isCodeOpen = showCodeId === rKey;
                    const resEntries = r.result ? Object.entries(r.result) : [];
                    return (
                      <div key={rKey} className="rounded-2xl border p-5 space-y-4" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="text-xs font-semibold" style={{ color: "var(--accent-text)" }}>
                              {r.prompt}
                            </div>
                            <p className="mt-1 text-sm" style={{ color: "var(--text-secondary)" }}>
                              {r.explanation}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(r.code);
                                notify("Copied Python code", "success");
                              }}
                              className="flex items-center gap-1 rounded-full border px-3 py-1 text-xs"
                              style={{ borderColor: "var(--border-subtle)" }}
                            >
                              <Copy className="h-3.5 w-3.5" /> Copy
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowCodeId(isCodeOpen ? null : rKey)}
                              className="flex items-center gap-1 rounded-full border px-3 py-1 text-xs"
                              style={{ borderColor: "var(--border-subtle)" }}
                            >
                              <Code2 className="h-3.5 w-3.5" /> {isCodeOpen ? "Hide Code" : "View Code"}
                            </button>
                          </div>
                        </div>

                        {resEntries.length > 0 && (
                          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            {resEntries.map(([k, v]) => (
                              <div key={k} className="rounded-xl border px-3 py-2 text-xs" style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}>
                                <div className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: "var(--text-muted)" }}>
                                  {k.replace(/_/g, " ")}
                                </div>
                                <div className="mt-0.5 font-mono-code text-[11px] break-all">
                                  {typeof v === "object" && v !== null
                                    ? Object.entries(v as Record<string, unknown>)
                                        .map(([sk, sv]) => `${sk}: ${sv}`)
                                        .join(" · ")
                                    : String(v)}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {isCodeOpen && (
                          <pre className="overflow-x-auto rounded-xl p-3 text-xs font-mono-code" style={{ backgroundColor: "var(--bg-subtle)" }}>
                            {r.code}
                          </pre>
                        )}

                      {r.error && (
                        <div className="rounded-xl border p-3 text-xs" style={{ backgroundColor: "var(--danger-soft)", borderColor: "var(--danger)", color: "var(--danger)" }}>
                          Analysis note: {r.error}
                        </div>
                      )}

                      {r.chart && <ModernChart chart={r.chart} />}
                    </div>
                    );
                  })}
                </div>
              ) : (
                <div className="flex items-start gap-6">
                  <div className="flex-1 min-w-0 space-y-4">
                    <form
                      onSubmit={handleAutoDiscover}
                      className="rounded-2xl border p-4 flex flex-wrap items-center gap-2"
                      style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                    >
                      <input
                        value={context}
                        onChange={(e) => setContext(e.target.value)}
                        placeholder="Describe what you want to discover..."
                        className="flex-1 min-w-[220px] rounded-xl border px-3.5 py-2 text-xs outline-none"
                        style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
                      />
                      <CustomSelect
                        value={targetColumn}
                        onChange={setTargetColumn}
                        ariaLabel="Target column"
                        options={[
                          { value: "", label: "All Columns" },
                          ...(selected.profile?.columns || []).map((c) => ({
                            value: c.name,
                            label: c.name,
                          })),
                        ]}
                      />
                      <button
                        type="submit"
                        disabled={discovering}
                        className="flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white"
                        style={{ backgroundColor: "var(--accent)" }}
                      >
                        {discovering ? <Loader2 className="h-4 w-4 animate-spin" /> : <Compass className="h-4 w-4" />}
                        {discovering ? "Scanning..." : "Scan for Patterns"}
                      </button>
                    </form>

                    {discoveryReport && (
                      <>
                        <div className="flex items-center gap-2 rounded-xl border p-3.5 text-xs" style={{ backgroundColor: "var(--amber-soft)", borderColor: "var(--amber)", color: "var(--amber)" }}>
                          <AlertTriangle className="h-4 w-4 shrink-0" />
                          <span>
                            Found <strong>{discoveryReport.significant_fdr_count}</strong> statistically supported patterns out of {discoveryReport.total_tests_run} tests. Note: Correlation does not prove causation.
                          </span>
                        </div>

                        <div className="rounded-2xl border overflow-hidden" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}>
                          <div className="divide-y" style={{ borderColor: "var(--border-subtle)" }}>
                            {discoveryReport.experiments.map((exp) => (
                              <button
                                key={exp.id}
                                onClick={() => setSelectedExp(exp)}
                                className="w-full p-4 text-left flex items-center justify-between gap-4 transition-colors hover:bg-[var(--bg-hover)]"
                                style={{ backgroundColor: selectedExp?.id === exp.id ? "var(--accent-soft)" : "transparent" }}
                              >
                                <div className="space-y-1">
                                  <div className="text-xs font-semibold">{exp.hypothesis}</div>
                                  <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                                    {exp.test_type} · {exp.status}
                                  </div>
                                </div>
                                <div className="text-right shrink-0 text-xs font-mono-code">
                                  <div>Confidence {Math.round(exp.belief_after * 100)}%</div>
                                  <div className="text-[10px]" style={{ color: "var(--text-muted)" }}>
                                    q = {exp.fdr_q_value}
                                  </div>
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                  </div>

                  {selectedExp && (
                    <>
                      <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setSelectedExp(null)} />
                      <aside
                        role="dialog"
                        aria-modal="true"
                        aria-label="Pattern Details"
                        className="fixed inset-y-0 right-0 lg:inset-auto z-50 w-full max-w-sm lg:z-auto lg:w-80 lg:max-w-none shrink-0 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] overflow-y-auto flex flex-col border-l lg:border lg:rounded-2xl p-4 space-y-3 shadow-2xl lg:shadow-none"
                        style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                      >
                      <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: "var(--border-subtle)" }}>
                        <span className="text-xs font-semibold" style={{ color: "var(--accent-text)" }}>
                          Pattern Details
                        </span>
                        <button onClick={() => setSelectedExp(null)} className="p-2 -mr-1" aria-label="Close pattern details">
                          <X className="h-4 w-4" style={{ color: "var(--text-muted)" }} />
                        </button>
                      </div>
                      <div className="text-xs font-semibold leading-snug">{selectedExp.hypothesis}</div>
                      <div className="rounded-xl p-3 space-y-1.5 text-xs" style={{ backgroundColor: "var(--bg-subtle)" }}>
                        <div className="flex justify-between">
                          <span>Before: {Math.round(selectedExp.belief_before * 100)}%</span>
                          <span style={{ color: "var(--accent-text)" }}>After: {Math.round(selectedExp.belief_after * 100)}%</span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-300 dark:bg-slate-700 overflow-hidden">
                          <div className="h-2 rounded-full" style={{ width: `${selectedExp.belief_after * 100}%`, backgroundColor: "var(--accent)" }} />
                        </div>
                      </div>
                      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                        {selectedExp.finding}
                      </p>
                      <div className="rounded-xl p-3 space-y-1 text-[11px] font-mono-code" style={{ backgroundColor: "var(--bg-subtle)", color: "var(--text-muted)" }}>
                        <div>Test: {selectedExp.test_type}</div>
                        <div>Statistic: {selectedExp.statistic} · n = {selectedExp.n}</div>
                        <div>p = {selectedExp.p_value} · FDR q = {selectedExp.fdr_q_value}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDataMode("ask");
                          handleAnalyze(undefined, selectedExp.hypothesis);
                        }}
                        className="w-full flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold text-white"
                        style={{ backgroundColor: "var(--accent)" }}
                      >
                        <Play className="h-3.5 w-3.5" /> Run Follow-Up Analysis
                      </button>
                      </aside>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
