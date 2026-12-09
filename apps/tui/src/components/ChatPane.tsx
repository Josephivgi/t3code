import type { SyntaxStyle } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import type {
  OrchestrationProjectShell,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
  ProviderApprovalDecision,
  RuntimeRequestId,
  VcsRefreshStatusResult,
} from "@t3tools/contracts";
import { useMemo, useState } from "react";

import {
  buildTimeline,
  findActiveRun,
  findPendingApproval,
  findPendingUserInput,
  type TimelineRow,
  type WorkEntry,
} from "../client/timeline.ts";
import type { TuiTheme } from "../theme/themes.ts";

interface ChatPaneProps {
  theme: TuiTheme;
  syntaxStyle: SyntaxStyle;
  compact: boolean;
  chatFocused: boolean;
  composerFocused: boolean;
  thread: OrchestrationV2ThreadShell | null;
  project: OrchestrationProjectShell | null;
  projection: OrchestrationV2ThreadProjection | null;
  loading: boolean;
  vcsStatus: VcsRefreshStatusResult | null;
  onSendMessage: (text: string) => Promise<boolean>;
  onSlashCommand: (command: string) => void;
  onRespondApproval: (requestId: RuntimeRequestId, decision: ProviderApprovalDecision) => void;
  onRespondUserInput: (requestId: RuntimeRequestId, answers: Record<string, unknown>) => void;
  onFocusComposer: () => void;
  onBlurComposer: () => void;
}

const COMPACT_WORK_ENTRIES = 4;

function workGlyph(status: WorkEntry["status"], theme: TuiTheme): { glyph: string; color: string } {
  switch (status) {
    case "running":
      return { glyph: "●", color: theme.accent };
    case "waiting":
      return { glyph: "◆", color: theme.warning };
    case "failed":
      return { glyph: "✕", color: theme.error };
    case "declined":
      return { glyph: "⊘", color: theme.textMuted };
    default:
      return { glyph: "✓", color: theme.success };
  }
}

function WorkGroup({
  theme,
  row,
  expanded,
}: {
  theme: TuiTheme;
  row: Extract<TimelineRow, { kind: "work" }>;
  expanded: boolean;
}) {
  const hasActive = row.entries.some((e) => e.status === "running" || e.status === "waiting");
  const visible = expanded || hasActive ? row.entries : row.entries.slice(-COMPACT_WORK_ENTRIES);
  const folded = row.entries.length - visible.length + row.hiddenCount;
  const failures = row.entries.filter((e) => e.status === "failed").length;

  return (
    <box flexDirection="column" width="100%" paddingLeft={1}>
      <box flexDirection="row" gap={1} flexShrink={0} height={1}>
        <text fg={theme.textSubtle} wrapMode="none">
          {`┌ ${row.entries.length} step${row.entries.length === 1 ? "" : "s"}`}
        </text>
        {failures > 0 ? <text fg={theme.error} wrapMode="none">{`${failures} failed`}</text> : null}
        {folded > 0 ? (
          <text fg={theme.textSubtle} wrapMode="none">{`· ${folded} earlier hidden (w)`}</text>
        ) : null}
      </box>
      {visible.map((entry) => {
        const { glyph, color } = workGlyph(entry.status, theme);
        return (
          <box key={entry.id} flexShrink={0} height={1} width="100%" overflow="hidden">
            <text wrapMode="none">
              <span fg={theme.textSubtle}>{"│ "}</span>
              <span fg={color}>{glyph}</span>
              <span fg={theme.info}>{` ${entry.icon} `}</span>
              <span fg={entry.status === "failed" ? theme.error : theme.textMuted}>
                {entry.label}
              </span>
              {entry.detail ? <span fg={theme.textSubtle}>{`  ${entry.detail}`}</span> : null}
            </text>
          </box>
        );
      })}
    </box>
  );
}

