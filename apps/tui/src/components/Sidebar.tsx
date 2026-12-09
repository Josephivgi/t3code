import { useKeyboard } from "@opentui/react";
import type {
  OrchestrationProjectShell,
  OrchestrationV2ThreadShell,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useEffect, useMemo, useState } from "react";

import type { TuiTheme } from "../theme/themes.ts";
import { useScrollIntoView } from "./useScrollIntoView.ts";

interface SidebarProps {
  theme: TuiTheme;
  width: number | undefined;
  focused: boolean;
  projects: OrchestrationProjectShell[];
  threads: OrchestrationV2ThreadShell[];
  archivedThreads: OrchestrationV2ThreadShell[] | null;
  selectedThreadId: ThreadId | null;
  onSelectThread: (threadId: ThreadId) => void;
  onNewThread: (projectId?: ProjectId) => void;
  onAddProject: () => void;
  onTogglePin: (threadId: ThreadId) => void;
  onToggleArchive: (threadId: ThreadId) => void;
  onShowArchivedChange: (show: boolean) => void;
  onFocusComposer: () => void;
  onTextEntryChange: (active: boolean) => void;
}

type SidebarEntry =
  | {
      kind: "project";
      key: string;
      project: OrchestrationProjectShell;
      count: number;
      collapsed: boolean;
    }
  | {
      kind: "thread";
      key: string;
      project: OrchestrationProjectShell;
      thread: OrchestrationV2ThreadShell;
    };

function threadGlyph(
  thread: OrchestrationV2ThreadShell,
  theme: TuiTheme,
): { glyph: string; color: string } {
  if (thread.pendingRuntimeRequest !== null) return { glyph: "◆", color: theme.warning };
  if (
    thread.status === "running" ||
    thread.status === "starting" ||
    thread.status === "preparing" ||
    thread.status === "waiting"
  ) {
    return { glyph: "●", color: theme.accent };
  }
  if (thread.status === "failed") return { glyph: "✕", color: theme.error };
  if (thread.pinnedAt !== null) return { glyph: "★", color: theme.warning };
  if (thread.archivedAt !== null) return { glyph: "▪", color: theme.textSubtle };
  return { glyph: "·", color: theme.textSubtle };
}

