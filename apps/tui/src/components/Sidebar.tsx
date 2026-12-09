import { useKeyboard } from "@opentui/react";
import type {
  OrchestrationProjectShell,
  OrchestrationV2ThreadShell,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useMemo, useState } from "react";

import type { TuiTheme } from "../theme/themes.ts";

interface SidebarProps {
  theme: TuiTheme;
  focused: boolean;
  projects: OrchestrationProjectShell[];
  threads: OrchestrationV2ThreadShell[];
  selectedThreadId: ThreadId | null;
  onSelectThread: (threadId: ThreadId) => void;
  onNewThread: (projectId?: OrchestrationProjectShell["id"]) => void;
  onAddProject: () => void;
  onTogglePin: (threadId: ThreadId) => void;
  onToggleArchive: (threadId: ThreadId) => void;
  onFocusComposer: () => void;
}

interface SidebarEntry {
  kind: "project" | "thread";
  key: string;
  project: OrchestrationProjectShell;
  thread?: OrchestrationV2ThreadShell;
}

function getThreadStatusGlyph(
  thread: OrchestrationV2ThreadShell,
  theme: TuiTheme,
): { glyph: string; color: string } {
  if (thread.pendingRuntimeRequest !== null) {
    return { glyph: "◆", color: theme.warning };
  }
  if (
    thread.status === "running" ||
    thread.status === "starting" ||
    thread.status === "preparing" ||
    thread.status === "waiting"
  ) {
    return { glyph: "●", color: theme.accent };
  }
  if (thread.status === "failed") {
    return { glyph: "✕", color: theme.error };
  }
  if (thread.pinnedAt !== null) {
    return { glyph: "★", color: theme.warning };
  }
  return { glyph: "·", color: theme.textSubtle };
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 1))}…`;
}

export function Sidebar({
  theme,
  focused,
  projects,
  threads,
  selectedThreadId,
  onSelectThread,
  onNewThread,
  onAddProject,
  onTogglePin,
  onToggleArchive,
  onFocusComposer,
}: SidebarProps) {
  const [filterQuery, setFilterQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [cursorIndex, setCursorIndex] = useState(0);

  const entries = useMemo<SidebarEntry[]>(() => {
    const query = filterQuery.trim().toLowerCase();
    const list: SidebarEntry[] = [];
    const sortedProjects = [...projects].sort((a, b) => a.title.localeCompare(b.title));

    for (const project of sortedProjects) {
      const projectThreads = threads
        .filter((t) => t.projectId === project.id)
        .filter((t) => (showArchived ? true : !t.archivedAt))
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

      list.push({ kind: "project", key: `p:${project.id}`, project });
      for (const thread of projectThreads) {
        list.push({ kind: "thread", key: `t:${thread.id}`, project, thread });
      }
    }

    return list;
  }, [projects, threads, filterQuery, showArchived]);

  const safeCursor = Math.min(cursorIndex, Math.max(0, entries.length - 1));

  useKeyboard((key) => {
    if (!focused) return;

    if (searching) {
      if (key.name === "escape" || key.name === "return") {
        setSearching(false);
      }
      return;
    }

    if (key.name === "/") {
      setSearching(true);
      return;
    }
    if (key.name === "j" || key.name === "down") {
      setCursorIndex((i) => Math.min(entries.length - 1, i + 1));
      return;
    }
    if (key.name === "k" || key.name === "up") {
      setCursorIndex((i) => Math.max(0, i - 1));
      return;
    }
    if (key.name === "return" || key.name === "l" || key.name === "right") {
      const item = entries[safeCursor];
      if (!item) return;
      if (item.kind === "thread" && item.thread) {
        onSelectThread(item.thread.id);
        if (key.name === "return") {
          onFocusComposer();
        }
      } else if (item.kind === "project") {
        onNewThread(item.project.id);
      }
      return;
    }
    if (key.name === "n") {
      const item = entries[safeCursor];
      onNewThread(item?.project.id);
      return;
    }
    if (key.name === "a") {
      const item = entries[safeCursor];
      if (item?.kind === "thread" && item.thread) {
        onToggleArchive(item.thread.id);
      }
      return;
    }
    if (key.name === "p") {
      const item = entries[safeCursor];
      if (item?.kind === "thread" && item.thread) {
        onTogglePin(item.thread.id);
      }
      return;
    }
    if (key.name === "A") {
      setShowArchived((prev) => !prev);
      return;
    }
    if (key.name === "+") {
      onAddProject();
    }
  });

  return (
    <box
      width={30}
      height="100%"
      flexDirection="column"
      border
      borderStyle="single"
      borderColor={focused ? theme.borderFocused : theme.border}
      backgroundColor={theme.bgPanel}
    >
      {/* Header */}
      <box
        height={1}
        flexDirection="row"
        justifyContent="space-between"
        paddingLeft={1}
        paddingRight={1}
        backgroundColor={theme.bgElevated}
      >
        <text fg={theme.accent}>
          <strong>T3 CODE</strong>
        </text>
        <text fg={theme.textSubtle}>{`${threads.length} threads`}</text>
      </box>

      {/* Search bar */}
      <box
        height={1}
        paddingLeft={1}
        paddingRight={1}
        backgroundColor={searching ? theme.bgSelected : theme.bg}
      >
        {searching ? (
          <input
            value={filterQuery}
            focused={searching}
            placeholder="Filter threads..."
            textColor={theme.text}
            backgroundColor={theme.bgSelected}
            onInput={(v: string) => {
              setFilterQuery(v);
              setCursorIndex(0);
            }}
            onSubmit={() => setSearching(false)}
          />
        ) : (
          <text fg={filterQuery ? theme.text : theme.textSubtle}>
            {filterQuery ? `/ ${filterQuery}` : "/ Search  n:New  +:Project"}
          </text>
        )}
      </box>

      {/* Thread list */}
      <scrollbox flexGrow={1} width="100%" backgroundColor={theme.bgPanel}>
        <box flexDirection="column" width="100%">
          {entries.length === 0 ? (
            <box padding={1} flexDirection="column" gap={1}>
              <text fg={theme.textMuted}>No projects yet.</text>
              <text fg={theme.textSubtle}>Press + or Ctrl+P to add a project.</text>
            </box>
          ) : (
            entries.map((entry, idx) => {
              const isCursor = focused && idx === safeCursor;
              if (entry.kind === "project") {
                return (
                  <box
                    key={entry.key}
                    height={1}
                    width="100%"
                    paddingLeft={1}
                    paddingRight={1}
                    backgroundColor={isCursor ? theme.bgSelected : theme.bgPanel}
                    flexDirection="row"
                    justifyContent="space-between"
                  >
                    <text fg={theme.info}>
                      <strong>{`▾ ${truncate(entry.project.title, 22)}`}</strong>
                    </text>
                    <text fg={theme.textSubtle}>+</text>
                  </box>
                );
              }

              const thread = entry.thread!;
              const isSelected = thread.id === selectedThreadId;
              const { glyph, color } = getThreadStatusGlyph(thread, theme);
              const bg = isCursor
                ? theme.bgSelected
                : isSelected
                  ? theme.bgElevated
                  : theme.bgPanel;

              return (
                <box
                  key={entry.key}
                  height={1}
                  width="100%"
                  paddingLeft={2}
                  paddingRight={1}
                  backgroundColor={bg}
                  flexDirection="row"
                  gap={1}
                >
                  <text fg={color}>{glyph}</text>
                  <text fg={isSelected ? theme.text : theme.textMuted}>
                    {truncate(thread.title || "Untitled", 23)}
                  </text>
                </box>
              );
            })
          )}
        </box>
      </scrollbox>

      {/* Footer hints */}
      <box
        height={1}
        paddingLeft={1}
        paddingRight={1}
        backgroundColor={theme.bgElevated}
        flexDirection="row"
        justifyContent="space-between"
        gap={1}
      >
        <text fg={theme.textSubtle}>j/k p:Pin a:Arc</text>
        <text fg={showArchived ? theme.warning : theme.textSubtle}>
          {showArchived ? "Arc:ON" : "A:Show"}
        </text>
      </box>
    </box>
  );
}