function TimelineRowView({
  theme,
  syntaxStyle,
  row,
  workExpanded,
  agentLabel,
}: {
  theme: TuiTheme;
  syntaxStyle: SyntaxStyle;
  row: TimelineRow;
  workExpanded: boolean;
  agentLabel: string;
}) {
  switch (row.kind) {
    case "user":
      return (
        <box
          flexDirection="column"
          width="100%"
          border={["left"]}
          borderStyle="heavy"
          borderColor={theme.accent}
          backgroundColor={theme.bgPanel}
          paddingLeft={1}
          paddingRight={1}
        >
          <text fg={theme.accent}>
            <strong>You</strong>
            {row.attachmentCount > 0 ? (
              <span fg={theme.textSubtle}>{` · ${row.attachmentCount} attachment(s)`}</span>
            ) : null}
          </text>
          <text fg={theme.text}>{row.text}</text>
        </box>
      );
    case "assistant":
      return (
        <box flexDirection="column" width="100%" paddingLeft={1} paddingRight={1}>
          <text fg={theme.success}>
            <strong>{agentLabel}</strong>
            {row.streaming ? <span fg={theme.textSubtle}> · writing…</span> : null}
          </text>
          {row.text ? (
            <markdown
              content={row.text}
              syntaxStyle={syntaxStyle}
              streaming={row.streaming}
              conceal
              fg={theme.text}
              width="100%"
            />
          ) : (
            <text fg={theme.textSubtle}>▍</text>
          )}
        </box>
      );
    case "work":
      return <WorkGroup theme={theme} row={row} expanded={workExpanded} />;
    case "notice": {
      const color =
        row.level === "error" ? theme.error : row.level === "warning" ? theme.warning : theme.info;
      const glyph = row.level === "error" ? "✕" : row.level === "warning" ? "!" : "i";
      return (
        <box flexDirection="row" gap={1} width="100%" paddingLeft={1} paddingRight={1}>
          <text fg={color}>{glyph}</text>
          <text fg={color} flexShrink={1}>
            {row.text}
          </text>
        </box>
      );
    }
    case "plan":
      return (
        <box
          flexDirection="column"
          width="100%"
          border
          borderStyle="rounded"
          borderColor={theme.warning}
          title=" Proposed plan "
          paddingLeft={1}
          paddingRight={1}
        >
          <markdown
            content={row.text}
            syntaxStyle={syntaxStyle}
            streaming={row.streaming}
            conceal
            fg={theme.text}
            width="100%"
          />
        </box>
      );
    case "todo":
      return (
        <box flexDirection="column" width="100%" paddingLeft={1}>
          <text fg={theme.textSubtle}>Plan</text>
          {row.steps.map((step) => (
            <box key={step.id} flexDirection="row" gap={1}>
              <text
                fg={
                  step.status === "completed"
                    ? theme.success
                    : step.status === "running"
                      ? theme.accent
                      : theme.textSubtle
                }
              >
                {step.status === "completed" ? "[x]" : step.status === "running" ? "[~]" : "[ ]"}
              </text>
              <text
                fg={step.status === "completed" ? theme.textSubtle : theme.textMuted}
                flexShrink={1}
              >
                {step.text}
              </text>
            </box>
          ))}
        </box>
      );
  }
}

