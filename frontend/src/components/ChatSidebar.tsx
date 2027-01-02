"use client";

import React, { useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderKanban,
  MessageSquare,
  PanelLeftClose,
  Pencil,
  Plus,
  Search,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { useWorkspace } from "@/context/WorkspaceContext";
import { api } from "@/lib/api";

export function ChatSidebar() {
  const {
    projects,
    activeProject,
    setActiveProjectId,
    chats,
    activeChatId,
    setActiveChatId,
    setChatScopeProjectId,
    refreshChats,
    startNewChat,
    sidebarOpen,
    setSidebarOpen,
    setActivePillar,
    notify,
  } = useWorkspace();

  const [filterText, setFilterText] = useState("");
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");

  const q = filterText.trim().toLowerCase();

  const filteredChats = useMemo(() => {
    if (!q) return chats;
    return chats.filter(
      (c) => c.title.toLowerCase().includes(q) || c.query.toLowerCase().includes(q)
    );
  }, [chats, q]);

  const standaloneChats = useMemo(
    () => filteredChats.filter((c) => !c.project_id),
    [filteredChats]
  );

  const chatsByProject = useMemo(() => {
    const map: Record<string, typeof filteredChats> = {};
    for (const c of filteredChats) {
      if (c.project_id) {
        if (!map[c.project_id]) map[c.project_id] = [];
        map[c.project_id].push(c);
      }
    }
    return map;
  }, [filteredChats]);

  if (!sidebarOpen) return null;

  const handleSelectChat = (chatId: string, projectId: string | null) => {
    setActiveChatId(chatId);
    setChatScopeProjectId(projectId);
    if (projectId) setActiveProjectId(projectId);
    setActivePillar("discover");
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      setSidebarOpen(false);
    }
  };

  const handleSaveRename = async (chatId: string) => {
    const next = editTitle.trim();
    if (!next) {
      setEditingId(null);
      return;
    }
    await api.renameChat(chatId, next);
    await refreshChats();
    setEditingId(null);
  };

  const handleDeleteChat = async (e: React.MouseEvent, chatId: string) => {
    e.stopPropagation();
    await api.deleteChat(chatId);
    if (activeChatId === chatId) setActiveChatId(null);
    await refreshChats();
    notify("Chat deleted", "info");
  };

  const renderChatRow = (c: (typeof chats)[number]) => {
    const isActive = activeChatId === c.id;
    return (
      <div
        key={c.id}
        onClick={() => editingId !== c.id && handleSelectChat(c.id, c.project_id)}
        className="group flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs cursor-pointer transition-colors"
        style={{
          backgroundColor: isActive ? "var(--accent-soft)" : "transparent",
          color: isActive ? "var(--accent-text)" : "var(--text-primary)",
        }}
      >
        <MessageSquare className="h-3.5 w-3.5 shrink-0 opacity-65" />
        {editingId === c.id ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSaveRename(c.id);
            }}
            onClick={(e) => e.stopPropagation()}
            className="flex flex-1 items-center gap-1 min-w-0"
          >
            <input
              autoFocus
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              className="flex-1 min-w-0 rounded border px-1.5 py-0.5 text-xs outline-none"
              style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--accent)" }}
            />
            <button type="submit" className="p-0.5 text-emerald-500" aria-label="Save title">
              <Check className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setEditingId(null)}
              className="p-0.5 opacity-60"
              aria-label="Cancel rename"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </form>
        ) : (
          <>
            <span className="flex-1 truncate font-medium">{c.title}</span>
            <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setEditingId(c.id);
                  setEditTitle(c.title);
                }}
                className="p-1 rounded hover:opacity-80"
                title="Rename chat"
              >
                <Pencil className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={(e) => handleDeleteChat(e, c.id)}
                className="p-1 rounded text-rose-500 hover:opacity-80"
                title="Delete chat"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <>
      {/* Mobile backdrop */}
      <div
        className="fixed inset-0 z-40 bg-black/40 lg:hidden"
        onClick={() => setSidebarOpen(false)}
      />

      <aside
        aria-label="Research Chat Sidebar"
        className="fixed inset-y-0 left-0 z-50 lg:static lg:z-auto w-72 shrink-0 border-r flex flex-col h-screen lg:h-[calc(100vh-4rem)] lg:sticky lg:top-16"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-subtle)",
        }}
      >
        {/* Top Actions */}
        <div className="p-3 border-b space-y-2" style={{ borderColor: "var(--border-subtle)" }}>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => startNewChat(null)}
              className="flex-1 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors hover:opacity-90"
              style={{
                backgroundColor: "var(--bg-subtle)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              <SquarePen className="h-3.5 w-3.5" style={{ color: "var(--accent-text)" }} />
              <span>New Chat</span>
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              title="Close sidebar"
              aria-label="Close sidebar"
              className="flex h-8 w-8 items-center justify-center rounded-xl border transition-colors hover:opacity-80"
              style={{
                backgroundColor: "var(--bg-subtle)",
                borderColor: "var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          </div>

          {chats.length > 3 && (
            <div
              className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5"
              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
            >
              <Search className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--text-muted)" }} />
              <input
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Search chats..."
                className="w-full bg-transparent text-xs outline-none"
              />
            </div>
          )}
        </div>

        {/* Scrollable Projects & Chats */}
        <div className="flex-1 overflow-y-auto p-2.5 space-y-5">
          {/* Projects (ChatGPT-style folders) */}
          <div>
            <div
              className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-muted)" }}
            >
              Projects
            </div>
            <div className="space-y-1">
              {projects.map((p) => {
                const pChats = chatsByProject[p.id] || [];
                const isExpanded =
                  expandedProjects[p.id] ?? (activeProject?.id === p.id || pChats.length > 0);
                return (
                  <div key={p.id} className="space-y-0.5">
                    <div
                      className="group flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs cursor-pointer"
                      style={{
                        backgroundColor:
                          activeProject?.id === p.id ? "var(--bg-subtle)" : "transparent",
                      }}
                      onClick={() => {
                        setActiveProjectId(p.id);
                        setExpandedProjects((prev) => ({ ...prev, [p.id]: !isExpanded }));
                      }}
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
                      )}
                      <FolderKanban
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: "var(--accent-text)" }}
                      />
                      <span className="flex-1 truncate font-medium">{p.title}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          startNewChat(p.id);
                        }}
                        title={`New chat in ${p.title}`}
                        className="opacity-0 group-hover:opacity-100 p-1 rounded hover:opacity-80"
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                    {isExpanded && pChats.length > 0 && (
                      <div
                        className="ml-4 pl-2 border-l space-y-0.5"
                        style={{ borderColor: "var(--border-subtle)" }}
                      >
                        {pChats.map(renderChatRow)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Normal / Standalone Chats */}
          <div>
            <div
              className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider"
              style={{ color: "var(--text-muted)" }}
            >
              Chats
            </div>
            {standaloneChats.length === 0 ? (
              <div className="px-2.5 py-2 text-[11px]" style={{ color: "var(--text-muted)" }}>
                {q ? "No matching chats." : "Your standalone research chats will appear here."}
              </div>
            ) : (
              <div className="space-y-0.5">{standaloneChats.map(renderChatRow)}</div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
