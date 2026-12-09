import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
  OrchestrationV2UserInputQuestion,
  ProviderApprovalDecision,
  RuntimeRequestId,
} from "@t3tools/contracts";

export type WorkStatus = "running" | "done" | "failed" | "waiting" | "declined";

export interface WorkEntry {
  id: string;
  icon: string;
  label: string;
  detail: string | null;
  status: WorkStatus;
}

export type TimelineRow =
  | { kind: "user"; id: string; text: string; attachmentCount: number }
  | { kind: "assistant"; id: string; text: string; streaming: boolean }
  | { kind: "work"; id: string; entries: WorkEntry[]; hiddenCount: number }
  | { kind: "notice"; id: string; level: "info" | "warning" | "error"; text: string }
  | { kind: "plan"; id: string; text: string; streaming: boolean }
  | {
      kind: "todo";
      id: string;
      steps: ReadonlyArray<{
        id: string;
        text: string;
        status: "pending" | "running" | "completed";
      }>;
    };

export interface PendingApproval {
  requestId: RuntimeRequestId;
  kind: string;
  title: string;
  detail: string | null;
  decisions: ReadonlyArray<{ decision: ProviderApprovalDecision; label: string }>;
}

export interface PendingUserInput {
  requestId: RuntimeRequestId;
  questions: ReadonlyArray<OrchestrationV2UserInputQuestion>;
}

const ACTIVE_RUN_STATUSES = new Set(["preparing", "starting", "running", "waiting"]);

export function findActiveRun(projection: OrchestrationV2ThreadProjection | null) {
  return projection?.runs.find((run) => ACTIVE_RUN_STATUSES.has(run.status)) ?? null;
}

