import {
  ORCHESTRATION_PROTOCOL_QUERY_PARAM,
  ORCHESTRATION_PROTOCOL_VERSION_TEXT,
  ORCHESTRATION_V2_WS_METHODS,
  WS_METHODS,
  WsRpcGroup,
  type CommandId,
  type OrchestrationV2ArchivedShellSnapshot,
  type OrchestrationV2Command,
  type OrchestrationV2ShellStreamItem,
  type OrchestrationV2ThreadStreamItem,
  type ProjectEntry,
  type ProjectId,
  type ReviewDiffPreviewResult,
  type ServerConfig,
  type ServerConfigStreamEvent,
  type ThreadId,
  type VcsListRefsResult,
  type VcsRefreshStatusResponse,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";

import { normalizeOrigin } from "./discovery.ts";

type DynamicRpcClient = Record<string, (payload: unknown) => unknown>;
type ProtocolRuntime = ManagedRuntime.ManagedRuntime<RpcClient.Protocol, never>;

export interface T3RpcConnectionOptions {
  origin: string;
  wsTicket?: string | null;
}

export function buildWsUrl(origin: string, wsTicket?: string | null): string {
  const httpUrl = new URL("/ws", normalizeOrigin(origin));
  httpUrl.protocol = httpUrl.protocol === "https:" ? "wss:" : "ws:";
  httpUrl.searchParams.set(ORCHESTRATION_PROTOCOL_QUERY_PARAM, ORCHESTRATION_PROTOCOL_VERSION_TEXT);
  if (wsTicket) {
    httpUrl.searchParams.set("wsTicket", wsTicket);
  }
  return httpUrl.toString();
}

export class T3RpcClient {
  private runtime: ProtocolRuntime | null = null;
  private clientScope: Scope.Closeable | null = null;
  private client: DynamicRpcClient | null = null;
  private fibers = new Set<Fiber.Fiber<void, never>>();
  private closed = false;

  async connect(options: T3RpcConnectionOptions): Promise<void> {
    await this.disconnect();
    this.closed = false;

    const wsUrl = buildWsUrl(options.origin, options.wsTicket);
    const socketLayer = Layer.effect(Socket.Socket, Socket.makeWebSocket(wsUrl)).pipe(
      Layer.provide(Socket.layerWebSocketConstructorGlobal),
    );

    const protocolLayer = RpcClient.layerProtocolSocket().pipe(
      Layer.provide(socketLayer),
      Layer.provide(RpcSerialization.layerJson),
    );

    const runtime = ManagedRuntime.make(protocolLayer);
    this.runtime = runtime;

    const scope = await runtime.runPromise(Scope.make());
    this.clientScope = scope;

    const client = await runtime.runPromise(RpcClient.make(WsRpcGroup).pipe(Scope.provide(scope)));
    this.client = client as unknown as DynamicRpcClient;
  }

  isConnected(): boolean {
    return !this.closed && this.client !== null && this.runtime !== null;
  }

  async disconnect(): Promise<void> {
    this.closed = true;
    const activeFibers = [...this.fibers];
    this.fibers.clear();
    if (this.runtime) {
      for (const fiber of activeFibers) {
        try {
          await this.runtime.runPromise(Fiber.interrupt(fiber));
        } catch {
          // Ignore interruption errors during shutdown
        }
      }
      if (this.clientScope) {
        try {
          await this.runtime.runPromise(Scope.close(this.clientScope, Exit.void));
        } catch {
          // Ignore scope close errors
        }
      }
      try {
        await this.runtime.dispose();
      } catch {
        // Ignore dispose errors
      }
    }
    this.clientScope = null;
    this.runtime = null;
    this.client = null;
  }

  private requireConnected(): { runtime: ProtocolRuntime; client: DynamicRpcClient } {
    if (!this.runtime || !this.client || this.closed) {
      throw new Error("Not connected to T3 Code server");
    }
    return { runtime: this.runtime, client: this.client };
  }

  private callMethod<T>(method: string, payload: unknown): Promise<T> {
    const { runtime, client } = this.requireConnected();
    const fn = client[method];
    if (!fn) {
      return Promise.reject(new Error(`Unknown RPC method: ${method}`));
    }
    return runtime.runPromise(fn(payload) as Effect.Effect<T, Error, never>);
  }

  private runStream<A>(
    method: string,
    payload: unknown,
    onItem: (item: A) => void,
    onError?: (err: unknown) => void,
    onEnd?: () => void,
  ): () => void {
    const { runtime, client } = this.requireConnected();
    const fn = client[method];
    if (!fn) {
      onError?.(new Error(`Unknown RPC stream method: ${method}`));
      return () => {};
    }
    const stream = fn(payload) as Stream.Stream<A, Error, never>;
    let stopped = false;

    const effect: Effect.Effect<void, never, never> = stream.pipe(
      Stream.runForEach((item) =>
        Effect.sync(() => {
          if (!stopped) onItem(item);
        }),
      ),
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          if (!stopped && onError) {
            onError(cause);
          }
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (!stopped && onEnd) {
            onEnd();
          }
        }),
      ),
    );

    const fiber = runtime.runFork(effect);
    this.fibers.add(fiber);

    return () => {
      stopped = true;
      this.fibers.delete(fiber);
      if (this.runtime) {
        this.runtime.runFork(Fiber.interrupt(fiber));
      }
    };
  }

  async getServerConfig(): Promise<ServerConfig> {
    return this.callMethod<ServerConfig>(WS_METHODS.serverGetConfig, {});
  }

  subscribeServerConfig(
    onEvent: (event: ServerConfigStreamEvent) => void,
    onError?: (err: unknown) => void,
    onEnd?: () => void,
  ): () => void {
    return this.runStream<ServerConfigStreamEvent>(
      WS_METHODS.subscribeServerConfig,
      {},
      onEvent,
      onError,
      onEnd,
    );
  }

  subscribeShell(
    onItem: (item: OrchestrationV2ShellStreamItem) => void,
    onError?: (err: unknown) => void,
    onEnd?: () => void,
  ): () => void {
    return this.runStream<OrchestrationV2ShellStreamItem>(
      ORCHESTRATION_V2_WS_METHODS.subscribeShell,
      {},
      onItem,
      onError,
      onEnd,
    );
  }

  subscribeThread(
    threadId: ThreadId,
    onItem: (item: OrchestrationV2ThreadStreamItem) => void,
    onError?: (err: unknown) => void,
    onEnd?: () => void,
  ): () => void {
    return this.runStream<OrchestrationV2ThreadStreamItem>(
      ORCHESTRATION_V2_WS_METHODS.subscribeThread,
      { threadId },
      onItem,
      onError,
      onEnd,
    );
  }

  async getArchivedShellSnapshot(): Promise<OrchestrationV2ArchivedShellSnapshot> {
    return this.callMethod<OrchestrationV2ArchivedShellSnapshot>(
      ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot,
      {},
    );
  }

  async dispatchCommand(command: OrchestrationV2Command): Promise<unknown> {
    return this.callMethod(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, command);
  }

  async createProject(input: {
    commandId: CommandId;
    projectId: ProjectId;
    workspaceRoot: string;
    title: string;
  }): Promise<unknown> {
    return this.callMethod(WS_METHODS.projectsMutate, {
      type: "project.create",
      commandId: input.commandId,
      projectId: input.projectId,
      title: input.title,
      workspaceRoot: input.workspaceRoot,
    });
  }

  async refreshVcsStatus(cwd: string): Promise<VcsRefreshStatusResponse> {
    return this.callMethod<VcsRefreshStatusResponse>(WS_METHODS.vcsRefreshStatus, { cwd });
  }

  async listVcsRefs(cwd: string): Promise<VcsListRefsResult> {
    return this.callMethod<VcsListRefsResult>(WS_METHODS.vcsListRefs, { cwd });
  }

  async switchVcsRef(cwd: string, branch: string): Promise<unknown> {
    return this.callMethod(WS_METHODS.vcsSwitchRef, { cwd, branch });
  }

  async createVcsRef(cwd: string, branch: string): Promise<unknown> {
    return this.callMethod(WS_METHODS.vcsCreateRef, { cwd, branch });
  }

  async pullVcs(cwd: string): Promise<unknown> {
    return this.callMethod(WS_METHODS.vcsPull, { cwd });
  }

  async getDiffPreview(cwd: string): Promise<ReviewDiffPreviewResult> {
    return this.callMethod<ReviewDiffPreviewResult>(WS_METHODS.reviewGetDiffPreview, { cwd });
  }

  async getFullThreadDiff(threadId: ThreadId, toTurnCount: number): Promise<{ diff: string }> {
    return this.callMethod<{ diff: string }>(ORCHESTRATION_V2_WS_METHODS.getFullThreadDiff, {
      threadId,
      toTurnCount,
    });
  }

  async listProjectEntries(
    cwd: string,
    directoryPath?: string,
  ): Promise<ReadonlyArray<ProjectEntry>> {
    const res = await this.callMethod<{ entries: ReadonlyArray<ProjectEntry> }>(
      WS_METHODS.projectsListEntries,
      { cwd, ...(directoryPath ? { directoryPath } : {}) },
    );
    return res.entries;
  }

  async readProjectFile(cwd: string, relativePath: string): Promise<string> {
    const res = await this.callMethod<{ contents: string }>(WS_METHODS.projectsReadFile, {
      cwd,
      relativePath,
    });
    return res.contents;
  }

  attachTerminal(
    input: {
      threadId: string;
      terminalId: string;
      cwd: string;
      cols?: number;
      rows?: number;
    },
    onEvent: (event: unknown) => void,
    onError?: (err: unknown) => void,
  ): () => void {
    return this.runStream(
      WS_METHODS.terminalAttach,
      {
        threadId: input.threadId,
        terminalId: input.terminalId,
        cwd: input.cwd,
        cols: input.cols ?? 100,
        rows: input.rows ?? 30,
        restartIfNotRunning: true,
      },
      onEvent,
      onError,
    );
  }

  async writeTerminal(threadId: string, terminalId: string, data: string): Promise<void> {
    await this.callMethod(WS_METHODS.terminalWrite, { threadId, terminalId, data });
  }

  async closeTerminal(threadId: string, terminalId: string): Promise<void> {
    await this.callMethod(WS_METHODS.terminalClose, { threadId, terminalId });
  }
}
