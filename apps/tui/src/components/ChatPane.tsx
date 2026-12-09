import { useKeyboard } from "@opentui/react";
import type {
  OrchestrationProjectShell,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
  ProviderApprovalDecision,
} from "@t3tools/contracts";
import { useState } from "react";

import type { TuiTheme } from "../theme/themes.ts";

interface ChatPaneProps {
  theme: TuiTheme;
  chatFocused: boolean;
  composerFocused: boolean;
  thread: OrchestrationV2ThreadShell | null;
  project: OrchestrationProjectShell | null;
  projection: OrchestrationV2ThreadProjection | null;
  loading: boolean;
  vcsStatus: any | null;
  onSendMessage: (text: string) => Promise<boolean>;
  onSlashCommand: (command: string) => void;
  onStopRun: () => void;
  onRespondApproval: (requestId: string, decision: ProviderApprovalDecision) => void;
  onFocusComposer: () => void;
  onBlurComposer: () => void;
  onOpenModelPicker: () => void;
  onNewThread: () => void;
}

function summarizeTurnItem(item: any): { icon: string; label: string; detail?: string } {
  const kind = item?.type ?? "event";
  switch (kind) {
    case "command_execution":
    case "command":
      return {
        icon: "$",
        label: item.command ?? item.title ?? "Run command",
        detail: item.status ? `[${item.status}]` : undefined,
      };
    case "file_change":
    case "file_edit":
      return {
        icon: "✎",
        label: item.path ?? item.filePath ?? item.title ?? "Edit file",
        detail: item.status ? `[${item.status}]` : undefined,
      };
    case "mcp_tool_call":
    case "tool_call":
      return {
        icon: "⚙",
        label: item.toolName ?? item.name ?? item.title ?? "Tool call",
        detail: item.status ? `[${item.status}]` : undefined,
      };
    case "reasoning":
      return {
        icon: "◇",
        label: "Reasoning",
        detail:
          typeof item.text === "string" ? item.text.slice(0, 80).replace(/\n/g, " ") : undefined,
      };
    case "web_search":
      return {
        icon: "⌕",
        label: item.query ?? "Web search",
      };
    default:
      return {
        icon: "•",
        label: item.title ?? item.summary ?? kind,
      };
  }
}