export function relativeAge(updatedAtMs: number, nowMs: number): string {
  const minutes = Math.max(0, Math.floor((nowMs - updatedAtMs) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  return `${Math.floor(days / 30)}mo`;
}

export function Sidebar({
  theme,
  width,
  focused,
  projects,
  threads,
  archivedThreads,
  selectedThreadId,
  onSelectThread,
  onNewThread,
  onAddProject,
  onTogglePin,
  onToggleArchive,
  onShowArchivedChange,
  onFocusComposer,
  onTextEntryChange,
}: SidebarProps) {
  const [filterQuery, setFilterQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const showArchived = archivedThreads !== null;
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [cursorIndex, setCursorIndex] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const setSearchMode = (next: boolean) => {
    setSearching(next);
    onTextEntryChange(next);
  };

  const entries = useMemo<SidebarEntry[]>(() => {
    const query = filterQuery.trim().toLowerCase();
    const list: SidebarEntry[] = [];
    const sortedProjects = [...projects].sort((a, b) => a.title.localeCompare(b.title));
    const liveIds = new Set(threads.map((t) => t.id));
    const allThreads = [...threads, ...(archivedThreads ?? []).filter((t) => !liveIds.has(t.id))];

    for (const project of sortedProjects) {
      const projectThreads = allThreads
        .filter((t) => t.projectId === project.id)
        .filter((t) => showArchived || !t.archivedAt)
        .filter((t) =>
          query
            ? t.title.toLowerCase().includes(query) ||
              project.title.toLowerCase().includes(query) ||
              (t.branch?.toLowerCase().includes(query) ?? false)
            : true,
        )
        .sort((a, b) => {
          if (Boolean(a.pinnedAt) !== Boolean(b.pinnedAt)) return a.pinnedAt ? -1 : 1;
          return DateTime.toEpochMillis(b.updatedAt) - DateTime.toEpochMillis(a.updatedAt);
        });

      if (query && projectThreads.length === 0) continue;
      const isCollapsed = !query && collapsed.has(project.id);
      list.push({
        kind: "project",
        key: `p:${project.id}`,
        project,
        count: projectThreads.length,
        collapsed: isCollapsed,
      });
      if (isCollapsed) continue;
      for (const thread of projectThreads) {
        list.push({ kind: "thread", key: `t:${thread.id}`, project, thread });
      }
    }
    return list;
  }, [projects, threads, archivedThreads, filterQuery, showArchived, collapsed]);

  const safeCursor = Math.min(cursorIndex, Math.max(0, entries.length - 1));
  const cursorEntry = entries[safeCursor];
  const scrollRef = useScrollIntoView(focused && cursorEntry ? `sidebar-${cursorEntry.key}` : null);

  const setProjectCollapsed = (projectId: string, value: boolean) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (value) next.add(projectId);
      else next.delete(projectId);
      return next;
    });
  };

  useKeyboard((key) => {
    if (!focused) return;

    if (searching) {
      if (key.name === "escape") {
        setFilterQuery("");
        setSearchMode(false);
      } else if (key.name === "return" || key.name === "down") {
        setSearchMode(false);
      }
      return;
    }

    if (key.name === "/") {
      setSearchMode(true);
      return;
    }
    if (key.name === "escape" && filterQuery) {
      setFilterQuery("");
      return;
    }
    if (key.name === "j" || key.name === "down") {
      setCursorIndex(Math.min(entries.length - 1, safeCursor + 1));
      return;
    }
    if (key.name === "k" || key.name === "up") {
      setCursorIndex(Math.max(0, safeCursor - 1));
      return;
    }
    if (key.name === "g" && !key.shift) {
      setCursorIndex(0);
      return;
    }
    if (key.name === "g" && key.shift) {
      setCursorIndex(Math.max(0, entries.length - 1));
      return;
    }
    const item = cursorEntry;
    if (key.name === "a" && key.shift) {
      onShowArchivedChange(!showArchived);
      return;
    }
    if (key.name === "+" || key.name === "=") {
      onAddProject();
      return;
    }
    if (!item) return;

    if (item.kind === "project") {
      if (key.name === "h" || key.name === "left") setProjectCollapsed(item.project.id, true);
      else if (key.name === "l" || key.name === "right")
        setProjectCollapsed(item.project.id, false);
      else if (key.name === "space") setProjectCollapsed(item.project.id, !item.collapsed);
      else if (key.name === "return" || key.name === "n") onNewThread(item.project.id);
      return;
    }

    if (key.name === "return" || key.name === "l" || key.name === "right") {
      onSelectThread(item.thread.id);
      if (key.name === "return") onFocusComposer();
    } else if (key.name === "h" || key.name === "left") {
      const projectIdx = entries.findIndex((e) => e.key === `p:${item.project.id}`);
      if (projectIdx >= 0) setCursorIndex(projectIdx);
    } else if (key.name === "n") {
      onNewThread(item.project.id);
    } else if (key.name === "a") {
      onToggleArchive(item.thread.id);
    } else if (key.name === "p") {
      onTogglePin(item.thread.id);
    }
  });

  const visibleThreads = threads.length + (archivedThreads?.length ?? 0);

  return (
    <box
      width={width ?? "100%"}
      flexGrow={width === undefined ? 1 : 0}
      flexShrink={0}
      height="100%"
      flexDirection="column"
      border
      borderStyle="rounded"
      borderColor={focused ? theme.borderFocused : theme.border}
      backgroundColor={theme.bgPanel}
    >
      <box
        height={1}
        flexShrink={0}
        flexDirection="row"
        justifyContent="space-between"
        paddingLeft={1}
        paddingRight={1}
        backgroundColor={theme.bgElevated}
      >
        <text fg={theme.accent} wrapMode="none">
          <strong>T3 Code</strong>
        </text>
        <text fg={theme.textSubtle} wrapMode="none">
          {`${visibleThreads} thread${visibleThreads === 1 ? "" : "s"}`}
        </text>
      </box>

      <box
        height={1}
        flexShrink={0}
        paddingLeft={1}
        paddingRight={1}
        backgroundColor={searching ? theme.bgSelected : theme.bgPanel}
      >
        {searching ? (
          <input
            value={filterQuery}
            focused={focused && searching}
            placeholder="Filter threads…"
            textColor={theme.text}
            focusedTextColor={theme.text}
            backgroundColor={theme.bgSelected}
            focusedBackgroundColor={theme.bgSelected}
            placeholderColor={theme.textSubtle}
            onInput={(v: string) => {
              setFilterQuery(v);
              setCursorIndex(0);
            }}
          />
        ) : (
          <text fg={filterQuery ? theme.text : theme.textSubtle} wrapMode="none">
            {filterQuery ? `/ ${filterQuery}  (Esc clears)` : "/ search"}
          </text>
        )}
      </box>

      <scrollbox ref={scrollRef} flexGrow={1} width="100%" backgroundColor={theme.bgPanel}>
        <box flexDirection="column" width="100%">
          {entries.length === 0 ? (
            <box padding={1} flexDirection="column" gap={1}>
              <text fg={theme.textMuted}>
                {filterQuery ? "No threads match." : "No projects yet."}
              </text>
              {filterQuery ? null : (
                <text fg={theme.textSubtle}>Press + to add a project folder.</text>
              )}
            </box>
          ) : (
            entries.map((entry, idx) => {
              const isCursor = focused && idx === safeCursor;
              if (entry.kind === "project") {
                return (
                  <box
                    key={entry.key}
                    id={`sidebar-${entry.key}`}
                    height={1}
                    flexShrink={0}
                    width="100%"
                    paddingLeft={1}
                    paddingRight={1}
                    marginTop={idx === 0 ? 0 : 1}
                    backgroundColor={isCursor ? theme.bgSelected : theme.bgPanel}
                    flexDirection="row"
                    justifyContent="space-between"
                    gap={1}
                    overflow="hidden"
                  >
                    <text fg={theme.info} wrapMode="none" flexShrink={1}>
                      <strong>{`${entry.collapsed ? "▸" : "▾"} ${entry.project.title}`}</strong>
                    </text>
                    <text fg={theme.textSubtle} wrapMode="none" flexShrink={0}>
                      {String(entry.count)}
                    </text>
                  </box>
                );
              }

              const thread = entry.thread;
              const isSelected = thread.id === selectedThreadId;
              const { glyph, color } = threadGlyph(thread, theme);
              return (
                <box
                  key={entry.key}
                  id={`sidebar-${entry.key}`}
                  height={1}
                  flexShrink={0}
                  width="100%"
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={
                    isCursor ? theme.bgSelected : isSelected ? theme.bgElevated : theme.bgPanel
                  }
                  flexDirection="row"
                  gap={1}
                  overflow="hidden"
                >
                  <text
                    fg={isSelected ? theme.accent : theme.bgPanel}
                    wrapMode="none"
                    flexShrink={0}
                  >
                    ▌
                  </text>
                  <text fg={color} wrapMode="none" flexShrink={0}>
                    {glyph}
                  </text>
                  <text
                    fg={isSelected ? theme.text : theme.textMuted}
                    wrapMode="none"
                    flexGrow={1}
                    flexShrink={1}
                  >
                    {thread.title || "Untitled"}
                  </text>
                  <text fg={theme.textSubtle} wrapMode="none" flexShrink={0}>
                    {relativeAge(DateTime.toEpochMillis(thread.updatedAt), nowMs)}
                  </text>
                </box>
              );
            })
          )}
        </box>
      </scrollbox>

      <box
        height={1}
        flexShrink={0}
        paddingLeft={1}
        paddingRight={1}
        backgroundColor={theme.bgElevated}
        flexDirection="row"
        justifyContent="space-between"
        gap={1}
        overflow="hidden"
      >
        <text fg={theme.textSubtle} wrapMode="none" flexShrink={1}>
          {focused ? "n new · p pin · a archive" : "Tab to focus"}
        </text>
        {showArchived || focused ? (
          <text fg={showArchived ? theme.warning : theme.textSubtle} wrapMode="none" flexShrink={0}>
            {showArchived ? "▪ archived" : "A archived"}
          </text>
        ) : null}
      </box>
    </box>
  );
}
