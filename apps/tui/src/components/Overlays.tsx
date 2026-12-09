import { useKeyboard } from "@opentui/react";
import type {
  ModelSelection,
  OrchestrationProjectShell,
  ProviderInstanceId,
  ServerProvider,
} from "@t3tools/contracts";
import { useEffect, useMemo, useRef, useState } from "react";

import { THEME_IDS, TUI_THEMES, type TuiTheme } from "../theme/themes.ts";

export type OverlayKind =
  | null
  | "command-palette"
  | "model-picker"
  | "theme-picker"
  | "new-thread"
  | "add-project"
  | "rename-thread"
  | "help";

export interface PaletteCommand {
  id: string;
  label: string;
  shortcut?: string;
  action: () => void;
}

interface OverlaysProps {
  theme: TuiTheme;
  overlay: OverlayKind;
  onClose: () => void;
  commands: PaletteCommand[];
  providers: ReadonlyArray<ServerProvider>;
  currentModel?: ModelSelection;
  projects: OrchestrationProjectShell[];
  currentThreadTitle?: string;
  onSelectModel: (selection: ModelSelection) => void;
  onSelectTheme: (themeId: string) => void;
  onCreateThread: (projectId: OrchestrationProjectShell["id"], title: string) => void;
  onAddProject: (workspaceRoot: string) => void;
  onRenameThread: (title: string) => void;
}

