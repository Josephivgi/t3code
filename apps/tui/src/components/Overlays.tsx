import { useKeyboard, useTerminalDimensions } from "@opentui/react";
import type {
  ModelSelection,
  OrchestrationProjectShell,
  ProjectId,
  ProviderInstanceId,
  ServerProvider,
} from "@t3tools/contracts";
import { type ReactNode, useMemo, useState } from "react";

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
  defaultProjectId: ProjectId | null;
  currentThreadTitle?: string;
  currentThemeId: string;
  onSelectModel: (selection: ModelSelection) => void;
  onPreviewTheme: (themeId: string) => void;
  onSelectTheme: (themeId: string) => void;
  onCreateThread: (projectId: ProjectId, title: string) => void;
  onAddProject: (workspaceRoot: string) => void;
  onRenameThread: (title: string) => void;
}

/** True when every word of the query appears in the haystack. */
export function matchesQuery(haystack: string, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const target = haystack.toLowerCase();
  return words.every((word) => target.includes(word));
}

/** The slice of a list to show so the cursor stays inside a window of `size` rows. */
export function visibleWindow(length: number, cursor: number, size: number): [number, number] {
  if (length <= size) return [0, length];
  const start = Math.max(0, Math.min(cursor - Math.floor(size / 2), length - size));
  return [start, start + size];
}

const HELP_SECTIONS: ReadonlyArray<{ title: string; rows: ReadonlyArray<[string, string]> }> = [
  {
    title: "Anywhere",
    rows: [
      ["Ctrl+P / Ctrl+K", "Command palette"],
      ["Ctrl+N", "New thread"],
      ["Ctrl+O", "Provider and model"],
      ["Ctrl+T", "Theme"],
      ["Ctrl+B / Ctrl+E", "Sidebar / inspector"],
      ["Tab / Shift+Tab", "Move focus between panes"],
      ["Ctrl+X", "Stop the running agent"],
      ["Ctrl+Q", "Quit"],
    ],
  },
  {
    title: "Chat",
    rows: [
      ["i or Enter", "Type a message"],
      ["Esc", "Leave the message box"],
      ["↑/↓ PgUp/PgDn", "Scroll the conversation"],
      ["w", "Show or fold all work steps"],
      ["1-9 (y/n)", "Answer an approval or question"],
    ],
  },
  {
    title: "Sidebar",
    rows: [
      ["j/k  g/G", "Move, jump to top/bottom"],
      ["Enter", "Open thread (new thread on a project)"],
      ["h/l  Space", "Fold or unfold a project"],
      ["/", "Filter threads"],
      ["p / a / A", "Pin / archive / show archived"],
    ],
  },
  {
    title: "Inspector",
    rows: [
      ["1-4  [ ]", "Diff, Git, Files, Term"],
      ["Enter / Esc", "Open / go back"],
      ["r", "Refresh"],
    ],
  },
];