function firstLine(text: string, max = 160): string {
  const line = text.trim().split(/\r?\n/, 1)[0] ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function workStatus(status: OrchestrationV2TurnItem["status"]): WorkStatus {
  switch (status) {
    case "running":
    case "pending":
      return "running";
    case "waiting":
      return "waiting";
    case "failed":
    case "cancelled":
    case "interrupted":
      return "failed";
    default:
      return "done";
  }
}

function toolInputSummary(input: unknown): string | null {
  if (typeof input === "string") return firstLine(input, 100);
  if (input && typeof input === "object") {
    const record = input as Record<string, unknown>;
    for (const key of ["command", "file_path", "path", "pattern", "query", "url", "description"]) {
      const value = record[key];
      if (typeof value === "string" && value.trim()) return firstLine(value, 100);
    }
  }
  return null;
}

/** Work rows describe what the agent did; `null` means the item is not work. */
export function describeWorkItem(item: OrchestrationV2TurnItem): WorkEntry | null {
  const base = { id: item.id, status: workStatus(item.status) };
  switch (item.type) {
    case "command_execution": {
      const failed =
        item.outputIndicatesFailure === true ||
        (item.exitCode !== undefined && item.exitCode !== 0);
      return {
        ...base,
        icon: "$",
        label: firstLine(item.input || item.title || "command", 120),
        detail: item.exitCode !== undefined && item.exitCode !== 0 ? `exit ${item.exitCode}` : null,
        status: failed && base.status === "done" ? "failed" : base.status,
      };
    }
    case "file_change": {
      const counts = [
        item.additions ? `+${item.additions}` : null,
        item.deletions ? `-${item.deletions}` : null,
      ]
        .filter(Boolean)
        .join(" ");
      return { ...base, icon: "✎", label: item.fileName, detail: counts || null };
    }
    case "file_search":
      return {
        ...base,
        icon: "⌕",
        label: item.pattern ? `Search ${item.pattern}` : (item.title ?? "Search files"),
        detail: item.results ? `${item.results.length} results` : null,
      };
    case "web_search":
      return {
        ...base,
        icon: "◎",
        label: item.patterns?.length
          ? `Web: ${item.patterns.join(", ")}`
          : (item.title ?? "Web search"),
        detail: item.results ? `${item.results.length} results` : null,
      };
    case "dynamic_tool":
      return {
        ...base,
        icon: "⚙",
        label: item.title ?? item.toolName ?? "Tool",
        detail: toolInputSummary(item.input),
      };
    case "reasoning":
      return {
        ...base,
        icon: "◇",
        label: "Thinking",
        detail: item.text ? firstLine(item.text, 100) : null,
      };
    case "subagent":
      return {
        ...base,
        icon: "↳",
        label: item.title ?? firstLine(item.prompt, 80),
        detail: item.progress ? firstLine(item.progress, 80) : null,
      };
    case "compaction":
      return { ...base, icon: "≡", label: "Compacted context", detail: null };
    case "approval_request":
      return {
        ...base,
        icon: "◆",
        label: item.title ?? `Approval: ${item.requestKind}`,
        detail: item.prompt ? firstLine(item.prompt, 80) : null,
      };
    default:
      return null;
  }
}

function messageText(
  projection: OrchestrationV2ThreadProjection,
  item: { text: string; textOmitted?: true; messageId: string },
): string {
  if (item.textOmitted !== true && item.text) return item.text;
  return projection.messages.find((message) => message.id === item.messageId)?.text ?? item.text;
}

/** Builds the chat timeline in turn order, folding consecutive work into one row. */
export function buildTimeline(projection: OrchestrationV2ThreadProjection | null): TimelineRow[] {
  if (!projection) return [];
  const projected: ReadonlyArray<OrchestrationV2ProjectedTurnItem> = projection.visibleTurnItems;

  if (projected.length === 0) {
    return projection.messages.map((message) =>
      message.role === "user"
        ? {
            kind: "user",
            id: message.id,
            text: message.text,
            attachmentCount: message.attachments.length,
          }
        : message.role === "assistant"
          ? { kind: "assistant", id: message.id, text: message.text, streaming: message.streaming }
          : { kind: "notice", id: message.id, level: "info", text: message.text },
    );
  }

  const rows: TimelineRow[] = [];
  let work: Extract<TimelineRow, { kind: "work" }> | null = null;
  const sorted = [...projected].sort((a, b) => a.position - b.position);
  const declined = new Set(
    projection.runtimeRequests
      .filter((request) => request.decision === "decline" || request.decision === "cancel")
      .map((request) => request.id),
  );

  for (const { item } of sorted) {
    if (item.parentItemId !== null) continue;

    const described = describeWorkItem(item);
    const entry =
      described && item.type === "approval_request" && declined.has(item.requestId)
        ? { ...described, status: "declined" as const }
        : described;
    if (entry) {
      if (!work) {
        work = { kind: "work", id: `work:${item.id}`, entries: [], hiddenCount: 0 };
        rows.push(work);
      }
      work.entries.push(entry);
      work.hiddenCount += item.deferredWork?.itemCount ?? 0;
      continue;
    }
    if (item.deferredWork && work) {
      work.hiddenCount += item.deferredWork.itemCount;
    }

    switch (item.type) {
      case "user_message":
        work = null;
        rows.push({
          kind: "user",
          id: item.id,
          text: messageText(projection, item),
          attachmentCount: item.attachments.length,
        });
        break;
      case "assistant_message": {
        const text = messageText(projection, item);
        if (!text && !item.streaming) break;
        work = null;
        rows.push({ kind: "assistant", id: item.id, text, streaming: item.streaming });
        break;
      }
      case "proposed_plan":
        work = null;
        rows.push({ kind: "plan", id: item.id, text: item.markdown, streaming: item.streaming });
        break;
      case "todo_list":
        work = null;
        rows.push({ kind: "todo", id: item.id, steps: item.steps });
        break;
      case "error":
        work = null;
        rows.push({ kind: "notice", id: item.id, level: "error", text: item.failure.message });
        break;
      case "system_notice":
        work = null;
        rows.push({
          kind: "notice",
          id: item.id,
          level: item.level === "warning" ? "warning" : item.level === "error" ? "error" : "info",
          text: item.message,
        });
        break;
      case "run_interrupt_result":
      case "run_interrupt_request":
        work = null;
        rows.push({ kind: "notice", id: item.id, level: "warning", text: item.message });
        break;
      case "notification":
        work = null;
        rows.push({ kind: "notice", id: item.id, level: "info", text: item.summary });
        break;
      default:
        break;
    }
  }
  return rows;
}

const DECISION_LABELS: Record<ProviderApprovalDecision, string> = {
  accept: "Approve",
  acceptForSession: "Approve for session",
  acceptAlways: "Always approve",
  decline: "Decline",
  cancel: "Cancel",
};

function isAnswerable(request: OrchestrationV2RuntimeRequest): boolean {
  return request.status === "pending" && request.responseCapability.type !== "not_resumable";
}

export function findPendingApproval(
  projection: OrchestrationV2ThreadProjection | null,
): PendingApproval | null {
  if (!projection) return null;
  const request = projection.runtimeRequests.find(
    (r) =>
      isAnswerable(r) &&
      (r.kind === "command" ||
        r.kind === "file-read" ||
        r.kind === "file-change" ||
        r.kind === "permission" ||
        r.kind === "mcp-elicitation"),
  );
  if (!request) return null;

  let card: Extract<OrchestrationV2TurnItem, { type: "approval_request" }> | null = null;
  for (const { item } of projection.visibleTurnItems) {
    if (item.type === "approval_request" && item.requestId === request.id) card = item;
  }

  const offered = card?.options ?? [];
  const decisions =
    offered.length > 0
      ? offered.map((option) => ({ decision: option.decision, label: option.label }))
      : (["accept", "acceptForSession", "decline"] satisfies ProviderApprovalDecision[]).map(
          (decision) => ({ decision, label: DECISION_LABELS[decision] }),
        );

  return {
    requestId: request.id,
    kind: request.kind,
    title: card?.title ?? `The agent wants to run a ${request.kind} action`,
    detail: card?.prompt ?? card?.reason ?? null,
    decisions,
  };
}

export function findPendingUserInput(
  projection: OrchestrationV2ThreadProjection | null,
): PendingUserInput | null {
  if (!projection) return null;
  const request = projection.runtimeRequests.find(
    (r) => isAnswerable(r) && r.kind === "user_input",
  );
  if (!request) return null;
  for (const { item } of projection.visibleTurnItems) {
    if (item.type === "user_input_request" && item.requestId === request.id) {
      return { requestId: request.id, questions: item.questions };
    }
  }
  return null;
}
