import { useKeyboard } from "@opentui/react";
import type { ProjectEntry, ReviewDiffPreviewResult, VcsListRefsResult } from "@t3tools/contracts";
import { useState } from "react";

import type { TerminalBufferState } from "../client/store.ts";
import type { TuiTheme } from "../theme/themes.ts";

export type InspectorTab = "diff" | "git" | "files" | "term";

interface InspectorPaneProps {
  theme: TuiTheme;
  focused: boolean;
  activeTab: InspectorTab;
  onChangeTab: (tab: InspectorTab) => void;
  vcsStatus: any | null;
  vcsRefs: VcsListRefsResult | null;
  diffPreview: ReviewDiffPreviewResult | null;
  diffLoading: boolean;
  projectFiles: ReadonlyArray<ProjectEntry>;
  filesLoading: boolean;
  previewFile: { path: string; content: string } | null;
  terminal: TerminalBufferState | null;
  onRefreshDiff: () => void;
  onRefreshVcs: () => void;
  onSwitchBranch: (branch: string) => void;
  onPullBranch: () => void;
  onLoadFiles: () => void;
  onOpenFile: (path: string) => void;
  onClosePreviewFile: () => void;
  onOpenTerminal: () => void;
  onSendTerminalCommand: (cmd: string) => void;
}

const TABS: InspectorTab[] = ["diff", "git", "files", "term"];

