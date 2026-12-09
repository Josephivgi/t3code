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
  ServerConfig,
  ServerProvider,
  ThreadId,
  VcsListRefsResult,
} from "@t3tools/contracts";
import * as path from "node:path";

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
  selectedThreadId: ThreadId | null;
  threadProjection: OrchestrationV2ThreadProjection | null;
  threadLoading: boolean;
  vcsStatus: any | null;
  vcsRefs: VcsListRefsResult | null;
  diffPreview: ReviewDiffPreviewResult | null;
  diffLoading: boolean;
  projectFiles: ReadonlyArray<ProjectEntry>;
  filesLoading: boolean;
  previewFile: { path: string; content: string } | null;
  terminal: TerminalBufferState | null;
  toast: ToastMessage | null;
}

function createId<T extends string>(prefix: string): T {
  const rand = crypto.randomUUID();
  return `${prefix}_${rand}` as T;
}

function nowIso(): string {
  return new Date().toISOString();
}

function stripAnsiForDisplay(input: string): string {
  // Keep basic readable text in the embedded terminal log panel
  return input
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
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
      selectedThreadId: null,
      threadProjection: null,
      threadLoading: false,
      vcsStatus: null,
      vcsRefs: null,
      diffPreview: null,
      diffLoading: false,
      projectFiles: [],
      filesLoading: false,
      previewFile: null,
      terminal: null,
      toast: null,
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

  async connectToServer(rawOrigin: string, rawTokenOrPair?: string): Promise<void> {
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

    this.setState({
      phase: "connecting",
      origin,
      connectionError: null,
    });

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
          const msg = exchangeErr instanceof Error ? exchangeErr.message : String(exchangeErr);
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
      this.setState({
        phase: "connected",
        origin,
        connectionError: null,
      });
      this.notify(`Connected to ${origin}`, "success");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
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
        const msg = err instanceof Error ? err.message : String(err);
        this.handleDisconnect(msg);
      },
      () => {
        if (this.destroyed) return;
        this.handleDisconnect("Connection closed by server");
      },
    );
  }

  private handleDisconnect(reason: string): void {
    if (this.destroyed || this.state.phase === "pairing-required") return;
    this.stopSubscriptions();
    this.setState({
      phase: "reconnecting",
      connectionError: reason,
    });
    if (this.state.origin) {
      const retryOrigin = this.state.origin;
      this.reconnectTimer = setTimeout(() => {
        if (!this.destroyed) {
          void this.connectToServer(retryOrigin, this.currentAccessToken);
        }
      }, 2500);
    }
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
          this.selectThread(nextSelected);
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
      previewFile: null,
    });

    if (!this.rpc.isConnected()) return;

    this.unsubThread = this.rpc.subscribeThread(
      threadId,
      (item) => this.handleThreadItem(threadId, item),
      (err) => {
        if (this.state.selectedThreadId === threadId) {
          this.setState({ threadLoading: false });
          this.notify(
            `Thread stream error: ${err instanceof Error ? err.message : String(err)}`,
            "error",
          );
        }
      },
    );

    // Also load VCS status for this thread's workspace
    const cwd = this.getActiveCwd(threadId);
    if (cwd) {
      void this.refreshVcsForCwd(cwd);
    }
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
          // Resync if offset mismatched
          this.selectThread(threadId);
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
    return this.state.threads.find((t) => t.id === threadId) ?? null;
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
      } as any);

      this.selectThread(threadId);
      this.notify("Created new thread", "success");
      return threadId;
    } catch (err) {
      this.notify(
        `Failed to create thread: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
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
        attachments: [],
        modelSelection: thread?.modelSelection ?? getDefaultModelSelection(this.state.serverConfig),
        runtimeMode: thread?.runtimeMode ?? "full-access",
        interactionMode: thread?.interactionMode ?? "default",
        dispatchMode:
          isRunning && activeRun ? { type: "queue_after_active" } : { type: "start_immediately" },
      } as any);

      if (isRunning) {
        this.notify("Queued message after active run", "info");
      }
      return true;
    } catch (err) {
      this.notify(`Send failed: ${err instanceof Error ? err.message : String(err)}`, "error");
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
      } as any);
      this.notify("Stopped active run", "warning");
    } catch (err) {
      this.notify(`Stop failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async respondApproval(requestId: string, decision: ProviderApprovalDecision): Promise<void> {
    const threadId = this.state.selectedThreadId;
    if (!threadId) return;
    try {
      await this.rpc.dispatchCommand({
        type: "runtime-request.respond",
        commandId: createId<CommandId>("cmd"),
        threadId,
        requestId,
        response: { type: "approval", decision },
      } as any);
      this.notify(`Approval: ${decision}`, "success");
    } catch (err) {
      this.notify(
        `Approval response failed: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    }
  }

  async respondUserInput(requestId: string, answers: Record<string, unknown>): Promise<void> {
    const threadId = this.state.selectedThreadId;
    if (!threadId) return;
    try {
      await this.rpc.dispatchCommand({
        type: "runtime-request.respond",
        commandId: createId<CommandId>("cmd"),
        threadId,
        requestId,
        response: { type: "user-input", answers },
      } as any);
      this.notify("Sent response to agent", "success");
    } catch (err) {
      this.notify(`Response failed: ${err instanceof Error ? err.message : String(err)}`, "error");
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
      } as any);
      this.notify(`Model -> ${modelSelection.instanceId}:${modelSelection.model}`, "success");
    } catch (err) {
      this.notify(
        `Model change failed: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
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
      } as any);
      this.notify(`Mode -> ${next === "plan" ? "Plan" : "Build"}`, "info");
    } catch (err) {
      this.notify(
        `Mode change failed: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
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
      } as any);
      this.notify(
        `Permissions -> ${next === "full-access" ? "Full Access" : "Supervised"}`,
        "info",
      );
    } catch (err) {
      this.notify(
        `Permission mode change failed: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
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
      } as any);
      this.notify(`Renamed thread to "${trimmed}"`, "success");
    } catch (err) {
      this.notify(`Rename failed: ${err instanceof Error ? err.message : String(err)}`, "error");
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
      } as any);
      this.notify(thread.pinnedAt ? "Unpinned thread" : "Pinned thread", "info");
    } catch (err) {
      this.notify(`Pin failed: ${err instanceof Error ? err.message : String(err)}`, "error");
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
      } as any);
      this.notify(thread.archivedAt ? "Unarchived thread" : "Archived thread", "info");
    } catch (err) {
      this.notify(`Archive failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async addProject(workspaceRoot: string, title?: string): Promise<void> {
    const resolved = workspaceRoot.trim();
    if (!resolved) return;
    try {
      await this.rpc.createProject({
        commandId: createId<CommandId>("cmd"),
        projectId: createId<ProjectId>("proj"),
        workspaceRoot: resolved,
        title: title?.trim() || path.basename(resolved) || resolved,
      });
      this.notify(`Added project ${path.basename(resolved)}`, "success");
    } catch (err) {
      this.notify(
        `Add project failed: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    }
  }

  async refreshVcsForCwd(cwd: string): Promise<void> {
    try {
      const [status, refs] = await Promise.all([
        this.rpc.refreshVcsStatus(cwd).catch(() => null),
        this.rpc.listVcsRefs(cwd).catch(() => null),
      ]);
      if (this.getActiveCwd() === cwd) {
        this.setState({ vcsStatus: status, vcsRefs: refs });
      }
    } catch {
      // Non-git directory is fine
    }
  }

  async switchBranch(branch: string): Promise<void> {
    const cwd = this.getActiveCwd();
    if (!cwd) return;
    try {
      await this.rpc.switchVcsRef(cwd, branch);
      await this.refreshVcsForCwd(cwd);
      this.notify(`Switched to branch ${branch}`, "success");
    } catch (err) {
      this.notify(`Checkout failed: ${err instanceof Error ? err.message : String(err)}`, "error");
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
      this.notify(
        `Create branch failed: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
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
      this.notify(`Git pull failed: ${err instanceof Error ? err.message : String(err)}`, "error");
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
      this.notify(`Diff load failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  async loadProjectFiles(directoryPath?: string): Promise<void> {
    const cwd = this.getActiveCwd();
    if (!cwd) return;
    this.setState({ filesLoading: true });
    try {
      const entries = await this.rpc.listProjectEntries(cwd, directoryPath);
      this.setState({ projectFiles: entries, filesLoading: false });
    } catch (err) {
      this.setState({ filesLoading: false });
      this.notify(
        `List files failed: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    }
  }

  async openProjectFile(relativePath: string): Promise<void> {
    const cwd = this.getActiveCwd();
    if (!cwd) return;
    try {
      const content = await this.rpc.readProjectFile(cwd, relativePath);
      this.setState({ previewFile: { path: relativePath, content } });
    } catch (err) {
      this.notify(`Read file failed: ${err instanceof Error ? err.message : String(err)}`, "error");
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
        lines: [`$ Attached to ${cwd}`],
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
            error: err instanceof Error ? err.message : String(err),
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
      this.notify(
        `Terminal write failed: ${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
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
