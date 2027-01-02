"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Atom,
  BookOpen,
  Check,
  ChevronDown,
  Compass,
  FileText,
  FolderKanban,
  Library,
  Microscope,
  Moon,
  PanelLeft,
  Pencil,
  Plus,
  Sparkles,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { ChatSidebar } from "@/components/ChatSidebar";
import { useWorkspace } from "@/context/WorkspaceContext";
import type { PillarId } from "@/lib/types";

const PILLARS: { id: PillarId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "discover", label: "Discover", icon: Compass },
  { id: "synthesize", label: "Synthesize", icon: BookOpen },
  { id: "analyze", label: "Analyze", icon: Microscope },
  { id: "library", label: "Library & Write", icon: Library },
];

function detectResearchField(title: string): string {
  const t = title.toLowerCase();
  if (/(crispr|gene|clinic|patient|medical|biomed|health|cancer|drug|protein|therapy|disease|hospital|pubmed|malaria|microscopy|diagnos|vaccine|antibiotic)/.test(t)) {
    return "Biomedical Science & Healthcare";
  }
  if (/(solar|wind|microgrid|renewable|climate|energy|battery|carbon|photovoltaic|emission|sustainability)/.test(t)) {
    return "Renewable Energy & Climate Science";
  }
  if (/(llm|language model|rag|neural|machine learning|deep learning|ai |artificial intelligence|transformer|nlp|computer|algorithm|software)/.test(t)) {
    return "Computer Science & AI";
  }
  if (/(regression|statistics|statistical|dataset|econometric|probability|bayesian|data science|forecasting)/.test(t)) {
    return "Data Science & Statistics";
  }
  if (/(maize|crop|drought|soil|agricult|irrigation|farm|food security)/.test(t)) {
    return "Agriculture & Food Security";
  }
  if (/(mobile money|financial|economic|policy|rural|household|education|social|governance|market|trade)/.test(t)) {
    return "Social Sciences & Economics";
  }
  if (/(robot|sensor|hardware|iot|circuit|mechanical|civil|engineering|grid)/.test(t)) {
    return "Engineering & Technology";
  }
  return "Interdisciplinary";
}