export function ChatPane({
  theme,
  syntaxStyle,
  compact,
  chatFocused,
  composerFocused,
  thread,
  project,
  projection,
  loading,
  vcsStatus,
  onSendMessage,
  onSlashCommand,
  onRespondApproval,
  onRespondUserInput,
  onFocusComposer,
  onBlurComposer,
}: ChatPaneProps) {
  const [draft, setDraft] = useState("");
  const [workExpanded, setWorkExpanded] = useState(false);
  const [inputAnswers, setInputAnswers] = useState<{
    requestId: string;
    answers: Record<string, string>;
  } | null>(null);

  const timeline = useMemo(() => buildTimeline(projection), [projection]);
  const approval = useMemo(() => findPendingApproval(projection), [projection]);
  const userInput = useMemo(() => findPendingUserInput(projection), [projection]);
  const activeRun = findActiveRun(projection);
  const isRunning =
    Boolean(activeRun) || thread?.status === "running" || thread?.status === "starting";

  const collected =
    userInput && inputAnswers?.requestId === userInput.requestId ? inputAnswers.answers : {};
  const currentQuestion = userInput?.questions.find((q) => collected[q.id] === undefined) ?? null;

  const answerQuestion = (optionIndex: number) => {
    if (!userInput || !currentQuestion) return;
    const option = currentQuestion.options[optionIndex];
    if (!option) return;
    const next = { ...collected, [currentQuestion.id]: option.label };
    if (userInput.questions.every((q) => next[q.id] !== undefined)) {
      setInputAnswers(null);
      onRespondUserInput(userInput.requestId, next);
    } else {
      setInputAnswers({ requestId: userInput.requestId, answers: next });
    }
  };

  useKeyboard((key) => {
    if (composerFocused) {
      if (key.name === "escape") onBlurComposer();
      return;
    }
    if (!chatFocused) return;

    if (key.name === "i" || key.name === "return") {
      onFocusComposer();
      return;
    }
    if (key.name === "w") {
      setWorkExpanded((prev) => !prev);
      return;
    }
    const digit = /^[1-9]$/.test(key.name) ? Number(key.name) - 1 : -1;
    if (approval) {
      const picked =
        digit >= 0
          ? approval.decisions[digit]
          : key.name === "y"
            ? approval.decisions.find((d) => d.decision === "accept")
            : key.name === "n"
              ? approval.decisions.find((d) => d.decision === "decline")
              : undefined;
      if (picked) onRespondApproval(approval.requestId, picked.decision);
      return;
    }
    if (currentQuestion && digit >= 0) {
      answerQuestion(digit);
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

  const branchName = thread?.branch ?? vcsStatus?.refName ?? null;
  const dirty = vcsStatus?.hasWorkingTreeChanges ?? false;
  const modelLabel = thread?.modelSelection.model ?? "";
  const isPlan = thread?.interactionMode === "plan";
  const isSupervised = thread?.runtimeMode === "approval-required";
  const agentLabel = thread?.modelSelection.model ?? "Agent";
  const blocked = Boolean(approval || currentQuestion);

  return (
    <box
      flexGrow={1}
      flexShrink={1}
      minWidth={30}
      height="100%"
      flexDirection="column"
      border
      borderStyle="rounded"
      borderColor={chatFocused || composerFocused ? theme.borderFocused : theme.border}
      backgroundColor={theme.bg}
    >
      <box
        height={2}
        flexShrink={0}
        width="100%"
        flexDirection="column"
        overflow="hidden"
        paddingLeft={1}
        paddingRight={1}
        backgroundColor={theme.bgElevated}
      >
        <box
          flexShrink={0}
          height={1}
          flexDirection="row"
          justifyContent="space-between"
          gap={1}
          width="100%"
        >
          <box height={1} flexDirection="row" gap={1} flexShrink={1} overflow="hidden">
            <text fg={isRunning ? theme.accent : theme.textSubtle} wrapMode="none">
              {isRunning ? "●" : "○"}
            </text>
            <text fg={theme.text} wrapMode="none">
              <strong>{thread?.title ?? "T3 Code"}</strong>
            </text>
            {project && !compact ? (
              <text fg={theme.textSubtle} wrapMode="none">{`· ${project.title}`}</text>
            ) : null}
          </box>
          {branchName ? (
            <box height={1} flexShrink={0}>
              <text fg={dirty ? theme.warning : theme.info} wrapMode="none">
                {`⎇ ${branchName}${dirty ? "*" : ""}`}
              </text>
            </box>
          ) : null}
        </box>
        <box
          flexShrink={0}
          height={1}
          flexDirection="row"
          justifyContent="space-between"
          gap={1}
          width="100%"
        >
          {thread ? (
            <box height={1} flexDirection="row" gap={1} flexShrink={1} overflow="hidden">
              <text fg={theme.accent} wrapMode="none">
                {modelLabel}
              </text>
              <text fg={isPlan ? theme.warning : theme.success} wrapMode="none">
                {isPlan ? "plan" : "build"}
              </text>
              <text fg={isSupervised ? theme.warning : theme.textMuted} wrapMode="none">
                {isSupervised ? "supervised" : "full access"}
              </text>
            </box>
          ) : (
            <text fg={theme.textSubtle} wrapMode="none">
              Ctrl+N new thread
            </text>
          )}
          <box height={1} flexShrink={0}>
            <text
              fg={blocked ? theme.warning : isRunning ? theme.accent : theme.textSubtle}
              wrapMode="none"
            >
              {blocked ? "Needs you" : isRunning ? "Working · ^X stop" : "Idle"}
            </text>
          </box>
        </box>
      </box>

      <scrollbox
        flexGrow={1}
        width="100%"
        focused={chatFocused}
        stickyScroll
        stickyStart="bottom"
        backgroundColor={theme.bg}
      >
        <box
          flexDirection="column"
          width="100%"
          paddingLeft={1}
          paddingRight={1}
          paddingTop={1}
          gap={1}
        >
          {!thread ? (
            <box flexDirection="column" gap={1} padding={1}>
              <text fg={theme.accent}>
                <strong>No thread selected</strong>
              </text>
              <text fg={theme.textMuted}>
                Pick a thread in the sidebar, or press Ctrl+N to start one.
              </text>
            </box>
          ) : loading && timeline.length === 0 ? (
            <text fg={theme.textMuted}>Loading thread…</text>
          ) : timeline.length === 0 ? (
            <box flexDirection="column" gap={1} padding={1}>
              <text fg={theme.text}>
                <strong>Start the conversation</strong>
              </text>
              <text fg={theme.textMuted}>Type a message below and press Enter.</text>
              <text fg={theme.textSubtle}>
                Ctrl+O model · /plan plan mode · Ctrl+E inspector · Ctrl+P commands
              </text>
            </box>
          ) : (
            timeline.map((row) => (
              <TimelineRowView
                key={row.id}
                theme={theme}
                syntaxStyle={syntaxStyle}
                row={row}
                workExpanded={workExpanded}
                agentLabel={agentLabel}
              />
            ))
          )}
        </box>
      </scrollbox>

      {approval ? (
        <box
          flexDirection="column"
          border
          borderStyle="rounded"
          borderColor={theme.warning}
          backgroundColor={theme.bgElevated}
          flexShrink={0}
          title=" Approval needed "
          paddingLeft={1}
          paddingRight={1}
        >
          <text fg={theme.text}>
            <strong>{approval.title}</strong>
          </text>
          {approval.detail ? <text fg={theme.textMuted}>{approval.detail}</text> : null}
          <text>
            {approval.decisions.map((d, idx) => (
              <span key={d.decision} fg={d.decision === "decline" ? theme.error : theme.accent}>
                {`${idx === 0 ? "" : "   "}[${idx + 1}] ${d.label}`}
              </span>
            ))}
          </text>
          <text fg={theme.textSubtle}>
            {chatFocused ? "Press a number (y/n also work)" : "Press Esc, then a number"}
          </text>
        </box>
      ) : currentQuestion && userInput ? (
        <box
          flexDirection="column"
          border
          borderStyle="rounded"
          borderColor={theme.info}
          backgroundColor={theme.bgElevated}
          flexShrink={0}
          title={` ${currentQuestion.header} `}
          paddingLeft={1}
          paddingRight={1}
        >
          <text fg={theme.text}>
            <strong>{currentQuestion.question}</strong>
          </text>
          {currentQuestion.options.slice(0, 9).map((option, idx) => (
            <box key={option.label} width="100%" flexShrink={0}>
              <text>
                <span fg={theme.accent}>{`[${idx + 1}] ${option.label}`}</span>
                {option.description && option.description !== option.label ? (
                  <span fg={theme.textMuted}>{`  ${option.description}`}</span>
                ) : null}
              </text>
            </box>
          ))}
          <text fg={theme.textSubtle}>
            {`${chatFocused ? "Press a number" : "Press Esc, then a number"}${
              userInput.questions.length > 1
                ? ` · question ${Object.keys(collected).length + 1} of ${userInput.questions.length}`
                : ""
            }`}
          </text>
        </box>
      ) : null}

      <box
        height={3}
        flexShrink={0}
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
              !thread
                ? "Message to start a new thread…"
                : isRunning
                  ? "Queue a follow-up…"
                  : compact
                    ? "Message…"
                    : "Message the agent, or type / for commands"
            }
            textColor={theme.text}
            focusedTextColor={theme.text}
            backgroundColor={theme.bgPanel}
            focusedBackgroundColor={theme.bgPanel}
            placeholderColor={theme.textSubtle}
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