export function InspectorPane({
  theme,
  focused,
  activeTab,
  onChangeTab,
  vcsStatus,
  vcsRefs,
  diffPreview,
  diffLoading,
  projectFiles,
  filesLoading,
  previewFile,
  terminal,
  onRefreshDiff,
  onRefreshVcs,
  onSwitchBranch,
  onPullBranch,
  onLoadFiles,
  onOpenFile,
  onClosePreviewFile,
  onOpenTerminal,
  onSendTerminalCommand,
}: InspectorPaneProps) {
  const [cursor, setCursor] = useState(0);
  const [termInput, setTermInput] = useState("");
  const [termInputFocused, setTermInputFocused] = useState(false);

  const branches = vcsRefs?.refs ?? [];
  const diffSources = diffPreview?.sources ?? [];
  const primaryDiffSource =
    diffSources.find((s) => s.kind === "working-tree") ?? diffSources[0] ?? null;
  const diffFiles = primaryDiffSource?.files ?? [];
  const rawDiffLines = primaryDiffSource?.diff
    ? primaryDiffSource.diff.split("\n").slice(0, 120)
    : [];

  useKeyboard((key) => {
    if (!focused) return;

    if (termInputFocused) {
      if (key.name === "escape") {
        setTermInputFocused(false);
      }
      return;
    }

    if (key.name === "1") {
      onChangeTab("diff");
      setCursor(0);
      return;
    }
    if (key.name === "2") {
      onChangeTab("git");
      setCursor(0);
      return;
    }
    if (key.name === "3") {
      onChangeTab("files");
      setCursor(0);
      return;
    }
    if (key.name === "4") {
      onChangeTab("term");
      setCursor(0);
      return;
    }
    if (key.name === "[") {
      const idx = TABS.indexOf(activeTab);
      onChangeTab(TABS[(idx + TABS.length - 1) % TABS.length]!);
      setCursor(0);
      return;
    }
    if (key.name === "]") {
      const idx = TABS.indexOf(activeTab);
      onChangeTab(TABS[(idx + 1) % TABS.length]!);
      setCursor(0);
      return;
    }

    if (activeTab === "diff") {
      if (key.name === "r") onRefreshDiff();
      if (key.name === "j" || key.name === "down") {
        setCursor((c) => Math.min(Math.max(0, diffFiles.length - 1), c + 1));
      }
      if (key.name === "k" || key.name === "up") {
        setCursor((c) => Math.max(0, c - 1));
      }
      return;
    }

    if (activeTab === "git") {
      if (key.name === "r") onRefreshVcs();
      if (key.name === "p") onPullBranch();
      if (key.name === "j" || key.name === "down") {
        setCursor((c) => Math.min(Math.max(0, branches.length - 1), c + 1));
      }
      if (key.name === "k" || key.name === "up") {
        setCursor((c) => Math.max(0, c - 1));
      }
      if (key.name === "return" && branches[cursor]) {
        onSwitchBranch(branches[cursor]!.name);
      }
      return;
    }

    if (activeTab === "files") {
      if (previewFile && (key.name === "escape" || key.name === "backspace")) {
        onClosePreviewFile();
        return;
      }
      if (key.name === "r") onLoadFiles();
      if (key.name === "j" || key.name === "down") {
        setCursor((c) => Math.min(Math.max(0, projectFiles.length - 1), c + 1));
      }
      if (key.name === "k" || key.name === "up") {
        setCursor((c) => Math.max(0, c - 1));
      }
      if (key.name === "return" && projectFiles[cursor]) {
        const entry = projectFiles[cursor]!;
        if (entry.kind === "file") {
          onOpenFile(entry.path);
        }
      }
      return;
    }

    if (activeTab === "term") {
      if (key.name === "i" || key.name === "return") {
        if (!terminal) {
          onOpenTerminal();
        }
        setTermInputFocused(true);
      }
    }
  });

  return (
    <box
      width={44}
      height="100%"
      flexDirection="column"
      border
      borderStyle="single"
      borderColor={focused ? theme.borderFocused : theme.border}
      backgroundColor={theme.bgPanel}
    >
      {/* Tabs */}
      <box
        height={1}
        width="100%"
        flexDirection="row"
        gap={1}
        paddingLeft={1}
        paddingRight={1}
        backgroundColor={theme.bgElevated}
      >
        {TABS.map((tab, idx) => {
          const active = tab === activeTab;
          return (
            <text key={tab} fg={active ? theme.accent : theme.textMuted}>
              {active ? (
                <strong>{`[${idx + 1}:${tab.toUpperCase()}]`}</strong>
              ) : (
                `${idx + 1}:${tab}`
              )}
            </text>
          );
        })}
      </box>

      {/* Tab Body */}
      {activeTab === "diff" ? (
        <scrollbox flexGrow={1} width="100%" padding={1}>
          <box flexDirection="column" gap={1}>
            <box flexDirection="row" justifyContent="space-between">
              <text fg={theme.info}>
                <strong>Working Tree Changes</strong>
              </text>
              <text fg={theme.textSubtle}>r:refresh</text>
            </box>
            {diffLoading ? (
              <text fg={theme.textMuted}>Loading diff...</text>
            ) : diffFiles.length === 0 && rawDiffLines.length === 0 ? (
              <text fg={theme.textSubtle}>Clean working tree (no uncommitted changes).</text>
            ) : (
              <>
                {diffFiles.map((file, idx) => {
                  const selected = focused && idx === cursor;
                  const adds = file.additions ?? 0;
                  const dels = file.deletions ?? 0;
                  return (
                    <box
                      key={file.path ?? idx}
                      flexDirection="row"
                      justifyContent="space-between"
                      backgroundColor={selected ? theme.bgSelected : theme.bgPanel}
                    >
                      <text fg={theme.text}>{file.path}</text>
                      <box flexDirection="row" gap={1}>
                        {adds > 0 ? <text fg={theme.diffAdd}>{`+${adds}`}</text> : null}
                        {dels > 0 ? <text fg={theme.diffDel}>{`-${dels}`}</text> : null}
                      </box>
                    </box>
                  );
                })}
                {rawDiffLines.length > 0 ? (
                  <box flexDirection="column" marginTop={1}>
                    {rawDiffLines.map((line, i) => (
                      <text
                        key={i}
                        fg={
                          line.startsWith("+") && !line.startsWith("+++")
                            ? theme.diffAdd
                            : line.startsWith("-") && !line.startsWith("---")
                              ? theme.diffDel
                              : line.startsWith("@@")
                                ? theme.accent
                                : theme.textMuted
                        }
                      >
                        {line}
                      </text>
                    ))}
                  </box>
                ) : null}
              </>
            )}
          </box>
        </scrollbox>
      ) : null}

      {activeTab === "git" ? (
        <scrollbox flexGrow={1} width="100%" padding={1}>
          <box flexDirection="column" gap={1}>
            <box flexDirection="row" justifyContent="space-between">
              <text fg={theme.info}>
                <strong>{`Branch: ${vcsStatus?.branch ?? vcsStatus?.refName ?? "none"}`}</strong>
              </text>
              <text fg={theme.textSubtle}>p:pull r:refresh</text>
            </box>
            {vcsStatus ? (
              <text fg={vcsStatus.hasWorkingTreeChanges ? theme.warning : theme.success}>
                {vcsStatus.hasWorkingTreeChanges ? "● Dirty working tree" : "✓ Clean working tree"}
                {vcsStatus.aheadCount ? `  ↑${vcsStatus.aheadCount}` : ""}
                {vcsStatus.behindCount ? `  ↓${vcsStatus.behindCount}` : ""}
              </text>
            ) : null}
            <text fg={theme.textSubtle}>Branches (Enter to checkout):</text>
            {branches.length === 0 ? (
              <text fg={theme.textSubtle}>No branches loaded.</text>
            ) : (
              branches.slice(0, 40).map((br, idx) => {
                const selected = focused && idx === cursor;
                return (
                  <box key={br.name} backgroundColor={selected ? theme.bgSelected : theme.bgPanel}>
                    <text fg={br.current ? theme.success : theme.textMuted}>
                      {`${br.current ? "● " : "  "}${br.name}`}
                    </text>
                  </box>
                );
              })
            )}
          </box>
        </scrollbox>
      ) : null}

      {activeTab === "files" ? (
        previewFile ? (
          <box flexGrow={1} flexDirection="column">
            <box
              height={1}
              paddingLeft={1}
              paddingRight={1}
              backgroundColor={theme.bgElevated}
              flexDirection="row"
              justifyContent="space-between"
            >
              <text fg={theme.accent}>{previewFile.path}</text>
              <text fg={theme.textSubtle}>Esc:back</text>
            </box>
            <scrollbox flexGrow={1} padding={1}>
              <text fg={theme.text}>{previewFile.content.slice(0, 12000)}</text>
            </scrollbox>
          </box>
        ) : (
          <scrollbox flexGrow={1} width="100%" padding={1}>
            <box flexDirection="column" gap={0}>
              <box flexDirection="row" justifyContent="space-between" paddingBottom={1}>
                <text fg={theme.info}>
                  <strong>Workspace Files</strong>
                </text>
                <text fg={theme.textSubtle}>r:refresh Enter:open</text>
              </box>
              {filesLoading ? (
                <text fg={theme.textMuted}>Loading files...</text>
              ) : projectFiles.length === 0 ? (
                <text fg={theme.textSubtle}>No files loaded. Press r to load.</text>
              ) : (
                projectFiles.slice(0, 100).map((entry, idx) => {
                  const selected = focused && idx === cursor;
                  return (
                    <box
                      key={entry.path}
                      backgroundColor={selected ? theme.bgSelected : theme.bgPanel}
                    >
                      <text fg={entry.kind === "directory" ? theme.info : theme.textMuted}>
                        {`${entry.kind === "directory" ? "▸ " : "  "}${entry.path}`}
                      </text>
                    </box>
                  );
                })
              )}
            </box>
          </scrollbox>
        )
      ) : null}

      {activeTab === "term" ? (
        <box flexGrow={1} flexDirection="column">
          <scrollbox flexGrow={1} stickyScroll stickyStart="bottom" padding={1}>
            <box flexDirection="column">
              {!terminal ? (
                <text fg={theme.textSubtle}>
                  Press Enter or i to attach an interactive server terminal for this thread.
                </text>
              ) : (
                terminal.lines.map((line, idx) => (
                  <text key={idx} fg={theme.text}>
                    {line}
                  </text>
                ))
              )}
            </box>
          </scrollbox>
          <box
            height={3}
            border
            borderStyle="single"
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
                focused={termInputFocused}
                placeholder="Run shell command..."
                textColor={theme.text}
                backgroundColor={theme.bg}
                onInput={(v: string) => setTermInput(v)}
                onSubmit={(v: string) => {
                  if (!terminal) onOpenTerminal();
                  if (v.trim()) {
                    onSendTerminalCommand(v);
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
