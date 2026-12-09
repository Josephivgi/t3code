import {
  applyOrchestrationV2ProjectionEvent,
  applyOrchestrationV2ThreadTextDelta,
} from "@t3tools/client-runtime/state/orchestration-v2-projection";
import type {
  CommandId,
  MessageId,
  ModelSelection,
  OrchestrationProjectShell,
  OrchestrationV2ShellStreamItem,
  OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadShell,
  OrchestrationV2ThreadStreamItem,
  ProjectEntry,
  ProjectId,
  ProviderApprovalDecision,
  ProviderInstanceId,
  ProviderInteractionMode,
  ReviewDiffPreviewResult,
  RuntimeMode,
  RuntimeRequestId,
  ServerConfig,
  ServerProvider,
  ThreadId,
  VcsListRefsResult,
  VcsRefreshStatusResult,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as NodePath from "node:path";

import {
  clearCredential,
  discoverLocalServers,
  exchangePairingToken,
  loadSavedCredentials,
  mintWebSocketTicket,
  normalizeOrigin,
  parsePairingInput,
  saveCredential,
  type CliOptions,
  type DiscoveredServer,
} from "./discovery.ts";
import { T3RpcClient } from "./rpcClient.ts";

export type ConnectionPhase =
  | "discovering"
  | "pairing-required"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error";

export interface ToastMessage {
  id: number;
  kind: "info" | "success" | "warning" | "error";
  text: string;
}

export interface TerminalBufferState {
  terminalId: string;
  threadId: string;
  running: boolean;
  lines: string[];
  error: string | null;
}

export interface TuiStoreState {
  phase: ConnectionPhase;
  origin: string | null;
  baseDir: string;
  discoveredServers: DiscoveredServer[];
  connectionError: string | null;
  serverConfig: ServerConfig | null;
  projects: OrchestrationProjectShell[];
  threads: OrchestrationV2ThreadShell[];
  /** Loaded only while the sidebar shows archived threads; the shell stream omits them. */
  archivedThreads: OrchestrationV2ThreadShell[] | null;
  selectedThreadId: ThreadId | null;
  threadProjection: OrchestrationV2ThreadProjection | null;
  threadLoading: boolean;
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
  toast: ToastMessage | null;
  reconnectAt: number | null;
}

function createId<T extends string>(prefix: string): T {
  const rand = crypto.randomUUID();
  return `${prefix}_${rand}` as T;
}

/** Turns RPC failures (often Effect causes) into one readable sentence. */
export function describeError(err: unknown): string {
  const value = Cause.isCause(err) ? Cause.squash(err) : err;
  const raw =
    value instanceof Error
      ? value.message
      : typeof value === "object" && value !== null && "message" in value
        ? String((value as { message: unknown }).message)
        : String(value);
  if (/SocketCloseError|Connection ended|ECONNREFUSED|socket hang up/i.test(raw)) {
    return "Lost connection to the server";
  }
  return raw.replace(/^~?[\w/@.-]*Error: /, "").trim() || "Unknown error";
}

function stripAnsiForDisplay(input: string): string {
  // Keep basic readable text in the embedded terminal log panel
  return input
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

function firstLineTitle(text: string): string {
  const line = (text.split(/\r?\n/, 1)[0] ?? text).trim();
  return line.length > 80 ? line.slice(0, 80).trimEnd() : line;
}

function getDefaultModelSelection(config: ServerConfig | null): ModelSelection {
  const providers: ReadonlyArray<ServerProvider> = config?.providers ?? [];
  const readyProvider =
    providers.find((p) => p.enabled && p.status === "ready" && p.models.length > 0) ??
    providers.find((p) => p.models.length > 0);
  if (readyProvider && readyProvider.models[0]) {
    return {
      instanceId: readyProvider.instanceId,
      model: readyProvider.models[0].slug,
    };
  }
  return {
    instanceId: "codex" as ProviderInstanceId,
    model: "gpt-5.4",
  };
}

export class T3TuiStore {
  private state: TuiStoreState;
  private listeners = new Set<() => void>();
  private rpc = new T3RpcClient();
  private unsubShell: (() => void) | null = null;
  private unsubConfig: (() => void) | null = null;
  private unsubThread: (() => void) | null = null;
  private unsubTerminal: (() => void) | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private toastSeq = 0;
  private currentAccessToken: string | undefined;
  private reconnectAttempt = 0;
  private destroyed = false;

  constructor(baseDir: string) {
    this.state = {
      phase: "discovering",
      origin: null,
      baseDir,
      discoveredServers: [],
      connectionError: null,
      serverConfig: null,
      projects: [],
      threads: [],
      archivedThreads: null,
      selectedThreadId: null,
      threadProjection: null,
      threadLoading: false,
      vcsStatus: null,
      vcsRefs: null,
      vcsLoading: false,
      diffPreview: null,
      diffLoading: false,
      projectFiles: [],
      filesLoading: false,
      filesDirectory: null,
      previewFile: null,
      terminal: null,
      toast: null,
      reconnectAt: null,
    };
  }

  getState = (): TuiStoreState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private setState(partial: Partial<TuiStoreState>): void {
    this.state = { ...this.state, ...partial };
    for (const listener of this.listeners) {
      listener();
    }
  }

  notify(text: string, kind: ToastMessage["kind"] = "info", durationMs = 3500): void {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    const id = ++this.toastSeq;
    this.setState({ toast: { id, kind, text } });
    this.toastTimer = setTimeout(() => {
      if (this.state.toast?.id === id) {
        this.setState({ toast: null });
      }
    }, durationMs);
  }

  async bootstrap(cli: CliOptions): Promise<void> {
    this.setState({ phase: "discovering", connectionError: null });

    let targetOrigin = cli.url ? normalizeOrigin(cli.url) : undefined;
    let suppliedToken = cli.token;

    if (cli.pairUrl) {
      const parsed = parsePairingInput(cli.pairUrl);
      if (parsed.origin && !targetOrigin) {
        targetOrigin = parsed.origin;
      }
      if (parsed.token) {
        suppliedToken = parsed.token;
      }
    }

    const discovered = await discoverLocalServers(this.state.baseDir);
    this.setState({ discoveredServers: discovered });

    if (!targetOrigin && discovered.length > 0) {
      targetOrigin = discovered[0]!.origin;
    }

    if (!targetOrigin) {
      this.setState({
        phase: "pairing-required",
        origin: "http://127.0.0.1:3773",
        connectionError:
          "No running T3 Code server found. Start 't3' or 'vp run dev:server', or enter a server URL.",
      });
      return;
    }

    await this.connectToServer(targetOrigin, suppliedToken);
  }

  async connectToServer(
    rawOrigin: string,
    rawTokenOrPair?: string,
    options: { reconnect?: boolean } = {},
  ): Promise<void> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    let origin = normalizeOrigin(rawOrigin);
    let token = rawTokenOrPair?.trim();

    if (token && (token.includes("://") || token.includes("token="))) {
      const parsed = parsePairingInput(token);
      if (parsed.origin) origin = parsed.origin;
      token = parsed.token;
    }

    this.setState(
      options.reconnect
        ? { phase: "reconnecting", origin }
        : { phase: "connecting", origin, connectionError: null },
    );

    const savedCreds = loadSavedCredentials(this.state.baseDir);
    let accessToken = token || savedCreds[origin]?.accessToken;

    try {
      // First try minting a WS ticket with the current token (or without one for local no-auth).
      let ticketResult = await mintWebSocketTicket(origin, accessToken);

      if (ticketResult.authRequired && token) {
        // Token may be a one-time pairing bootstrap token: try exchanging it via /oauth/token.
        try {
          const exchanged = await exchangePairingToken(origin, token);
          accessToken = exchanged.accessToken;
          saveCredential(this.state.baseDir, origin, accessToken);
          ticketResult = await mintWebSocketTicket(origin, accessToken);
        } catch (exchangeErr) {
          // If exchange failed, surface the error clearly
          const msg = describeError(exchangeErr);
          this.setState({
            phase: "pairing-required",
            origin,
            connectionError: `Authentication failed: ${msg}`,
          });
          return;
        }
      }

      if (ticketResult.authRequired) {
        // Saved credential may be expired
        if (savedCreds[origin]) {
          clearCredential(this.state.baseDir, origin);
        }
        this.setState({
          phase: "pairing-required",
          origin,
          connectionError:
            "Server requires pairing. Run 't3 pair' and paste the pairing URL or token below.",
        });
        return;
      }

      if (accessToken) {
        saveCredential(this.state.baseDir, origin, accessToken);
      }
      this.currentAccessToken = accessToken;

      await this.rpc.connect({ origin, wsTicket: ticketResult.ticket });
      this.startSubscriptions();
      this.reconnectAttempt = 0;
      this.setState({
        phase: "connected",
        origin,
        connectionError: null,
        reconnectAt: null,
      });
      this.notify(options.reconnect ? "Reconnected" : `Connected to ${origin}`, "success");
    } catch (err) {
      const msg = describeError(err);
      if (options.reconnect && !this.destroyed) {
        this.scheduleReconnect(origin, msg);
        return;
      }
      this.setState({
        phase: "pairing-required",
        origin,
        connectionError: `Could not connect to ${origin}: ${msg}`,
      });
    }
  }

  private startSubscriptions(): void {
    this.stopSubscriptions();

    // Server config
    this.rpc
      .getServerConfig()
      .then((config) => {
        this.setState({ serverConfig: config });
      })
      .catch(() => {
        // Handled by stream fallback
      });

    this.unsubConfig = this.rpc.subscribeServerConfig(
      (event) => {
        if (event.type === "snapshot") {
          this.setState({ serverConfig: event.config });
        } else if (event.type === "providerStatuses") {
          if (this.state.serverConfig) {
            this.setState({
              serverConfig: {
                ...this.state.serverConfig,
                providers: event.payload.providers,
              },
            });
          }
        } else if (event.type === "settingsUpdated") {
          if (this.state.serverConfig) {
            this.setState({
              serverConfig: {
                ...this.state.serverConfig,
                settings: event.payload.settings,
              },
            });
          }
        }
      },
      () => {},
    );

    // Shell stream (projects + thread list)
    this.unsubShell = this.rpc.subscribeShell(
      (item) => this.handleShellItem(item),
      (err) => {
        if (this.destroyed) return;
        const msg = describeError(err);
        this.handleDisconnect(msg);
      },
      () => {
        if (this.destroyed) return;
        this.handleDisconnect("Connection closed by server");
      },
    );
  }

  private handleDisconnect(reason: string): void {
    if (this.destroyed || this.state.phase !== "connected") return;
    this.stopSubscriptions();
    void this.rpc.disconnect();
    if (this.state.origin) {
      this.reconnectAttempt = 0;
      this.scheduleReconnect(this.state.origin, reason);
    }
  }

  private scheduleReconnect(origin: string, reason: string): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const delayMs = Math.min(15_000, 1_000 * 2 ** this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.setState({
      phase: "reconnecting",
      connectionError: reason,
      reconnectAt: Date.now() + delayMs,
    });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.destroyed) {
        void this.connectToServer(origin, this.currentAccessToken, { reconnect: true });
      }
    }, delayMs);
  }

  reconnectNow(): void {
    const origin = this.state.origin;
    if (!origin || this.state.phase !== "reconnecting") return;
    void this.connectToServer(origin, this.currentAccessToken, { reconnect: true });
  }

  private handleShellItem(item: OrchestrationV2ShellStreamItem): void {
    switch (item.kind) {
      case "snapshot": {
        // Metadata-only repository-enrichment snapshots carry `resolvedRepositoryIdentityRoots`
        // and omit threads — merge project repositoryIdentity without overwriting live threads.
        if (item.resolvedRepositoryIdentityRoots !== undefined) {
          const nextById = new Map(item.snapshot.projects.map((p) => [p.id, p] as const));
          const resolvedSet = new Set(item.resolvedRepositoryIdentityRoots);
          const projects = this.state.projects.map((project) => {
            const candidate = nextById.get(project.id);
            if (!candidate || candidate.workspaceRoot !== project.workspaceRoot) return project;
            if (resolvedSet.has(project.workspaceRoot)) {
              return { ...project, repositoryIdentity: candidate.repositoryIdentity };
            }
            if (project.repositoryIdentity == null && candidate.repositoryIdentity != null) {
              return { ...project, repositoryIdentity: candidate.repositoryIdentity };
            }
            return project;
          });
          this.setState({ projects });
          break;
        }

        const projects = [...item.snapshot.projects];
        const threads = [...item.snapshot.threads].filter((t) => t.deletedAt === null);
        const currentSelected = this.state.selectedThreadId;
        const nextSelected =
          currentSelected && threads.some((t) => t.id === currentSelected)
            ? currentSelected
            : (threads[0]?.id ?? null);

        this.setState({ projects, threads });
        if (nextSelected && nextSelected !== this.state.selectedThreadId) {
          this.selectThread(nextSelected);
        } else if (nextSelected && !this.unsubThread) {
          this.subscribeToThread(nextSelected);
        }
        break;
      }
      case "project.updated": {
        const idx = this.state.projects.findIndex((p) => p.id === item.project.id);
        const next =
          idx === -1
            ? [...this.state.projects, item.project]
            : this.state.projects.map((p, i) => (i === idx ? item.project : p));
        this.setState({ projects: next });
        break;
      }
      case "project.removed": {
        this.setState({
          projects: this.state.projects.filter((p) => p.id !== item.projectId),
        });
        break;
      }
      case "thread.updated": {
        if (item.thread.deletedAt !== null) {
          this.setState({
            threads: this.state.threads.filter((t) => t.id !== item.thread.id),
          });
          return;
        }
        const idx = this.state.threads.findIndex((t) => t.id === item.thread.id);
        const next =
          idx === -1
            ? [item.thread, ...this.state.threads]
            : this.state.threads.map((t, i) => (i === idx ? item.thread : t));
        this.setState({ threads: next });
        break;
      }
      case "thread.patched": {
        const next = this.state.threads.map((t) =>
          t.id === item.threadId ? ({ ...t, ...item.patch } as OrchestrationV2ThreadShell) : t,
        );
        this.setState({ threads: next });
        break;
      }
      case "thread.removed": {
        const nextThreads = this.state.threads.filter((t) => t.id !== item.threadId);
        this.setState({ threads: nextThreads });
        if (this.state.selectedThreadId === item.threadId) {
          const fallback = nextThreads[0]?.id ?? null;
          if (fallback) {
            this.selectThread(fallback);
          } else {
            this.clearThreadSubscription();
            this.setState({ selectedThreadId: null, threadProjection: null });
          }
        }
        break;
      }
      case "synchronized":
      case "cursor":
      case "snapshot-required":
        break;
    }
  }

  selectThread(threadId: ThreadId): void {
    this.clearThreadSubscription();
    this.closeTerminalLocal();
    this.setState({
      selectedThreadId: threadId,
      threadProjection: null,
      threadLoading: true,
      vcsStatus: null,
      vcsRefs: null,
      diffPreview: null,
      projectFiles: [],
      filesDirectory: null,
      previewFile: null,
    });

    this.subscribeToThread(threadId);

    const cwd = this.getActiveCwd(threadId);
    if (cwd) {
      void this.refreshVcsForCwd(cwd);
    }
  }

  /** Re-subscribes without clearing what is on screen; the next snapshot replaces it. */
  private subscribeToThread(threadId: ThreadId): void {
    this.clearThreadSubscription();
    if (!this.rpc.isConnected()) return;

    this.unsubThread = this.rpc.subscribeThread(
      threadId,
      (item) => this.handleThreadItem(threadId, item),
      (err) => {
        if (this.state.selectedThreadId === threadId) {
          this.setState({ threadLoading: false });
          this.notify(`Thread stream error: ${describeError(err)}`, "error");
        }
      },
    );
  }

  private handleThreadItem(threadId: ThreadId, item: OrchestrationV2ThreadStreamItem): void {
    if (this.state.selectedThreadId !== threadId) return;

    switch (item.kind) {
      case "snapshot": {
        this.setState({
          threadProjection: item.projection,
          threadLoading: false,
        });
        break;
      }
      case "event": {
        const updated = applyOrchestrationV2ProjectionEvent(
          this.state.threadProjection,
          item.event,
        );
        if (updated) {
          this.setState({ threadProjection: updated });
        }
        break;
      }
      case "text-delta": {
        const updated = applyOrchestrationV2ThreadTextDelta(this.state.threadProjection, item);
        if (updated) {
          this.setState({ threadProjection: updated });
        } else {
          this.subscribeToThread(threadId);
        }
        break;
      }
      case "synchronized":
      case "unknown-event":
        this.setState({ threadLoading: false });
        break;
    }
  }

  getActiveThreadShell(threadId = this.state.selectedThreadId): OrchestrationV2ThreadShell | null {
    if (!threadId) return null;
    return (
      this.state.threads.find((t) => t.id === threadId) ??
      this.state.archivedThreads?.find((t) => t.id === threadId) ??
      null
    );
  }

  getProjectForThread(threadId = this.state.selectedThreadId): OrchestrationProjectShell | null {
    const thread = this.getActiveThreadShell(threadId);
    if (!thread) return null;
    return this.state.projects.find((p) => p.id === thread.projectId) ?? null;
  }

  getActiveCwd(threadId = this.state.selectedThreadId): string | null {
    const thread = this.getActiveThreadShell(threadId);
    if (thread?.worktreePath) return thread.worktreePath;
    const project = this.getProjectForThread(threadId);
    return project?.workspaceRoot ?? null;
  }

  async createThread(options: {
    projectId: ProjectId;
    title?: string;
    modelSelection?: ModelSelection;
    runtimeMode?: RuntimeMode;
    interactionMode?: ProviderInteractionMode;
    branch?: string | null;
  }): Promise<ThreadId | null> {
    try {
      const threadId = createId<ThreadId>("thread");
      const commandId = createId<CommandId>("cmd");
      const modelSelection =
        options.modelSelection ?? getDefaultModelSelection(this.state.serverConfig);

      await this.rpc.dispatchCommand({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId,
        threadId,
        projectId: options.projectId,
        title: options.title?.trim() || "New thread",
        modelSelection,
        runtimeMode: options.runtimeMode ?? "full-access",
        interactionMode: options.interactionMode ?? "default",
        branch: options.branch ?? null,
        worktreePath: null,
      });

      this.selectThread(threadId);
      this.notify("Created new thread", "success");
      return threadId;
    } catch (err) {
      this.notify(`Failed to create thread: ${describeError(err)}`, "error");
      return null;
    }
  }

  async sendMessage(text: string): Promise<boolean> {
    const trimmed = text.trim();
    if (!trimmed) return false;

    let threadId = this.state.selectedThreadId;
    if (!threadId) {
      const firstProject = this.state.projects[0];
      if (!firstProject) {
        this.notify("Add a project first (Ctrl+P -> Add Project)", "warning");
        return false;
      }
      threadId = await this.createThread({
        projectId: firstProject.id,
        title: trimmed.slice(0, 48),
      });
      if (!threadId) return false;
    }

    const thread = this.getActiveThreadShell(threadId);
    const activeRun = this.state.threadProjection?.runs.find(
      (r) =>
        r.status === "running" ||
        r.status === "starting" ||
        r.status === "preparing" ||
        r.status === "waiting",
    );
    const isRunning =
      Boolean(activeRun) || thread?.status === "running" || thread?.status === "starting";

    try {
      await this.rpc.dispatchCommand({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: createId<CommandId>("cmd"),
        threadId,
        messageId: createId<MessageId>("msg"),
        text: trimmed,
        titleSeed: firstLineTitle(trimmed),
        attachments: [],
        modelSelection: thread?.modelSelection ?? getDefaultModelSelection(this.state.serverConfig),
        dispatchMode:
          isRunning && activeRun ? { type: "queue_after_active" } : { type: "start_immediately" },
      });

      if (isRunning) {
        this.notify("Queued message after active run", "info");
      }
      return true;
    } catch (err) {
      this.notify(`Send failed: ${describeError(err)}`, "error");
      return false;
    }
  }

  async stopActiveThread(): Promise<void> {
    const threadId = this.state.selectedThreadId;
    if (!threadId) return;
    try {
      await this.rpc.dispatchCommand({
        type: "thread.stop",
        commandId: createId<CommandId>("cmd"),
        threadId,
      });
      this.notify("Stopped active run", "warning");
    } catch (err) {
      this.notify(`Stop failed: ${describeError(err)}`, "error");
    }
  }

  async respondApproval(
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
  ): Promise<void> {
    const threadId = this.state.selectedThreadId;
    if (!threadId) return;
    try {
      await this.rpc.dispatchCommand({
        type: "runtime-request.respond",
        commandId: createId<CommandId>("cmd"),
        threadId,
        requestId,
        decision,
      });
      this.notify(`Approval: ${decision}`, "success");
    } catch (err) {
      this.notify(`Approval response failed: ${describeError(err)}`, "error");
    }
  }

  async respondUserInput(
    requestId: RuntimeRequestId,
    answers: Record<string, unknown>,
  ): Promise<void> {
    const threadId = this.state.selectedThreadId;
    if (!threadId) return;
    try {
      await this.rpc.dispatchCommand({
        type: "runtime-request.respond",
        commandId: createId<CommandId>("cmd"),
        threadId,
        requestId,
        answers,
      });
      this.notify("Sent response to agent", "success");
    } catch (err) {
      this.notify(`Response failed: ${describeError(err)}`, "error");
    }
  }

  async setModelSelection(modelSelection: ModelSelection): Promise<void> {
    const threadId = this.state.selectedThreadId;
    if (!threadId) return;
    try {
      await this.rpc.dispatchCommand({
        type: "thread.model-selection.set",
        commandId: createId<CommandId>("cmd"),
        threadId,
        modelSelection,
      });
      this.notify(`Model -> ${modelSelection.instanceId}:${modelSelection.model}`, "success");
    } catch (err) {
      this.notify(`Model change failed: ${describeError(err)}`, "error");
    }
  }

  async toggleInteractionMode(): Promise<void> {
    const thread = this.getActiveThreadShell();
    if (!thread) return;
    const next: ProviderInteractionMode = thread.interactionMode === "plan" ? "default" : "plan";
    try {
      await this.rpc.dispatchCommand({
        type: "thread.interaction-mode.set",
        commandId: createId<CommandId>("cmd"),
        threadId: thread.id,
        interactionMode: next,
      });
      this.notify(`Mode -> ${next === "plan" ? "Plan" : "Build"}`, "info");
    } catch (err) {
      this.notify(`Mode change failed: ${describeError(err)}`, "error");
    }
  }

  async toggleRuntimeMode(): Promise<void> {
    const thread = this.getActiveThreadShell();
    if (!thread) return;
    const next: RuntimeMode =
      thread.runtimeMode === "full-access" ? "approval-required" : "full-access";
    try {
      await this.rpc.dispatchCommand({
        type: "thread.runtime-mode.set",
        commandId: createId<CommandId>("cmd"),
        threadId: thread.id,
        runtimeMode: next,
      });
      this.notify(
        `Permissions -> ${next === "full-access" ? "Full Access" : "Supervised"}`,
        "info",
      );
    } catch (err) {
      this.notify(`Permission mode change failed: ${describeError(err)}`, "error");
    }
  }

  async renameThread(threadId: ThreadId, title: string): Promise<void> {
    const trimmed = title.trim();
    if (!trimmed) return;
    try {
      await this.rpc.dispatchCommand({
        type: "thread.metadata.update",
        commandId: createId<CommandId>("cmd"),
        threadId,
        title: trimmed,
      });
      this.notify(`Renamed thread to "${trimmed}"`, "success");
    } catch (err) {
      this.notify(`Rename failed: ${describeError(err)}`, "error");
    }
  }

  async togglePinThread(threadId: ThreadId): Promise<void> {
    const thread = this.getActiveThreadShell(threadId);
    if (!thread) return;
    try {
      await this.rpc.dispatchCommand({
        type: thread.pinnedAt ? "thread.unpin" : "thread.pin",
        commandId: createId<CommandId>("cmd"),
        threadId,
      });
      this.notify(thread.pinnedAt ? "Unpinned thread" : "Pinned thread", "info");
    } catch (err) {
      this.notify(`Pin failed: ${describeError(err)}`, "error");
    }
  }

  async toggleArchiveThread(threadId: ThreadId): Promise<void> {
    const thread = this.getActiveThreadShell(threadId);
    if (!thread) return;
    try {
      await this.rpc.dispatchCommand({
        type: thread.archivedAt ? "thread.unarchive" : "thread.archive",
        commandId: createId<CommandId>("cmd"),
        threadId,
      });
      this.notify(thread.archivedAt ? "Unarchived thread" : "Archived thread", "info");
      if (this.state.archivedThreads) void this.loadArchivedThreads();
    } catch (err) {
      this.notify(`Archive failed: ${describeError(err)}`, "error");
    }
  }

  async loadArchivedThreads(): Promise<void> {
    try {
      const snapshot = await this.rpc.getArchivedShellSnapshot();
      this.setState({ archivedThreads: snapshot.threads.filter((t) => t.deletedAt === null) });
    } catch (err) {
      this.notify(`Could not load archived threads: ${describeError(err)}`, "error");
    }
  }

  hideArchivedThreads(): void {
    this.setState({ archivedThreads: null });
  }

  async addProject(workspaceRoot: string, title?: string): Promise<void> {
    const resolved = workspaceRoot.trim();
    if (!resolved) return;
    try {
      await this.rpc.createProject({
        commandId: createId<CommandId>("cmd"),
        projectId: createId<ProjectId>("proj"),
        workspaceRoot: resolved,
        title: title?.trim() || NodePath.basename(resolved) || resolved,
      });
      this.notify(`Added project ${NodePath.basename(resolved)}`, "success");
    } catch (err) {
      this.notify(`Add project failed: ${describeError(err)}`, "error");
    }
  }

  async refreshVcsForCwd(cwd: string): Promise<void> {
    this.setState({ vcsLoading: true });
    try {
      const [status, refs] = await Promise.all([
        this.rpc.refreshVcsStatus(cwd).catch(() => null),
        this.rpc.listVcsRefs(cwd).catch(() => null),
      ]);
      if (this.getActiveCwd() === cwd) {
        this.setState({
          vcsStatus: status && !("omitted" in status) ? status : null,
          vcsRefs: refs,
          vcsLoading: false,
        });
      }
    } catch {
      // Non-git directory is fine
    }
    if (this.getActiveCwd() === cwd && this.state.vcsLoading) this.setState({ vcsLoading: false });
  }

  async switchBranch(branch: string): Promise<void> {
    const cwd = this.getActiveCwd();
    if (!cwd) return;
    try {
      await this.rpc.switchVcsRef(cwd, branch);
      await this.refreshVcsForCwd(cwd);
      this.notify(`Switched to branch ${branch}`, "success");
    } catch (err) {
      this.notify(`Checkout failed: ${describeError(err)}`, "error");
    }
  }

  async createBranch(branch: string): Promise<void> {
    const cwd = this.getActiveCwd();
    if (!cwd || !branch.trim()) return;
    try {
      await this.rpc.createVcsRef(cwd, branch.trim());
      await this.refreshVcsForCwd(cwd);
      this.notify(`Created branch ${branch.trim()}`, "success");
    } catch (err) {
      this.notify(`Create branch failed: ${describeError(err)}`, "error");
    }
  }

  async pullBranch(): Promise<void> {
    const cwd = this.getActiveCwd();
    if (!cwd) return;
    try {
      await this.rpc.pullVcs(cwd);
      await this.refreshVcsForCwd(cwd);
      this.notify("Pulled latest changes", "success");
    } catch (err) {
      this.notify(`Git pull failed: ${describeError(err)}`, "error");
    }
  }

  async refreshDiff(): Promise<void> {
    const cwd = this.getActiveCwd();
    if (!cwd) return;
    this.setState({ diffLoading: true });
    try {
      const preview = await this.rpc.getDiffPreview(cwd);
      this.setState({ diffPreview: preview, diffLoading: false });
    } catch (err) {
      this.setState({ diffLoading: false });
      this.notify(`Diff load failed: ${describeError(err)}`, "error");
    }
  }

  async loadProjectFiles(directoryPath?: string): Promise<void> {
    const cwd = this.getActiveCwd();
    if (!cwd) return;
    this.setState({ filesLoading: true });
    try {
      const entries = await this.rpc.listProjectEntries(cwd, directoryPath);
      const parent = directoryPath?.replace(/[\\/]+$/, "") ?? "";
      const children = entries.filter((entry) => {
        const idx = entry.path.lastIndexOf("/");
        return (idx === -1 ? "" : entry.path.slice(0, idx)) === parent;
      });
      const sorted = children.sort((a, b) =>
        a.kind === b.kind ? a.path.localeCompare(b.path) : a.kind === "directory" ? -1 : 1,
      );
      this.setState({
        projectFiles: sorted,
        filesDirectory: directoryPath ?? null,
        filesLoading: false,
      });
    } catch (err) {
      this.setState({ filesLoading: false });
      this.notify(`List files failed: ${describeError(err)}`, "error");
    }
  }

  async openProjectFile(relativePath: string): Promise<void> {
    const cwd = this.getActiveCwd();
    if (!cwd) return;
    try {
      const content = await this.rpc.readProjectFile(cwd, relativePath);
      this.setState({ previewFile: { path: relativePath, content } });
    } catch (err) {
      this.notify(`Read file failed: ${describeError(err)}`, "error");
    }
  }

  closePreviewFile(): void {
    this.setState({ previewFile: null });
  }

  openTerminal(): void {
    const threadId = this.state.selectedThreadId;
    const cwd = this.getActiveCwd();
    if (!threadId || !cwd) {
      this.notify("Select a thread to open a terminal", "warning");
      return;
    }

    this.closeTerminalLocal();
    const terminalId = "tui-main";
    this.setState({
      terminal: {
        terminalId,
        threadId,
        running: true,
        lines: [`Shell in ${cwd}`, ""],
        error: null,
      },
    });

    this.unsubTerminal = this.rpc.attachTerminal(
      { threadId, terminalId, cwd, cols: 100, rows: 24 },
      (event: any) => {
        const current = this.state.terminal;
        if (!current || current.threadId !== threadId) return;
        let chunk = "";
        if (typeof event?.data === "string") {
          chunk = event.data;
        } else if (typeof event?.snapshot === "string") {
          chunk = event.snapshot;
        } else if (typeof event?.output === "string") {
          chunk = event.output;
        } else if (event?.type === "exited") {
          this.setState({
            terminal: {
              ...current,
              running: false,
              lines: [...current.lines, `[Process exited with code ${event.exitCode ?? 0}]`],
            },
          });
          return;
        }

        if (chunk) {
          const cleaned = stripAnsiForDisplay(chunk);
          const added = cleaned.split("\n");
          const prev = [...current.lines];
          if (prev.length > 0 && added.length > 0) {
            prev[prev.length - 1] = `${prev[prev.length - 1]}${added[0]}`;
            prev.push(...added.slice(1));
          } else {
            prev.push(...added);
          }
          const bounded = prev.length > 400 ? prev.slice(prev.length - 400) : prev;
          this.setState({
            terminal: { ...current, lines: bounded },
          });
        }
      },
      (err) => {
        const current = this.state.terminal;
        if (!current) return;
        this.setState({
          terminal: {
            ...current,
            running: false,
            error: describeError(err),
          },
        });
      },
    );
  }

  async sendTerminalCommand(command: string): Promise<void> {
    const term = this.state.terminal;
    if (!term) return;
    try {
      await this.rpc.writeTerminal(term.threadId, term.terminalId, `${command}\r`);
    } catch (err) {
      this.notify(`Terminal write failed: ${describeError(err)}`, "error");
    }
  }

  private closeTerminalLocal(): void {
    if (this.unsubTerminal) {
      this.unsubTerminal();
      this.unsubTerminal = null;
    }
    this.setState({ terminal: null });
  }

  private clearThreadSubscription(): void {
    if (this.unsubThread) {
      this.unsubThread();
      this.unsubThread = null;
    }
  }

  private stopSubscriptions(): void {
    if (this.unsubShell) {
      this.unsubShell();
      this.unsubShell = null;
    }
    if (this.unsubConfig) {
      this.unsubConfig();
      this.unsubConfig = null;
    }
    this.clearThreadSubscription();
    this.closeTerminalLocal();
  }

  async dispose(): Promise<void> {
    this.destroyed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.stopSubscriptions();
    await this.rpc.disconnect();
  }
}