export function Overlays({
  theme,
  overlay,
  onClose,
  commands,
  providers,
  currentModel,
  projects,
  currentThreadTitle,
  onSelectModel,
  onSelectTheme,
  onCreateThread,
  onAddProject,
  onRenameThread,
}: OverlaysProps) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [textInput, setTextInput] = useState(
    overlay === "rename-thread" ? (currentThreadTitle ?? "") : "",
  );
  const [selectedProjectIdx, setSelectedProjectIdx] = useState(0);
  const openedAtRef = useRef(0);

  useEffect(() => {
    openedAtRef.current = Date.now();
    setQuery("");
    setCursor(0);
    setTextInput(overlay === "rename-thread" ? (currentThreadTitle ?? "") : "");
  }, [overlay, currentThreadTitle]);

  const filteredCommands = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((c) => c.label.toLowerCase().includes(q));
  }, [commands, query]);

  const modelOptions = useMemo(() => {
    const list: Array<{
      instanceId: ProviderInstanceId;
      model: string;
      name: string;
      ready: boolean;
    }> = [];
    for (const p of providers) {
      const label = p.displayName ?? p.driver;
      for (const m of p.models) {
        list.push({
          instanceId: p.instanceId,
          model: m.slug,
          name: `${label} / ${m.name}`,
          ready: p.enabled && p.status === "ready",
        });
      }
    }
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (item) => item.name.toLowerCase().includes(q) || item.model.toLowerCase().includes(q),
    );
  }, [providers, query]);

  useKeyboard((key) => {
    if (!overlay) return;
    if (key.name === "escape") {
      onClose();
      return;
    }

    if (overlay === "command-palette") {
      if (key.name === "down" || (key.ctrl && key.name === "n")) {
        setCursor((c) => Math.min(Math.max(0, filteredCommands.length - 1), c + 1));
      } else if (key.name === "up" || (key.ctrl && key.name === "p")) {
        setCursor((c) => Math.max(0, c - 1));
      }
      return;
    }

    if (overlay === "model-picker") {
      if (key.name === "down" || (key.ctrl && key.name === "n")) {
        setCursor((c) => Math.min(Math.max(0, modelOptions.length - 1), c + 1));
      } else if (key.name === "up" || (key.ctrl && key.name === "p")) {
        setCursor((c) => Math.max(0, c - 1));
      }
      return;
    }

    if (overlay === "theme-picker") {
      if (key.name === "down" || key.name === "j") {
        setCursor((c) => Math.min(THEME_IDS.length - 1, c + 1));
      } else if (key.name === "up" || key.name === "k") {
        setCursor((c) => Math.max(0, c - 1));
      } else if (key.name === "return") {
        if (Date.now() - openedAtRef.current < 150) return;
        const picked = THEME_IDS[cursor];
        if (picked) onSelectTheme(picked);
        onClose();
      }
      return;
    }

    if (overlay === "new-thread") {
      if (key.name === "tab" && projects.length > 0) {
        setSelectedProjectIdx((i) => (i + 1) % projects.length);
      }
      return;
    }

    if (overlay === "help") {
      if (key.name === "q" || key.name === "?") {
        onClose();
      } else if (key.name === "return" && Date.now() - openedAtRef.current >= 150) {
        onClose();
      }
    }
  });

  if (!overlay) return null;

  return (
    <box
      position="absolute"
      top={0}
      left={0}
      width="100%"
      height="100%"
      justifyContent="center"
      alignItems="center"
      zIndex={100}
    >
      <box
        width={64}
        border
        borderStyle="rounded"
        borderColor={theme.borderFocused}
        backgroundColor={theme.bgPanel}
        flexDirection="column"
        padding={1}
        gap={1}
      >
        {overlay === "command-palette" ? (
          <>
            <box flexDirection="row" justifyContent="space-between">
              <text fg={theme.accent}>
                <strong>Command Palette</strong>
              </text>
              <text fg={theme.textSubtle}>Esc to close</text>
            </box>
            <box border borderStyle="single" borderColor={theme.border} height={3} paddingLeft={1}>
              <input
                value={query}
                focused
                placeholder="Type a command..."
                textColor={theme.text}
                backgroundColor={theme.bg}
                onInput={(v: string) => {
                  setQuery(v);
                  setCursor(0);
                }}
                onSubmit={() => {
                  const cmd = filteredCommands[cursor];
                  onClose();
                  cmd?.action();
                }}
              />
            </box>
            <box flexDirection="column" maxHeight={14}>
              {filteredCommands.slice(0, 12).map((cmd, idx) => (
                <box
                  key={cmd.id}
                  flexDirection="row"
                  justifyContent="space-between"
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={idx === cursor ? theme.bgSelected : theme.bgPanel}
                >
                  <text fg={idx === cursor ? theme.text : theme.textMuted}>{cmd.label}</text>
                  {cmd.shortcut ? <text fg={theme.textSubtle}>{cmd.shortcut}</text> : null}
                </box>
              ))}
            </box>
          </>
        ) : null}

        {overlay === "model-picker" ? (
          <>
            <box flexDirection="row" justifyContent="space-between">
              <text fg={theme.accent}>
                <strong>Select Provider & Model</strong>
              </text>
              <text fg={theme.textSubtle}>Esc to close</text>
            </box>
            <box border borderStyle="single" borderColor={theme.border} height={3} paddingLeft={1}>
              <input
                value={query}
                focused
                placeholder="Filter models..."
                textColor={theme.text}
                backgroundColor={theme.bg}
                onInput={(v: string) => {
                  setQuery(v);
                  setCursor(0);
                }}
                onSubmit={() => {
                  const opt = modelOptions[cursor];
                  if (opt) {
                    onSelectModel({
                      instanceId: opt.instanceId,
                      model: opt.model,
                    });
                  }
                  onClose();
                }}
              />
            </box>
            <box flexDirection="column" maxHeight={14}>
              {modelOptions.length === 0 ? (
                <text fg={theme.textSubtle}>No provider models reported by server.</text>
              ) : (
                modelOptions.slice(0, 12).map((opt, idx) => {
                  const isCurrent =
                    currentModel?.instanceId === opt.instanceId &&
                    currentModel?.model === opt.model;
                  return (
                    <box
                      key={`${opt.instanceId}:${opt.model}`}
                      flexDirection="row"
                      justifyContent="space-between"
                      paddingLeft={1}
                      paddingRight={1}
                      backgroundColor={idx === cursor ? theme.bgSelected : theme.bgPanel}
                    >
                      <text fg={opt.ready ? theme.text : theme.textSubtle}>
                        {`${isCurrent ? "● " : "  "}${opt.name}`}
                      </text>
                      <text fg={opt.ready ? theme.success : theme.textSubtle}>
                        {opt.ready ? "ready" : "unavailable"}
                      </text>
                    </box>
                  );
                })
              )}
            </box>
          </>
        ) : null}

        {overlay === "theme-picker" ? (
          <>
            <box flexDirection="row" justifyContent="space-between">
              <text fg={theme.accent}>
                <strong>Select Theme</strong>
              </text>
              <text fg={theme.textSubtle}>↑/↓ Enter · Esc</text>
            </box>
            <box flexDirection="column">
              {THEME_IDS.map((id, idx) => {
                const t = TUI_THEMES[id]!;
                return (
                  <box
                    key={id}
                    flexDirection="row"
                    justifyContent="space-between"
                    paddingLeft={1}
                    paddingRight={1}
                    backgroundColor={idx === cursor ? theme.bgSelected : theme.bgPanel}
                  >
                    <text fg={theme.text}>{`${id === theme.id ? "● " : "  "}${t.name}`}</text>
                    <text fg={t.accent}>███</text>
                  </box>
                );
              })}
            </box>
          </>
        ) : null}

        {overlay === "new-thread" ? (
          <>
            <text fg={theme.accent}>
              <strong>New Thread</strong>
            </text>
            {projects.length === 0 ? (
              <text fg={theme.warning}>No projects registered. Add a project first.</text>
            ) : (
              <>
                <text fg={theme.textMuted}>
                  {`Project (Tab to cycle): ${projects[selectedProjectIdx]?.title ?? ""}`}
                </text>
                <box
                  border
                  borderStyle="single"
                  borderColor={theme.border}
                  height={3}
                  paddingLeft={1}
                >
                  <input
                    value={textInput}
                    focused
                    placeholder="Thread title (optional, Enter to create)..."
                    textColor={theme.text}
                    backgroundColor={theme.bg}
                    onInput={(v: string) => setTextInput(v)}
                    onSubmit={(v: string) => {
                      const proj = projects[selectedProjectIdx];
                      if (proj) onCreateThread(proj.id, v || "New thread");
                      onClose();
                    }}
                  />
                </box>
              </>
            )}
          </>
        ) : null}

        {overlay === "add-project" ? (
          <>
            <text fg={theme.accent}>
              <strong>Add Project Workspace</strong>
            </text>
            <text fg={theme.textMuted}>Enter absolute directory path on the T3 Code server:</text>
            <box border borderStyle="single" borderColor={theme.border} height={3} paddingLeft={1}>
              <input
                value={textInput}
                focused
                placeholder="/path/to/your/repo"
                textColor={theme.text}
                backgroundColor={theme.bg}
                onInput={(v: string) => setTextInput(v)}
                onSubmit={(v: string) => {
                  if (v.trim()) onAddProject(v.trim());
                  onClose();
                }}
              />
            </box>
          </>
        ) : null}

        {overlay === "rename-thread" ? (
          <>
            <text fg={theme.accent}>
              <strong>Rename Thread</strong>
            </text>
            <box border borderStyle="single" borderColor={theme.border} height={3} paddingLeft={1}>
              <input
                value={textInput}
                focused
                placeholder="New thread title..."
                textColor={theme.text}
                backgroundColor={theme.bg}
                onInput={(v: string) => setTextInput(v)}
                onSubmit={(v: string) => {
                  if (v.trim()) onRenameThread(v.trim());
                  onClose();
                }}
              />
            </box>
          </>
        ) : null}

        {overlay === "help" ? (
          <>
            <box flexDirection="row" justifyContent="space-between">
              <text fg={theme.accent}>
                <strong>T3 Code Terminal · Keyboard Shortcuts</strong>
              </text>
              <text fg={theme.textSubtle}>Esc to close</text>
            </box>
            <box flexDirection="column" gap={0}>
              <text fg={theme.text}> Ctrl+P / Ctrl+K Command palette</text>
              <text fg={theme.text}> Ctrl+N New thread</text>
              <text fg={theme.text}> Ctrl+O Switch provider & model</text>
              <text fg={theme.text}> Ctrl+B Toggle sidebar</text>
              <text fg={theme.text}> Ctrl+E Toggle inspector (Diff / Git / Files / Term)</text>
              <text fg={theme.text}> Ctrl+X Stop active agent run</text>
              <text fg={theme.text}> Tab Cycle focus (Sidebar → Chat → Composer → Inspector)</text>
              <text fg={theme.text}> Esc Blur composer / close modal</text>
              <text fg={theme.text}> a / s / d Approve once / Approve session / Decline</text>
              <text fg={theme.text}> Ctrl+Q Quit T3 Code Terminal</text>
            </box>
            <text fg={theme.textSubtle}>
              Slash commands: /new /model /plan /mode /stop /diff /git /files /term /theme /help
            </text>
          </>
        ) : null}
      </box>
    </box>
  );
}