export function ChatPane({
  theme,
  chatFocused,
  composerFocused,
  thread,
  project,
  projection,
  loading,
  vcsStatus,
  onSendMessage,
  onSlashCommand,
  onStopRun,
  onRespondApproval,
  onFocusComposer,
  onBlurComposer,
  onOpenModelPicker,
  onNewThread,
}: ChatPaneProps) {
  const [draft, setDraft] = useState("");
  const [showWorkLog, setShowWorkLog] = useState(true);

  const pendingRequests = (projection?.runtimeRequests ?? []).filter((r) => r.status === "pending");
  const firstPendingApproval = pendingRequests.find(
    (r) =>
      r.kind === "command" ||
      r.kind === "file-read" ||
      r.kind === "file-change" ||
      r.kind === "permission" ||
      r.kind === "mcp-elicitation",
  );

  const activeRun = projection?.runs.find(
    (r) =>
      r.status === "running" ||
      r.status === "starting" ||
      r.status === "preparing" ||
      r.status === "waiting",
  );
  const isRunning =
    Boolean(activeRun) || thread?.status === "running" || thread?.status === "starting";

  useKeyboard((key) => {
    if (composerFocused) {
      if (key.name === "escape") {
        onBlurComposer();
      }
      return;
    }

    if (!chatFocused) return;

    if (key.name === "i" || key.name === "return") {
      onFocusComposer();
      return;
    }
    if (key.name === "w") {
      setShowWorkLog((prev) => !prev);
      return;
    }
    if (firstPendingApproval) {
      if (key.name === "a") {
        onRespondApproval(firstPendingApproval.id, "accept");
        return;
      }
      if (key.name === "s") {
        onRespondApproval(firstPendingApproval.id, "acceptForSession");
        return;
      }
      if (key.name === "d") {
        onRespondApproval(firstPendingApproval.id, "decline");
        return;
      }
    }
  });

  const handleSubmit = async (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    setDraft("");

    if (trimmed.startsWith("/")) {
      onSlashCommand(trimmed);
      return;
    }
    await onSendMessage(trimmed);
  };

  const messages = projection?.messages ?? [];
  const visibleItems = projection?.visibleTurnItems ?? [];
  const branchName = thread?.branch ?? vcsStatus?.branch ?? vcsStatus?.refName ?? null;
  const modelLabel = thread?.modelSelection
    ? thread.modelSelection.model
    : "no model";
  const modeLabel = thread?.interactionMode === "plan" ? "PLAN" : "BUILD";
  const permLabel = thread?.runtimeMode === "approval-required" ? "ASK" : "FULL";

  return (
    <box
      flexGrow={1}
      height="100%"
      flexDirection="column"
      border
      borderStyle="single"
      borderColor={chatFocused || composerFocused ? theme.borderFocused : theme.border}
      backgroundColor={theme.bg}
    >
      {/* Top thread header */}
      <box
        height={2}
        width="100%"
        flexDirection="column"
        overflow="hidden"
        paddingLeft={1}
        paddingRight={1}
        backgroundColor={theme.bgElevated}
      >
        <box
          height={1}
          flexDirection="row"
          justifyContent="space-between"
          gap={1}
          width="100%"
          overflow="hidden"
        >
          <box height={1} flexDirection="row" gap={1} flexShrink={1} overflow="hidden">
            <text fg={isRunning ? theme.accent : theme.success}>{isRunning ? "●" : "○"}</text>
            <text fg={theme.text} wrapMode="none">
              <strong>{thread?.title ?? "Welcome to T3 Code Terminal"}</strong>
            </text>
            {project ? (
              <text fg={theme.textSubtle} wrapMode="none">{`(${project.title})`}</text>
            ) : null}
          </box>
          <box height={1} flexDirection="row" gap={1} flexShrink={0}>
            {branchName ? (
              <text fg={vcsStatus?.hasWorkingTreeChanges ? theme.warning : theme.info} wrapMode="none">
                {`⎇ ${branchName}${vcsStatus?.hasWorkingTreeChanges ? "*" : ""}`}
              </text>
            ) : null}
          </box>
        </box>

        <box
          height={1}
          flexDirection="row"
          justifyContent="space-between"
          gap={1}
          width="100%"
          overflow="hidden"
        >
          <box height={1} flexDirection="row" gap={1} flexShrink={1} overflow="hidden">
            <text fg={theme.accent} wrapMode="none">
              {modelLabel}
            </text>
            <text
              fg={thread?.interactionMode === "plan" ? theme.warning : theme.success}
              wrapMode="none"
            >
              {`[${modeLabel}]`}
            </text>
            <text fg={theme.textMuted} wrapMode="none">{`[${permLabel}]`}</text>
            <text fg={theme.textSubtle} wrapMode="none">
              {showWorkLog ? "log:on" : "log:off"}
            </text>
          </box>
          <box height={1} flexShrink={0}>
            <text fg={isRunning ? theme.warning : theme.textSubtle} wrapMode="none">
              {isRunning ? "Running (^X)" : "Ready"}
            </text>
          </box>
        </box>
      </box>

      {/* Main conversation timeline */}
      <scrollbox
        flexGrow={1}
        width="100%"
        focused={chatFocused}
        stickyScroll
        stickyStart="bottom"
        backgroundColor={theme.bg}
      >
        <box flexDirection="column" width="100%" padding={1} gap={1}>
          {!thread ? (
            <box flexDirection="column" gap={1} padding={2}>
              <text fg={theme.accent}>
                <strong>T3 Code · OpenTUI Terminal</strong>
              </text>
              <text fg={theme.textMuted}>
                Select a thread from the sidebar or press Ctrl+N to start a new coding session.
              </text>
              <text fg={theme.textSubtle}>
                Type a message below or use slash commands: /new, /model, /plan, /diff, /files,
                /term, /branch, /theme
              </text>
            </box>
          ) : loading && messages.length === 0 ? (
            <text fg={theme.textMuted}>Loading thread history...</text>
          ) : messages.length === 0 ? (
            <box flexDirection="column" gap={1} padding={1}>
              <text fg={theme.textMuted}>
                Thread is empty. Ask your coding agent anything below.
              </text>
              <text fg={theme.textSubtle}>
                Shortcuts: Ctrl+O switch model · Ctrl+E toggle Diff/Git/Files/Terminal · Ctrl+P
                command palette
              </text>
            </box>
          ) : (
            <>
              {messages.map((msg) => {
                const isUser = msg.role === "user";
                const isSystem = msg.role === "system";
                const label = isUser ? "YOU" : isSystem ? "SYSTEM" : "ASSISTANT";
                const labelColor = isUser ? theme.accent : isSystem ? theme.warning : theme.success;

                return (
                  <box
                    key={msg.id}
                    flexDirection="column"
                    width="100%"
                    border={["left"]}
                    borderColor={labelColor}
                    backgroundColor={isUser ? theme.bgPanel : theme.bg}
                    paddingLeft={1}
                    paddingRight={1}
                  >
                    <box flexDirection="row" justifyContent="space-between">
                      <text fg={labelColor}>
                        <strong>{label}</strong>
                      </text>
                      {msg.streaming ? <text fg={theme.warning}>streaming...</text> : null}
                    </box>
                    <text fg={theme.text}>{msg.text || (msg.streaming ? "▌" : "")}</text>
                  </box>
                );
              })}

              {showWorkLog && visibleItems.length > 0 ? (
                <box
                  flexDirection="column"
                  border
                  borderStyle="single"
                  borderColor={theme.border}
                  backgroundColor={theme.bgPanel}
                  paddingLeft={1}
                  paddingRight={1}
                >
                  <text fg={theme.textSubtle}>{`Activity (${visibleItems.length} items)`}</text>
                  {visibleItems.slice(-12).map((entry: any, idx: number) => {
                    const summary = summarizeTurnItem(entry?.item ?? entry);
                    return (
                      <box key={`${entry?.id ?? idx}`} flexDirection="row" gap={1}>
                        <text fg={theme.info}>{summary.icon}</text>
                        <text fg={theme.textMuted}>{summary.label}</text>
                        {summary.detail ? (
                          <text fg={theme.textSubtle}>{summary.detail}</text>
                        ) : null}
                      </box>
                    );
                  })}
                </box>
              ) : null}
            </>
          )}
        </box>
      </scrollbox>

      {/* Pending approval banner */}
      {firstPendingApproval ? (
        <box
          flexDirection="column"
          border
          borderStyle="rounded"
          borderColor={theme.warning}
          backgroundColor={theme.bgElevated}
          paddingLeft={1}
          paddingRight={1}
        >
          <text fg={theme.warning}>
            <strong>{`◆ Approval required (${firstPendingApproval.kind})`}</strong>
          </text>
          <text fg={theme.text}>
            {(firstPendingApproval as any).title ??
              (firstPendingApproval as any).detail ??
              "Agent requested permission to proceed"}
          </text>
          <text fg={theme.accent}>
            [a] Approve once · [s] Approve for session · [d] Decline (press Esc from input first)
          </text>
        </box>
      ) : null}

      {/* Composer */}
      <box
        height={3}
        width="100%"
        border
        borderStyle="rounded"
        borderColor={composerFocused ? theme.borderFocused : theme.border}
        backgroundColor={theme.bgPanel}
        flexDirection="row"
        alignItems="center"
        paddingLeft={1}
        paddingRight={1}
        gap={1}
      >
        <text fg={composerFocused ? theme.accent : theme.textSubtle}>❯</text>
        <box flexGrow={1}>
          <input
            value={draft}
            focused={composerFocused}
            placeholder={
              isRunning
                ? "Queue a follow-up message, or press Ctrl+X to stop..."
                : "Message T3 Code (or /model, /plan, /diff, /term, /help)..."
            }
            textColor={theme.text}
            backgroundColor={theme.bgPanel}
            onInput={(v: string) => setDraft(v)}
            onSubmit={(v: string) => {
              void handleSubmit(v);
            }}
          />
        </box>
      </box>
    </box>
  );
}
