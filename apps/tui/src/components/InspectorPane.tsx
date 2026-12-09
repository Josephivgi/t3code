import { useKeyboard } from "@opentui/react";
import type {
  ProjectEntry,
  ReviewDiffPreviewResult,
  VcsListRefsResult,
  VcsRefreshStatusResult,
} from "@t3tools/contracts";
import { useMemo, useState } from "react";

import { classifyDiffLine, splitDiffByFile } from "../client/diff.ts";
import type { TerminalBufferState } from "../client/store.ts";
import type { TuiTheme } from "../theme/themes.ts";
import { useScrollIntoView } from "./useScrollIntoView.ts";

export type InspectorTab = "diff" | "git" | "files" | "term";

interface InspectorPaneProps {
  theme: TuiTheme;
  width: number | undefined;
  focused: boolean;
  activeTab: InspectorTab;
  onChangeTab: (tab: InspectorTab) => void;
  vcsStatus: VcsRefreshStatusResult | null;
  vcsRefs: VcsListRefsResult | null;
  vcsLoading: boolean;
  diffPreview: ReviewDiffPreviewResult | null;
  diffLoading: boolean;
  projectFiles: ReadonlyArray<ProjectEntry>;
  filesLoading: boolean;
  filesDirectory: string | null;
  previewFile: { path: string; content: string } | null;
  terminal: TerminalBufferState | null;
  onRefreshDiff: () => void;
  onRefreshVcs: () => void;
  onSwitchBranch: (branch: string) => void;
  onPullBranch: () => void;
  onLoadFiles: (directory?: string) => void;
  onOpenFile: (path: string) => void;
  onClosePreviewFile: () => void;
  onOpenTerminal: () => void;
  onSendTerminalCommand: (cmd: string) => void;
  onTextEntryChange: (active: boolean) => void;
}

const TABS: ReadonlyArray<{ id: InspectorTab; label: string }> = [
  { id: "diff", label: "Diff" },
  { id: "git", label: "Git" },
  { id: "files", label: "Files" },
  { id: "term", label: "Term" },
];
const MAX_PATCH_LINES = 3000;
const MAX_PREVIEW_LINES = 2000;

function parentDirectory(dir: string | null): string | undefined {
  if (!dir) return undefined;
  const idx = dir.replace(/\/+$/, "").lastIndexOf("/");
  return idx > 0 ? dir.slice(0, idx) : undefined;
}

function baseName(p: string): string {
  const trimmed = p.replace(/\/+$/, "");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1) || trimmed;
}

