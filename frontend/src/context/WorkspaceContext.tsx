"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { AIStatus, PillarId, Project, ResearchChat } from "@/lib/types";

interface Toast {
  id: string;
  message: string;
  type: "success" | "error" | "info";
}

interface WorkspaceContextValue {
  activePillar: PillarId;
  setActivePillar: (p: PillarId) => void;
  projects: Project[];
  activeProject: Project | null;
  setActiveProjectId: (id: string) => void;
  refreshProjects: () => Promise<void>;
  ensureWorkspaceForQuery: (queryTitle: string) => Promise<Project | null>;
  aiStatus: AIStatus | null;
  theme: "light" | "dark";
  toggleTheme: () => void;
  notify: (message: string, type?: "success" | "error" | "info") => void;
  toasts: Toast[];
  queuedReviewQuery: string;
  setQueuedReviewQuery: (q: string) => void;
  queuedLibraryTab: "library" | "write" | null;
  setQueuedLibraryTab: (t: "library" | "write" | null) => void;
  queuedAnalyzeTab: "pdfs" | "data" | null;
  setQueuedAnalyzeTab: (t: "pdfs" | "data" | null) => void;
  chats: ResearchChat[];
  activeChatId: string | null;
  setActiveChatId: (id: string | null) => void;
  chatScopeProjectId: string | null;
  setChatScopeProjectId: (id: string | null) => void;
  refreshChats: () => Promise<ResearchChat[]>;
  startNewChat: (projectId?: string | null) => void;
  newChatNonce: number;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [activePillar, setActivePillarState] = useState<PillarId>("discover");
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>("");
  const [aiStatus, setAiStatus] = useState<AIStatus | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [queuedReviewQuery, setQueuedReviewQuery] = useState<string>("");
  const [queuedLibraryTab, setQueuedLibraryTab] = useState<"library" | "write" | null>(null);
  const [queuedAnalyzeTab, setQueuedAnalyzeTab] = useState<"pdfs" | "data" | null>(null);
  const [chats, setChats] = useState<ResearchChat[]>([]);
  const [activeChatId, setActiveChatIdState] = useState<string | null>(null);
  const [chatScopeProjectId, setChatScopeProjectId] = useState<string | null>(null);
  const [newChatNonce, setNewChatNonce] = useState(0);
  const [sidebarOpen, setSidebarOpenState] = useState(false);

  const setSidebarOpen = useCallback((open: boolean) => {
    setSidebarOpenState(open);
    if (typeof window !== "undefined") {
      localStorage.setItem("evidelo_sidebar_open", String(open));
    }
  }, []);

  const setActiveChatId = useCallback((id: string | null) => {
    setActiveChatIdState(id);
    if (typeof window !== "undefined") {
      if (id) localStorage.setItem("evidelo_active_chat_id", id);
      else localStorage.removeItem("evidelo_active_chat_id");
    }
  }, []);

  const refreshChats = useCallback(async () => {
    try {
      const list = await api.listChats();
      setChats(list);
      return list;
    } catch {
      return [];
    }
  }, []);

  const setActivePillar = useCallback((p: PillarId) => {
    setActivePillarState(p);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", p);
      window.history.replaceState({}, "", url.toString());
    }
  }, []);

  const startNewChat = useCallback(
    (projectId: string | null = null) => {
      setActiveChatId(null);
      setChatScopeProjectId(projectId);
      if (projectId) setActiveProjectId(projectId);
      setNewChatNonce((n) => n + 1);
      setActivePillar("discover");
    },
    [setActiveChatId, setActivePillar]
  );

  const notify = useCallback((message: string, type: "success" | "error" | "info" = "info") => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const refreshProjects = useCallback(async () => {
    try {
      const list = await api.listProjects();
      setProjects(list);
      setActiveProjectId((curr) => (curr && list.some((p) => p.id === curr) ? curr : list[0]?.id || ""));
    } catch (err) {
      console.error("Failed to load projects", err);
    }
  }, []);

  useEffect(() => {
    api.warmUp();
    refreshProjects();
    refreshChats().then((list) => {
      if (typeof window !== "undefined") {
        const pref = localStorage.getItem("evidelo_sidebar_open");
        if (list.length > 0 && pref === "true") {
          setSidebarOpenState(true);
        }
        const savedChatId = localStorage.getItem("evidelo_active_chat_id");
        if (savedChatId && list.some((c) => c.id === savedChatId)) {
          setActiveChatIdState(savedChatId);
        }
      }
    });
    api.aiStatus().then(setAiStatus).catch(() => setAiStatus({ available: false, models: [] }));
    if (typeof window !== "undefined") {
      const tab = new URLSearchParams(window.location.search).get("tab") as PillarId | null;
      if (tab && ["discover", "synthesize", "analyze", "library"].includes(tab)) {
        setActivePillarState(tab);
      }
      const savedTheme = localStorage.getItem("aetheris_theme");
      if (savedTheme === "dark") {
        setTheme("dark");
        document.documentElement.classList.add("dark");
      }
    }
  }, [refreshProjects]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === "light" ? "dark" : "light";
      if (next === "dark") document.documentElement.classList.add("dark");
      else document.documentElement.classList.remove("dark");
      localStorage.setItem("aetheris_theme", next);
      return next;
    });
  }, []);

  const activeProject = projects.find((p) => p.id === activeProjectId) || projects[0] || null;

  // ChatGPT-style auto-titling: if user starts in a blank "My Research Workspace", rename it automatically from their query
  const ensureWorkspaceForQuery = useCallback(
    async (queryTitle: string): Promise<Project | null> => {
      const cleanTitle = queryTitle.trim().slice(0, 64);
      if (!activeProject || !cleanTitle) return activeProject;
      const isGenericDefault =
        activeProject.title === "My Research Workspace" &&
        activeProject.paper_count === 0 &&
        activeProject.document_count === 0 &&
        activeProject.dataset_count === 0 &&
        activeProject.review_count === 0;
      if (!isGenericDefault) return activeProject;
      try {
        const t = cleanTitle.toLowerCase();
        const discipline =
          /(crispr|gene|clinic|medical|biomed|health|therapy)/.test(t)
            ? "Biomedical Science & Healthcare"
            : /(solar|wind|microgrid|renewable|climate|energy|battery)/.test(t)
            ? "Renewable Energy & Climate Science"
            : /(llm|language model|rag|neural|machine learning|ai |transformer)/.test(t)
            ? "Computer Science & AI"
            : /(mobile money|financial|economic|policy|rural|household)/.test(t)
            ? "Social Sciences & Economics"
            : "Interdisciplinary";
        const updated = await api.updateProject(activeProject.id, { title: cleanTitle, discipline });
        await refreshProjects();
        return updated;
      } catch {
        return activeProject;
      }
    },
    [activeProject, refreshProjects]
  );

  return (
    <WorkspaceContext.Provider
      value={{
        activePillar,
        setActivePillar,
        projects,
        activeProject,
        setActiveProjectId,
        refreshProjects,
        ensureWorkspaceForQuery,
        aiStatus,
        theme,
        toggleTheme,
        notify,
        toasts,
        queuedReviewQuery,
        setQueuedReviewQuery,
        queuedLibraryTab,
        setQueuedLibraryTab,
        queuedAnalyzeTab,
        setQueuedAnalyzeTab,
        chats,
        activeChatId,
        setActiveChatId,
        chatScopeProjectId,
        setChatScopeProjectId,
        refreshChats,
        startNewChat,
        newChatNonce,
        sidebarOpen,
        setSidebarOpen,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return ctx;
}