export function TopNavShell({ children }: { children: React.ReactNode }) {
  const {
    activePillar,
    setActivePillar,
    projects,
    activeProject,
    setActiveProjectId,
    refreshProjects,
    theme,
    toggleTheme,
    notify,
    toasts,
    chats,
    activeChatId,
    startNewChat,
    refreshChats,
    sidebarOpen,
    setSidebarOpen,
  } = useWorkspace();

  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [showNewProject, setShowNewProject] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const wsMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setProjectMenuOpen(false);
        setShowNewProject(false);
        setConfirmDeleteId(null);
        setRenamingId(null);
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (projectMenuOpen && wsMenuRef.current && !wsMenuRef.current.contains(e.target as Node)) {
        setProjectMenuOpen(false);
        setRenamingId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onMouseDown);
    };
  }, [projectMenuOpen]);

  const handleRenameProject = async (id: string) => {
    const trimmed = renameText.trim();
    if (!trimmed) return;
    try {
      await api.updateProject(id, { title: trimmed });
      await refreshProjects();
      setRenamingId(null);
      notify(`Renamed workspace to "${trimmed}"`, "success");
    } catch {
      notify("Failed to rename workspace", "error");
    }
  };

  const handleInstantNewThread = async () => {
    try {
      const created = await api.createProject({
        title: "My Research Workspace",
        description: "Auto-titled research workspace.",
        discipline: "Interdisciplinary",
        research_questions: [],
      });
      await refreshProjects();
      setActiveProjectId(created.id);
      setProjectMenuOpen(false);
      notify("Started a new research workspace — it will auto-title on your first query", "info");
    } catch {
      notify("Could not create workspace", "error");
    }
  };

  const detectedField = detectResearchField(newTitle);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    setCreating(true);
    try {
      const created = await api.createProject({
        title: newTitle.trim(),
        description: "",
        discipline: detectedField,
        research_questions: [],
      });
      await refreshProjects();
      setActiveProjectId(created.id);
      setNewTitle("");
      setShowNewProject(false);
      setProjectMenuOpen(false);
      notify(`Created "${created.title}" (${detectedField})`, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Failed to create project", "error");
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteProject = async (id: string) => {
    if (projects.length <= 1) {
      notify("Keep at least one active workspace", "info");
      return;
    }
    const activeChat = chats.find((c) => c.id === activeChatId);
    await api.deleteProject(id);
    setConfirmDeleteId(null);
    if (activeChat?.project_id === id || activeProject?.id === id) {
      startNewChat(null);
    }
    await Promise.all([refreshProjects(), refreshChats()]);
    notify("Project deleted", "info");
  };

  const targetDeleteProject = projects.find((p) => p.id === confirmDeleteId);

  return (
    <div className="min-h-screen flex flex-col overflow-x-clip" style={{ backgroundColor: "var(--bg-canvas)", color: "var(--text-primary)" }}>
      <header
        className="sticky top-0 z-40 border-b backdrop-blur-md"
        style={{ backgroundColor: "color-mix(in srgb, var(--bg-surface) 92%, transparent)", borderColor: "var(--border-subtle)" }}
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-3 sm:px-6 py-2.5 lg:h-16 lg:py-0">
          {/* Left: Sidebar Toggle + Brand + Workspace Switcher */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              title={sidebarOpen ? "Close sidebar" : "Open chats & projects sidebar"}
              aria-label={sidebarOpen ? "Close sidebar" : "Open sidebar"}
              className="flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:opacity-80 shrink-0"
              style={{
                backgroundColor: sidebarOpen ? "var(--accent-soft)" : "var(--bg-subtle)",
                borderColor: sidebarOpen ? "var(--accent)" : "var(--border-subtle)",
                color: sidebarOpen ? "var(--accent-text)" : "var(--text-secondary)",
              }}
            >
              <PanelLeft className="h-4 w-4" />
            </button>
            <button
              onClick={() => setActivePillar("discover")}
              className="flex items-center gap-2.5 shrink-0 group"
            >
              <svg
                viewBox="0 0 64 64"
                fill="none"
                aria-hidden="true"
                className="h-8 w-8 shrink-0 shadow-sm transition-transform duration-200 group-hover:scale-105"
              >
                <defs>
                  <linearGradient id="evideloNavBg" x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#4F46E5" />
                    <stop offset="55%" stopColor="#6D28D9" />
                    <stop offset="100%" stopColor="#0891B2" />
                  </linearGradient>
                  <linearGradient id="evideloNavAccent" x1="16" y1="18" x2="48" y2="46" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#FFFFFF" />
                    <stop offset="100%" stopColor="#BAE6FD" />
                  </linearGradient>
                </defs>
                <rect x="2" y="2" width="60" height="60" rx="16" fill="url(#evideloNavBg)" />
                <rect x="2.75" y="2.75" width="58.5" height="58.5" rx="15.25" stroke="white" strokeOpacity="0.22" strokeWidth="1.5" />
                <path d="M19 20 C 31 15, 43 22, 46 32 C 43 42, 31 49, 19 44" stroke="#67E8F9" strokeOpacity="0.5" strokeWidth="2" strokeLinecap="round" />
                <path d="M19 20 H41" stroke="url(#evideloNavAccent)" strokeWidth="4.5" strokeLinecap="round" />
                <path d="M19 32 H35" stroke="url(#evideloNavAccent)" strokeWidth="4.5" strokeLinecap="round" />
                <path d="M19 44 H41" stroke="url(#evideloNavAccent)" strokeWidth="4.5" strokeLinecap="round" />
                <path d="M19 20 V44" stroke="url(#evideloNavAccent)" strokeWidth="4.5" strokeLinecap="round" />
                <circle cx="44" cy="20" r="3.5" fill="#67E8F9" />
                <circle cx="46" cy="32" r="3" fill="#FFFFFF" />
                <circle cx="44" cy="44" r="3.5" fill="#67E8F9" />
              </svg>
              <span className="text-base font-bold tracking-tight">Evidelo</span>
            </button>

            <span className="text-sm hidden sm:inline" style={{ color: "var(--border-strong)" }}>
              /
            </span>

            <div ref={wsMenuRef} className="relative">
              <button
                onClick={() => setProjectMenuOpen((o) => !o)}
                aria-expanded={projectMenuOpen}
                className="flex items-center gap-1.5 rounded-full border px-2.5 sm:px-3 py-1.5 text-xs font-medium transition-colors hover:opacity-85 max-w-[160px] sm:max-w-[220px]"
                style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
              >
                <FolderKanban className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--accent-text)" }} />
                <span className="truncate">{activeProject?.title || "Workspace"}</span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
              </button>

              {projectMenuOpen && (
                <div
                  className="fixed inset-x-3 top-14 sm:absolute sm:inset-x-auto sm:left-0 sm:top-auto sm:mt-2 sm:w-80 rounded-xl border p-2 shadow-xl z-50"
                  style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
                >
                  <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--text-muted)" }}>
                    Research Workspaces
                  </div>
                  <div className="max-h-56 overflow-y-auto space-y-0.5">
                    {projects.map((p) => (
                      <div key={p.id} className="flex items-center gap-1">
                        {renamingId === p.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              handleRenameProject(p.id);
                            }}
                            className="flex flex-1 items-center gap-1 px-1.5 py-1"
                          >
                            <input
                              autoFocus
                              value={renameText}
                              onChange={(e) => setRenameText(e.target.value)}
                              className="flex-1 min-w-0 rounded border px-2 py-1 text-xs outline-none"
                              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--accent)" }}
                            />
                            <button type="submit" className="p-1.5 rounded text-emerald-500" aria-label="Save rename">
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button type="button" onClick={() => setRenamingId(null)} className="p-1.5 rounded opacity-60" aria-label="Cancel rename">
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </form>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="flex flex-1 min-w-0 items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition-colors hover:opacity-85"
                              style={{
                                backgroundColor: activeProject?.id === p.id ? "var(--accent-soft)" : "transparent",
                                color: activeProject?.id === p.id ? "var(--accent-text)" : "var(--text-primary)",
                              }}
                              onClick={() => {
                                setActiveProjectId(p.id);
                                setProjectMenuOpen(false);
                              }}
                            >
                              <div className="min-w-0 flex-1 pr-2">
                                <div className="truncate font-medium">{p.title}</div>
                                <div className="text-[10px] opacity-75 truncate">
                                  {p.discipline} · {p.paper_count} {p.paper_count === 1 ? "paper" : "papers"} · {p.dataset_count} {p.dataset_count === 1 ? "dataset" : "datasets"}
                                </div>
                              </div>
                              {activeProject?.id === p.id && <Check className="h-3.5 w-3.5 shrink-0" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingId(p.id);
                                setRenameText(p.title);
                              }}
                              className="p-2 rounded-lg opacity-65 hover:opacity-100 shrink-0"
                              title={`Rename ${p.title}`}
                              aria-label={`Rename ${p.title}`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            {projects.length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setProjectMenuOpen(false);
                                  setConfirmDeleteId(p.id);
                                }}
                                className="p-2 rounded-lg opacity-70 hover:opacity-100 shrink-0"
                                style={{ color: "var(--danger)" }}
                                title={`Delete ${p.title}`}
                                aria-label={`Delete ${p.title}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 border-t pt-2 grid grid-cols-2 gap-1.5" style={{ borderColor: "var(--border-subtle)" }}>
                    <button
                      type="button"
                      onClick={handleInstantNewThread}
                      className="flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold text-white"
                      style={{ backgroundColor: "var(--accent)" }}
                    >
                      <Sparkles className="h-3.5 w-3.5" /> New Research
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProjectMenuOpen(false);
                        setShowNewProject(true);
                      }}
                      className="flex items-center justify-center gap-1.5 rounded-lg border py-2 text-xs font-medium"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <Plus className="h-3.5 w-3.5" /> Custom Setup
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Center: 4 Clean Plain-English Research Pillars (DOM order matches visual left-to-right on desktop) */}
          <nav className="order-3 md:order-none grid grid-cols-4 md:flex w-full md:w-auto items-center gap-1 rounded-full border p-1" style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}>
            {PILLARS.map((pillar) => {
              const Icon = pillar.icon;
              const active = activePillar === pillar.id;
              return (
                <button
                  key={pillar.id}
                  onClick={() => setActivePillar(pillar.id)}
                  className="flex items-center justify-center gap-1 sm:gap-1.5 rounded-full px-1.5 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-medium whitespace-nowrap transition-all min-w-0"
                  style={{
                    backgroundColor: active ? "var(--bg-surface)" : "transparent",
                    color: active ? "var(--text-primary)" : "var(--text-muted)",
                    boxShadow: active ? "0 1px 2px rgba(0,0,0,0.06)" : "none",
                  }}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0 hidden sm:inline" />
                  <span className="truncate">{pillar.id === "library" ? "Library" : pillar.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right: Theme Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={toggleTheme}
              className="flex h-8 w-8 items-center justify-center rounded-full border transition-colors hover:opacity-80"
              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)", color: "var(--text-secondary)" }}
              title={theme === "light" ? "Switch to Dark Theme" : "Switch to Light Theme"}
              aria-label="Toggle theme"
            >
              {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </header>

      <div className="flex flex-1 flex-col md:flex-row min-w-0">
        <ChatSidebar />
        <main className="flex-1 min-w-0 mx-auto w-full max-w-6xl px-3 sm:px-6 py-6 sm:py-8">{children}</main>
      </div>

      {/* New Project Modal */}
      {showNewProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="new-project-title">
          <div
            className="w-full max-w-md rounded-2xl border p-6 shadow-xl"
            style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 id="new-project-title" className="text-base font-semibold">New Research Project</h2>
              <button onClick={() => setShowNewProject(false)} className="p-1.5" aria-label="Close modal">
                <X className="h-4 w-4" style={{ color: "var(--text-muted)" }} />
              </button>
            </div>
            <form onSubmit={handleCreateProject} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium">Project Name</label>
                <input
                  required
                  autoFocus
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g., Solar Microgrid Forecasting in East Africa"
                  className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                  style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
                />
              </div>
              <div className="flex items-center justify-between rounded-lg border px-3 py-2 text-xs" style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}>
                <span style={{ color: "var(--text-muted)" }}>Auto-Detected Research Field</span>
                <span className="rounded-full px-2.5 py-0.5 font-semibold" style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-text)" }}>
                  {detectedField}
                </span>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewProject(false)}
                  className="flex items-center gap-1.5 rounded-lg border px-4 py-2 text-xs font-medium"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  <X className="h-3.5 w-3.5" /> Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white"
                  style={{ backgroundColor: "var(--accent)" }}
                >
                  <Plus className="h-3.5 w-3.5" /> {creating ? "Creating..." : "Create Project"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Workspace Confirmation Modal */}
      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="delete-ws-title">
          <div
            className="w-full max-w-sm rounded-2xl border p-6 shadow-xl space-y-4"
            style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
          >
            <h2 id="delete-ws-title" className="text-base font-semibold">
              Delete &ldquo;{targetDeleteProject?.title || "Workspace"}&rdquo;?
            </h2>
            <p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              This will permanently remove this workspace and its saved papers, reviews, and drafts. This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="flex items-center gap-1.5 rounded-lg border px-4 py-2 text-xs font-medium"
                style={{ borderColor: "var(--border-subtle)" }}
              >
                <X className="h-3.5 w-3.5" /> Cancel
              </button>
              <button
                type="button"
                onClick={() => handleDeleteProject(confirmDeleteId)}
                className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-white"
                style={{ backgroundColor: "var(--danger)" }}
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete Workspace
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toasts (top-right on desktop, bottom-left on mobile, never overlapping cards/drawers) */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg pointer-events-auto"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: t.type === "error" ? "var(--danger)" : "var(--accent)",
              color: t.type === "error" ? "var(--danger)" : "var(--text-primary)",
            }}
          >
            <FileText className="h-3.5 w-3.5 shrink-0" />
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