export function Overlays({
  theme,
  overlay,
  onClose,
  commands,
  providers,
  currentModel,
  projects,
  defaultProjectId,
  currentThreadTitle,
  currentThemeId,
  onSelectModel,
  onPreviewTheme,
  onSelectTheme,
  onCreateThread,
  onAddProject,
  onRenameThread,
}: OverlaysProps) {
  const { width: termWidth, height: termHeight } = useTerminalDimensions();
  // App remounts this component for each overlay, so initial state is the state on open.
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(() => {
    if (overlay === "theme-picker") return Math.max(0, THEME_IDS.indexOf(currentThemeId));
    if (overlay !== "model-picker") return 0;
    const idx = providers
      .flatMap((p) => p.models.map((m) => `${p.instanceId}:${m.slug}`))
      .indexOf(`${currentModel?.instanceId}:${currentModel?.model}`);
    return Math.max(0, idx);
  });
  const [textInput, setTextInput] = useState(() =>
    overlay === "rename-thread" ? (currentThreadTitle ?? "") : "",
  );
  const [projectIdx, setProjectIdx] = useState(() =>
    Math.max(
      0,
      projects.findIndex((p) => p.id === defaultProjectId),
    ),
  );
  const [openedAt] = useState(() => Date.now());

  const filteredCommands = useMemo(
    () => commands.filter((c) => matchesQuery(`${c.label} ${c.shortcut ?? ""}`, query)),
    [commands, query],
  );

  const modelOptions = useMemo(() => {
    const list: Array<{
      instanceId: ProviderInstanceId;
      model: string;
      provider: string;
      name: string;
      ready: boolean;
      status: string;
    }> = [];
    for (const p of providers) {
      const provider = p.displayName ?? p.driver;
      for (const m of p.models) {
        list.push({
          instanceId: p.instanceId,
          model: m.slug,
          provider,
          name: m.name,
          ready: p.enabled && p.status === "ready",
          status: !p.enabled ? "disabled" : p.status,
        });
      }
    }
    return list.filter((item) =>
      matchesQuery(`${item.provider} ${item.name} ${item.model}`, query),
    );
  }, [providers, query]);

  const justOpened = () => Date.now() - openedAt < 150;

  useKeyboard((key) => {
    if (!overlay) return;
    if (key.name === "escape") {
      onClose();
      return;
    }
    const down = key.name === "down" || (key.ctrl && key.name === "n");
    const up = key.name === "up" || (key.ctrl && key.name === "p");

    if (overlay === "command-palette" || overlay === "model-picker") {
      const length = overlay === "command-palette" ? filteredCommands.length : modelOptions.length;
      if (down) setCursor((c) => Math.min(Math.max(0, length - 1), c + 1));
      else if (up) setCursor((c) => Math.max(0, c - 1));
      return;
    }

    if (overlay === "theme-picker") {
      let next = cursor;
      if (down || key.name === "j") next = Math.min(THEME_IDS.length - 1, cursor + 1);
      else if (up || key.name === "k") next = Math.max(0, cursor - 1);
      else if (key.name === "return" && !justOpened()) {
        const picked = THEME_IDS[cursor];
        if (picked) onSelectTheme(picked);
        onClose();
        return;
      }
      if (next !== cursor) {
        setCursor(next);
        onPreviewTheme(THEME_IDS[next]!);
      }
      return;
    }

    if (overlay === "new-thread" && key.name === "tab" && projects.length > 0) {
      setProjectIdx((i) => (i + (key.shift ? projects.length - 1 : 1)) % projects.length);
      return;
    }

    if (
      overlay === "help" &&
      (key.name === "q" || key.name === "?" || (key.name === "return" && !justOpened()))
    ) {
      onClose();
    }
  });

  if (!overlay) return null;

  const boxWidth = Math.max(36, Math.min(overlay === "help" ? 76 : 68, termWidth - 4));
  const listRows = Math.max(4, Math.min(12, termHeight - 12));

  const title = (label: string, hint = "Esc close") => (
    <box flexDirection="row" justifyContent="space-between" height={1}>
      <text fg={theme.accent} wrapMode="none">
        <strong>{label}</strong>
      </text>
      <text fg={theme.textSubtle} wrapMode="none">
        {hint}
      </text>
    </box>
  );

  const field = (props: {
    value: string;
    placeholder: string;
    onInput: (v: string) => void;
    onSubmit: (v: string) => void;
  }) => (
    <box
      border
      borderStyle="rounded"
      borderColor={theme.borderFocused}
      backgroundColor={theme.bg}
      height={3}
      paddingLeft={1}
      paddingRight={1}
    >
      <input
        value={props.value}
        focused
        placeholder={props.placeholder}
        textColor={theme.text}
        focusedTextColor={theme.text}
        backgroundColor={theme.bg}
        focusedBackgroundColor={theme.bg}
        placeholderColor={theme.textSubtle}
        onInput={props.onInput}
        onSubmit={props.onSubmit}
      />
    </box>
  );

  const moreLine = (start: number, end: number, length: number) =>
    length > end - start ? (
      <text fg={theme.textSubtle} wrapMode="none">
        {`${start > 0 ? "↑ " : "  "}${cursorLabel(cursor, length)}${end < length ? " ↓" : ""}`}
      </text>
    ) : null;

  let body: ReactNode = null;

  if (overlay === "command-palette") {
    const [start, end] = visibleWindow(filteredCommands.length, cursor, listRows);
    body = (
      <>
        {title("Commands")}
        {field({
          value: query,
          placeholder: "Type to filter…",
          onInput: (v) => {
            setQuery(v);
            setCursor(0);
          },
          onSubmit: () => {
            const cmd = filteredCommands[cursor];
            onClose();
            cmd?.action();
          },
        })}
        <box flexDirection="column">
          {filteredCommands.length === 0 ? (
            <text fg={theme.textSubtle}>No matching commands.</text>
          ) : (
            filteredCommands.slice(start, end).map((cmd, i) => {
              const selected = start + i === cursor;
              return (
                <box
                  key={cmd.id}
                  height={1}
                  flexDirection="row"
                  justifyContent="space-between"
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={selected ? theme.bgSelected : theme.bgPanel}
                >
                  <text fg={selected ? theme.text : theme.textMuted} wrapMode="none">
                    {cmd.label}
                  </text>
                  {cmd.shortcut ? (
                    <text fg={theme.textSubtle} wrapMode="none">
                      {cmd.shortcut}
                    </text>
                  ) : null}
                </box>
              );
            })
          )}
          {moreLine(start, end, filteredCommands.length)}
        </box>
      </>
    );
  } else if (overlay === "model-picker") {
    const [start, end] = visibleWindow(modelOptions.length, cursor, listRows);
    body = (
      <>
        {title("Provider and model")}
        {field({
          value: query,
          placeholder: "Filter by provider or model…",
          onInput: (v) => {
            setQuery(v);
            setCursor(0);
          },
          onSubmit: () => {
            const opt = modelOptions[cursor];
            if (opt) onSelectModel({ instanceId: opt.instanceId, model: opt.model });
            onClose();
          },
        })}
        <box flexDirection="column">
          {modelOptions.length === 0 ? (
            <text fg={theme.textSubtle}>
              {providers.length === 0 ? "The server reported no providers." : "No matching models."}
            </text>
          ) : (
            modelOptions.slice(start, end).map((opt, i) => {
              const idx = start + i;
              const selected = idx === cursor;
              const isCurrent =
                currentModel?.instanceId === opt.instanceId && currentModel.model === opt.model;
              return (
                <box
                  key={`${opt.instanceId}:${opt.model}`}
                  height={1}
                  flexDirection="row"
                  justifyContent="space-between"
                  gap={1}
                  paddingLeft={1}
                  paddingRight={1}
                  overflow="hidden"
                  backgroundColor={selected ? theme.bgSelected : theme.bgPanel}
                >
                  <text
                    fg={opt.ready ? theme.text : theme.textSubtle}
                    wrapMode="none"
                    flexShrink={1}
                  >
                    <span fg={theme.accent}>{isCurrent ? "● " : "  "}</span>
                    {opt.name}
                  </text>
                  <text wrapMode="none" flexShrink={0}>
                    <span fg={theme.textSubtle}>{`${opt.provider} · `}</span>
                    <span fg={opt.ready ? theme.success : theme.textSubtle}>
                      {opt.ready ? "ready" : opt.status}
                    </span>
                  </text>
                </box>
              );
            })
          )}
          {moreLine(start, end, modelOptions.length)}
        </box>
      </>
    );
  } else if (overlay === "theme-picker") {
    body = (
      <>
        {title("Theme", "↑/↓ preview · Enter keep · Esc cancel")}
        <box flexDirection="column">
          {THEME_IDS.map((id, idx) => {
            const t = TUI_THEMES[id]!;
            const selected = idx === cursor;
            return (
              <box
                key={id}
                height={1}
                flexDirection="row"
                justifyContent="space-between"
                paddingLeft={1}
                paddingRight={1}
                backgroundColor={selected ? theme.bgSelected : theme.bgPanel}
              >
                <text fg={selected ? theme.text : theme.textMuted} wrapMode="none">
                  {`${id === currentThemeId ? "● " : "  "}${t.name}`}
                </text>
                <text wrapMode="none">
                  <span fg={t.accent}>██</span>
                  <span fg={t.success}>██</span>
                  <span fg={t.warning}>██</span>
                  <span fg={t.error}>██</span>
                  <span fg={t.bgElevated}>██</span>
                </text>
              </box>
            );
          })}
        </box>
      </>
    );
  } else if (overlay === "new-thread") {
    const project = projects[projectIdx];
    body = (
      <>
        {title("New thread")}
        {projects.length === 0 ? (
          <text fg={theme.warning}>Add a project first (Ctrl+P → Add project).</text>
        ) : (
          <>
            <text fg={theme.textMuted} wrapMode="none">
              {"Project: "}
              <span fg={theme.info}>{project?.title ?? ""}</span>
              {projects.length > 1 ? <span fg={theme.textSubtle}> (Tab to change)</span> : null}
            </text>
            {field({
              value: textInput,
              placeholder: "Title (optional), then Enter",
              onInput: setTextInput,
              onSubmit: (v) => {
                if (project) onCreateThread(project.id, v.trim() || "New thread");
                onClose();
              },
            })}
          </>
        )}
      </>
    );
  } else if (overlay === "add-project") {
    body = (
      <>
        {title("Add project")}
        <text fg={theme.textMuted}>Folder path on the machine running the T3 Code server:</text>
        {field({
          value: textInput,
          placeholder: "/path/to/repo",
          onInput: setTextInput,
          onSubmit: (v) => {
            if (v.trim()) onAddProject(v.trim());
            onClose();
          },
        })}
      </>
    );
  } else if (overlay === "rename-thread") {
    body = (
      <>
        {title("Rename thread")}
        {field({
          value: textInput,
          placeholder: "Thread title",
          onInput: setTextInput,
          onSubmit: (v) => {
            if (v.trim()) onRenameThread(v.trim());
            onClose();
          },
        })}
      </>
    );
  } else if (overlay === "help") {
    body = (
      <>
        {title("Keyboard shortcuts")}
        <scrollbox maxHeight={Math.max(8, termHeight - 8)}>
          <box flexDirection="column" gap={1}>
            {HELP_SECTIONS.map((section) => (
              <box key={section.title} flexDirection="column">
                <text fg={theme.info}>
                  <strong>{section.title}</strong>
                </text>
                {section.rows.map(([keys, label]) => (
                  <box key={keys} flexDirection="row" height={1}>
                    <text fg={theme.accent} width={18} wrapMode="none">
                      {keys}
                    </text>
                    <text fg={theme.textMuted} wrapMode="none">
                      {label}
                    </text>
                  </box>
                ))}
              </box>
            ))}
            <text fg={theme.textSubtle}>
              Slash commands: /new /model /plan /mode /stop /diff /git /branch name /files /term
              /theme /project /rename /help /quit
            </text>
          </box>
        </scrollbox>
      </>
    );
  }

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
      backgroundColor={theme.backdrop}
    >
      <box
        width={boxWidth}
        border
        borderStyle="rounded"
        borderColor={theme.borderFocused}
        backgroundColor={theme.bgPanel}
        flexDirection="column"
        paddingLeft={1}
        paddingRight={1}
        paddingTop={1}
        paddingBottom={1}
        gap={1}
      >
        {body}
      </box>
    </box>
  );
}

function cursorLabel(cursor: number, length: number): string {
  return `${Math.min(cursor + 1, length)} of ${length}`;
}