export function InspectorPane(props: InspectorPaneProps) {
  const {
    theme,
    width,
    focused,
    activeTab,
    onChangeTab,
    vcsStatus,
    vcsRefs,
    vcsLoading,
    diffPreview,
    diffLoading,
    projectFiles,
    filesLoading,
    filesDirectory,
    previewFile,
    terminal,
  } = props;
  const [cursors, setCursors] = useState<Record<InspectorTab, number>>({
    diff: 0,
    git: 0,
    files: 0,
    term: 0,
  });
  const [sourceIndex, setSourceIndex] = useState(0);
  const [openPatchPath, setOpenPatchPath] = useState<string | null>(null);
  const [termInput, setTermInput] = useState("");
  const [termInputFocused, setTermInputFocused] = useState(false);

  const setTermFocus = (next: boolean) => {
    setTermInputFocused(next);
    props.onTextEntryChange(next);
  };

  const sources = diffPreview?.sources ?? [];
  const source = sources[Math.min(sourceIndex, Math.max(0, sources.length - 1))] ?? null;
  const patches = useMemo(() => (source ? splitDiffByFile(source.diff) : []), [source]);
  const diffFiles = useMemo(() => {
    if (source?.files && source.files.length > 0) {
      return source.files.map((f) => ({
        path: f.path,
        additions: f.additions,
        deletions: f.deletions,
      }));
    }
    return patches.map((p) => ({
      path: p.path,
      additions: p.lines.filter((l) => classifyDiffLine(l) === "add").length,
      deletions: p.lines.filter((l) => classifyDiffLine(l) === "del").length,
    }));
  }, [source, patches]);
  const openPatch = openPatchPath ? (patches.find((p) => p.path === openPatchPath) ?? null) : null;
  const patchLines = useMemo(
    () =>
      (openPatch?.lines ?? [])
        .slice(0, MAX_PATCH_LINES)
        .map((text, n) => ({ id: `L${n}`, text, kind: classifyDiffLine(text) })),
    [openPatch],
  );

  const branches = useMemo(
    () =>
      [...(vcsRefs?.refs ?? [])].sort((a, b) => {
        if (a.current !== b.current) return a.current ? -1 : 1;
        if (Boolean(a.isRemote) !== Boolean(b.isRemote)) return a.isRemote ? 1 : -1;
        return a.name.localeCompare(b.name);
      }),
    [vcsRefs],
  );

  const fileRows = useMemo(
    () => [
      ...(filesDirectory ? [{ path: "..", kind: "directory" as const, parent: true }] : []),
      ...projectFiles.map((e) => ({ path: e.path, kind: e.kind, parent: false })),
    ],
    [projectFiles, filesDirectory],
  );

  const listLength =
    activeTab === "diff"
      ? diffFiles.length
      : activeTab === "git"
        ? branches.length
        : fileRows.length;
  const cursor = Math.min(cursors[activeTab], Math.max(0, listLength - 1));
  const setCursor = (value: number) =>
    setCursors((prev) => ({ ...prev, [activeTab]: Math.max(0, Math.min(listLength - 1, value)) }));
  const scrollRef = useScrollIntoView(focused ? `insp-${activeTab}-${cursor}` : null);

  const switchTab = (tab: InspectorTab) => {
    if (termInputFocused) setTermFocus(false);
    onChangeTab(tab);
  };

  useKeyboard((key) => {
    if (!focused) return;

    if (termInputFocused) {
      if (key.name === "escape") setTermFocus(false);
      return;
    }

    const tabIdx = TABS.findIndex((t) => t.id === activeTab);
    if (/^[1-4]$/.test(key.name)) {
      switchTab(TABS[Number(key.name) - 1]!.id);
      return;
    }
    if (key.name === "[" || key.name === "]") {
      const delta = key.name === "]" ? 1 : TABS.length - 1;
      switchTab(TABS[(tabIdx + delta) % TABS.length]!.id);
      return;
    }

    const down = key.name === "j" || key.name === "down";
    const up = key.name === "k" || key.name === "up";

    if (activeTab === "diff") {
      if (openPatch) {
        if (key.name === "escape" || key.name === "backspace" || key.name === "h") {
          setOpenPatchPath(null);
        } else if (key.name === "n" || key.name === "p") {
          const idx = diffFiles.findIndex((f) => f.path === openPatch.path);
          const next = diffFiles[idx + (key.name === "n" ? 1 : -1)];
          if (next) {
            setOpenPatchPath(next.path);
            setCursor(idx + (key.name === "n" ? 1 : -1));
          }
        }
        return;
      }
      if (key.name === "r") props.onRefreshDiff();
      else if (key.name === "s" && sources.length > 1) {
        setSourceIndex((i) => (i + 1) % sources.length);
        setCursor(0);
      } else if (down) setCursor(cursor + 1);
      else if (up) setCursor(cursor - 1);
      else if ((key.name === "return" || key.name === "l") && diffFiles[cursor]) {
        setOpenPatchPath(diffFiles[cursor]!.path);
      }
      return;
    }

    if (activeTab === "git") {
      if (key.name === "r") props.onRefreshVcs();
      else if (key.name === "p") props.onPullBranch();
      else if (down) setCursor(cursor + 1);
      else if (up) setCursor(cursor - 1);
      else if (key.name === "return" && branches[cursor] && !branches[cursor]!.current) {
        props.onSwitchBranch(branches[cursor]!.name);
      }
      return;
    }

    if (activeTab === "files") {
      if (previewFile) {
        if (key.name === "escape" || key.name === "backspace" || key.name === "h") {
          props.onClosePreviewFile();
        }
        return;
      }
      if (key.name === "r") props.onLoadFiles(filesDirectory ?? undefined);
      else if (down) setCursor(cursor + 1);
      else if (up) setCursor(cursor - 1);
      else if ((key.name === "backspace" || key.name === "h") && filesDirectory) {
        props.onLoadFiles(parentDirectory(filesDirectory));
        setCursor(0);
      } else if (key.name === "return" || key.name === "l") {
        const row = fileRows[cursor];
        if (!row) return;
        if (row.parent) props.onLoadFiles(parentDirectory(filesDirectory));
        else if (row.kind === "directory") props.onLoadFiles(row.path);
        else props.onOpenFile(row.path);
        if (row.kind === "directory") setCursor(0);
      }
      return;
    }

    if (activeTab === "term" && (key.name === "i" || key.name === "return")) {
      if (!terminal) props.onOpenTerminal();
      setTermFocus(true);
    }
  });

  const header = (left: string, right?: string) => (
    <box
      height={1}
      flexShrink={0}
      width="100%"
      flexDirection="row"
      justifyContent="space-between"
      gap={1}
      paddingLeft={1}
      paddingRight={1}
      overflow="hidden"
    >
      <text fg={theme.info} wrapMode="none" flexShrink={1}>
        <strong>{left}</strong>
      </text>
      {right ? (
        <text fg={theme.textSubtle} wrapMode="none" flexShrink={0}>
          {right}
        </text>
      ) : null}
    </box>
  );

  const selectedRow = (idx: number) => focused && idx === cursor;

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
        flexShrink={0}
        height={1}
        width="100%"
        flexDirection="row"
        backgroundColor={theme.bgElevated}
      >
        {TABS.map((tab, idx) => {
          const active = tab.id === activeTab;
          return (
            <box
              key={tab.id}
              height={1}
              flexShrink={0}
              paddingLeft={1}
              paddingRight={1}
              backgroundColor={
                active ? (focused ? theme.accent : theme.bgSelected) : theme.bgElevated
              }
            >
              <text
                fg={active ? (focused ? theme.accentText : theme.text) : theme.textMuted}
                wrapMode="none"
              >
                {active ? <strong>{`${idx + 1} ${tab.label}`}</strong> : `${idx + 1} ${tab.label}`}
              </text>
            </box>
          );
        })}
      </box>

      {activeTab === "diff" ? (
        openPatch ? (
          <box flexGrow={1} flexDirection="column">
            {header(openPatch.path, "n/p file · Esc back")}
            <scrollbox flexGrow={1} focused={focused} paddingLeft={1} paddingRight={1}>
              <box flexDirection="column">
                {patchLines.map((line) => (
                  <text
                    key={line.id}
                    wrapMode="char"
                    fg={
                      line.kind === "add"
                        ? theme.diffAdd
                        : line.kind === "del"
                          ? theme.diffDel
                          : line.kind === "hunk"
                            ? theme.accent
                            : line.kind === "meta"
                              ? theme.textSubtle
                              : theme.textMuted
                    }
                  >
                    {line.text || " "}
                  </text>
                ))}
                {openPatch.lines.length > MAX_PATCH_LINES ? (
                  <text
                    fg={theme.warning}
                  >{`… ${openPatch.lines.length - MAX_PATCH_LINES} more lines`}</text>
                ) : null}
              </box>
            </scrollbox>
          </box>
        ) : (
          <box flexGrow={1} flexDirection="column">
            {header(
              source ? source.title : "Changes",
              sources.length > 1 ? "s source · r refresh" : "r refresh",
            )}
            {diffFiles.length > 0 ? (
              <box flexShrink={0} height={1} paddingLeft={1} flexDirection="row" gap={1}>
                <text fg={theme.textMuted} wrapMode="none">{`${diffFiles.length} files`}</text>
                <text fg={theme.diffAdd} wrapMode="none">
                  {`+${diffFiles.reduce((n, f) => n + f.additions, 0)}`}
                </text>
                <text fg={theme.diffDel} wrapMode="none">
                  {`-${diffFiles.reduce((n, f) => n + f.deletions, 0)}`}
                </text>
                {source?.truncated ? <text fg={theme.warning}>truncated</text> : null}
              </box>
            ) : null}
            <scrollbox ref={scrollRef} flexGrow={1} width="100%" paddingTop={1}>
              <box flexDirection="column" width="100%">
                {diffLoading && diffFiles.length === 0 ? (
                  <text fg={theme.textMuted}> Loading changes…</text>
                ) : diffFiles.length === 0 ? (
                  <text fg={theme.textSubtle}> No uncommitted changes.</text>
                ) : (
                  diffFiles.map((file, idx) => (
                    <box
                      key={file.path}
                      id={`insp-diff-${idx}`}
                      height={1}
                      flexShrink={0}
                      width="100%"
                      flexDirection="row"
                      justifyContent="space-between"
                      gap={1}
                      paddingLeft={1}
                      paddingRight={1}
                      overflow="hidden"
                      backgroundColor={selectedRow(idx) ? theme.bgSelected : theme.bgPanel}
                    >
                      <text
                        fg={selectedRow(idx) ? theme.text : theme.textMuted}
                        wrapMode="none"
                        flexShrink={1}
                      >
                        {file.path}
                      </text>
                      <box flexDirection="row" gap={1} flexShrink={0}>
                        <text fg={theme.diffAdd} wrapMode="none">{`+${file.additions}`}</text>
                        <text fg={theme.diffDel} wrapMode="none">{`-${file.deletions}`}</text>
                      </box>
                    </box>
                  ))
                )}
              </box>
            </scrollbox>
            {diffFiles.length > 0 ? (
              <text fg={theme.textSubtle} paddingLeft={1} flexShrink={0}>
                Enter opens the file's diff
              </text>
            ) : null}
          </box>
        )
      ) : null}

      {activeTab === "git" ? (
        <box flexGrow={1} flexDirection="column">
          {header(
            vcsStatus
              ? `⎇ ${vcsStatus.refName ?? "detached HEAD"}`
              : vcsLoading
                ? "Loading…"
                : "Git",
            "p pull · r refresh",
          )}
          {vcsStatus ? (
            <box
              flexDirection="row"
              gap={1}
              paddingLeft={1}
              flexShrink={0}
              height={1}
              overflow="hidden"
            >
              <text
                fg={vcsStatus.hasWorkingTreeChanges ? theme.warning : theme.success}
                wrapMode="none"
              >
                {vcsStatus.hasWorkingTreeChanges
                  ? `● ${vcsStatus.workingTree.fileCount ?? vcsStatus.workingTree.files.length} changed`
                  : "✓ clean"}
              </text>
              {vcsStatus.hasWorkingTreeChanges ? (
                <text fg={theme.textSubtle} wrapMode="none">
                  {`+${vcsStatus.workingTree.insertions} -${vcsStatus.workingTree.deletions}`}
                </text>
              ) : null}
              {vcsStatus.aheadCount ? (
                <text fg={theme.info} wrapMode="none">{`↑${vcsStatus.aheadCount}`}</text>
              ) : null}
              {vcsStatus.behindCount ? (
                <text fg={theme.warning} wrapMode="none">{`↓${vcsStatus.behindCount}`}</text>
              ) : null}
              {vcsStatus.pr ? (
                <text fg={theme.accent} wrapMode="none">{`PR #${vcsStatus.pr.number}`}</text>
              ) : null}
            </box>
          ) : null}
          <scrollbox ref={scrollRef} flexGrow={1} width="100%" paddingTop={1}>
            <box flexDirection="column" width="100%">
              {branches.length === 0 ? (
                <text fg={theme.textSubtle}>
                  {vcsLoading
                    ? " Loading branches…"
                    : vcsRefs && !vcsRefs.isRepo
                      ? " Not a git repository."
                      : " No branches found."}
                </text>
              ) : (
                branches.map((br, idx) => (
                  <box
                    key={`${br.isRemote ? "r" : "l"}:${br.name}`}
                    id={`insp-git-${idx}`}
                    height={1}
                    flexShrink={0}
                    width="100%"
                    paddingLeft={1}
                    paddingRight={1}
                    flexDirection="row"
                    justifyContent="space-between"
                    gap={1}
                    overflow="hidden"
                    backgroundColor={selectedRow(idx) ? theme.bgSelected : theme.bgPanel}
                  >
                    <text
                      fg={
                        br.current
                          ? theme.success
                          : br.isRemote
                            ? theme.textSubtle
                            : theme.textMuted
                      }
                      wrapMode="none"
                      flexShrink={1}
                    >
                      {`${br.current ? "● " : "  "}${br.name}`}
                    </text>
                    {br.isDefault ? (
                      <text fg={theme.textSubtle} wrapMode="none" flexShrink={0}>
                        default
                      </text>
                    ) : null}
                  </box>
                ))
              )}
            </box>
          </scrollbox>
          {branches.length > 0 ? (
            <text fg={theme.textSubtle} paddingLeft={1} flexShrink={0}>
              Enter checks out the branch
            </text>
          ) : null}
        </box>
      ) : null}

      {activeTab === "files" ? (
        previewFile ? (
          <box flexGrow={1} flexDirection="column">
            {header(previewFile.path, "Esc back")}
            <scrollbox flexGrow={1} focused={focused} paddingLeft={1} paddingRight={1}>
              <text fg={theme.text} wrapMode="char">
                {(() => {
                  const lines = previewFile.content.split(/\r?\n/);
                  const shown = lines.slice(0, MAX_PREVIEW_LINES);
                  const pad = String(shown.length).length;
                  const body = shown
                    .map((line, i) => `${String(i + 1).padStart(pad)} │ ${line}`)
                    .join("\n");
                  return lines.length > MAX_PREVIEW_LINES
                    ? `${body}\n… ${lines.length - MAX_PREVIEW_LINES} more lines`
                    : body;
                })()}
              </text>
            </scrollbox>
          </box>
        ) : (
          <box flexGrow={1} flexDirection="column">
            {header(filesDirectory ? `/${filesDirectory}` : "/", "r refresh")}
            <scrollbox ref={scrollRef} flexGrow={1} width="100%" paddingTop={1}>
              <box flexDirection="column" width="100%">
                {filesLoading && fileRows.length === 0 ? (
                  <text fg={theme.textMuted}> Loading files…</text>
                ) : fileRows.length === 0 ? (
                  <text fg={theme.textSubtle}> Empty folder.</text>
                ) : (
                  fileRows.map((row, idx) => (
                    <box
                      key={row.path}
                      id={`insp-files-${idx}`}
                      height={1}
                      flexShrink={0}
                      width="100%"
                      paddingLeft={1}
                      paddingRight={1}
                      overflow="hidden"
                      backgroundColor={selectedRow(idx) ? theme.bgSelected : theme.bgPanel}
                    >
                      <text
                        fg={
                          row.kind === "directory"
                            ? theme.info
                            : selectedRow(idx)
                              ? theme.text
                              : theme.textMuted
                        }
                        wrapMode="none"
                      >
                        {row.parent
                          ? "↰ .."
                          : `${row.kind === "directory" ? "▸ " : "  "}${baseName(row.path)}${row.kind === "directory" ? "/" : ""}`}
                      </text>
                    </box>
                  ))
                )}
              </box>
            </scrollbox>
            <text fg={theme.textSubtle} paddingLeft={1} flexShrink={0}>
              Enter opens · Backspace goes up
            </text>
          </box>
        )
      ) : null}

      {activeTab === "term" ? (
        <box flexGrow={1} flexDirection="column">
          {header(
            terminal ? (terminal.running ? "● Shell running" : "○ Shell exited") : "Shell",
            termInputFocused ? "Esc leaves input" : "Enter to type",
          )}
          <scrollbox
            flexGrow={1}
            stickyScroll
            stickyStart="bottom"
            paddingLeft={1}
            paddingRight={1}
          >
            <text fg={theme.text} wrapMode="char">
              {terminal
                ? terminal.lines.join("\n")
                : "Press Enter to start a shell in this thread's workspace."}
            </text>
            {terminal?.error ? <text fg={theme.error}>{terminal.error}</text> : null}
          </scrollbox>
          <box
            height={3}
            flexShrink={0}
            border
            borderStyle="rounded"
            borderColor={termInputFocused ? theme.borderFocused : theme.border}
            backgroundColor={theme.bg}
            flexDirection="row"
            alignItems="center"
            paddingLeft={1}
            paddingRight={1}
            gap={1}
          >
            <text fg={theme.success}>$</text>
            <box flexGrow={1}>
              <input
                value={termInput}
                focused={focused && termInputFocused}
                placeholder="command"
                textColor={theme.text}
                focusedTextColor={theme.text}
                backgroundColor={theme.bg}
                focusedBackgroundColor={theme.bg}
                placeholderColor={theme.textSubtle}
                onInput={(v: string) => setTermInput(v)}
                onSubmit={(v: string) => {
                  if (!terminal) props.onOpenTerminal();
                  if (v.trim()) {
                    props.onSendTerminalCommand(v);
                    setTermInput("");
                  }
                }}
              />
            </box>
          </box>
        </box>
      ) : null}
    </box>
  );
}
