import { useKeyboard, useRenderer } from "@opentui/react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import type { CliOptions } from "./client/discovery.ts";
import { T3TuiStore } from "./client/store.ts";
import { ChatPane } from "./components/ChatPane.tsx";
import { ConnectScreen } from "./components/ConnectScreen.tsx";
import { InspectorPane, type InspectorTab } from "./components/InspectorPane.tsx";
import { Overlays, type OverlayKind, type PaletteCommand } from "./components/Overlays.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { StatusBar, type FocusArea } from "./components/StatusBar.tsx";
import { resolveTheme } from "./theme/themes.ts";

interface AppProps {
  store: T3TuiStore;
  cliOptions: CliOptions;
  onExit: () => void;
}

export function App({ store, cliOptions, onExit }: AppProps) {
  const renderer = useRenderer();
  const state = useSyncExternalStore(store.subscribe, store.getState);

  const [themeId, setThemeId] = useState(cliOptions.theme ?? "t3-dark");
  const theme = useMemo(() => resolveTheme(themeId), [themeId]);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("diff");
  const [focus, setFocus] = useState<FocusArea>("composer");
  const [overlay, setOverlay] = useState<OverlayKind>(null);

  useEffect(() => {
    void store.bootstrap(cliOptions);
  }, [store, cliOptions]);

  const quit = useCallback(() => {
    void store.dispose().finally(() => {
      try {
        renderer.destroy();
      } catch {
        // Ignore cleanup errors
      }
      onExit();
    });
  }, [store, renderer, onExit]);

  const openInspectorTab = useCallback(
    (tab: InspectorTab) => {
      setInspectorOpen(true);
      setInspectorTab(tab);
      setFocus("inspector");
      if (tab === "diff") void store.refreshDiff();
      if (tab === "git") {
        const cwd = store.getActiveCwd();
        if (cwd) void store.refreshVcsForCwd(cwd);
      }
      if (tab === "files") void store.loadProjectFiles();
      if (tab === "term" && !state.terminal) store.openTerminal();
    },
    [store, state.terminal],
  );

  const handleSlashCommand = useCallback(
    (raw: string) => {
      const [cmd, ...rest] = raw.trim().split(/\s+/);
      const arg = rest.join(" ").trim();
      switch (cmd?.toLowerCase()) {
        case "/new":
          setOverlay("new-thread");
          break;
        case "/model":
          setOverlay("model-picker");
          break;
        case "/plan":
          void store.toggleInteractionMode();
          break;
        case "/mode":
          void store.toggleRuntimeMode();
          break;
        case "/stop":
          void store.stopActiveThread();
          break;
        case "/diff":
          openInspectorTab("diff");
          break;
        case "/git":
        case "/branch":
          if (arg) {
            void store.switchBranch(arg);
          } else {
            openInspectorTab("git");
          }
          break;
        case "/files":
          openInspectorTab("files");
          break;
        case "/term":
        case "/terminal":
          openInspectorTab("term");
          break;
        case "/theme":
          if (arg) {
            setThemeId(arg);
            store.notify(`Theme -> ${arg}`, "info");
          } else {
            setOverlay("theme-picker");
          }
          break;
        case "/project":
          if (arg) {
            void store.addProject(arg);
          } else {
            setOverlay("add-project");
          }
          break;
        case "/rename":
          if (arg && state.selectedThreadId) {
            void store.renameThread(state.selectedThreadId, arg);
          } else {
            setOverlay("rename-thread");
          }
          break;
        case "/help":
          setOverlay("help");
          break;
        case "/quit":
        case "/exit":
          quit();
          break;
        default:
          store.notify(`Unknown command: ${cmd}. Try /help`, "warning");
      }
    },
    [store, openInspectorTab, quit, state.selectedThreadId],
  );

  const cycleFocus = useCallback(() => {
    const order: FocusArea[] = [
      ...(sidebarOpen ? (["sidebar"] as const) : []),
      "chat",
      "composer",
      ...(inspectorOpen ? (["inspector"] as const) : []),
    ];
    const idx = order.indexOf(focus);
    setFocus(order[(idx + 1) % order.length]!);
  }, [sidebarOpen, inspectorOpen, focus]);

  useKeyboard((key) => {
    if (state.phase !== "connected") return;

    if (key.ctrl && key.name === "q") {
      quit();
      return;
    }

    if (overlay) return;

    if (key.ctrl && (key.name === "p" || key.name === "k")) {
      setOverlay("command-palette");
      return;
    }
    if (key.ctrl && key.name === "n") {
      setOverlay("new-thread");
      return;
    }
    if (key.ctrl && key.name === "o") {
      setOverlay("model-picker");
      return;
    }
    if (key.ctrl && key.name === "b") {
      setSidebarOpen((prev) => !prev);
      return;
    }
    if (key.ctrl && key.name === "e") {
      setInspectorOpen((prev) => {
        const next = !prev;
        if (next) {
          if (inspectorTab === "diff") void store.refreshDiff();
          if (inspectorTab === "files") void store.loadProjectFiles();
        }
        return next;
      });
      return;
    }
    if (key.ctrl && key.name === "x") {
      void store.stopActiveThread();
      return;
    }
    if (key.name === "tab") {
      cycleFocus();
      return;
    }
    if (key.name === "?" && focus !== "composer") {
      setOverlay("help");
    }
  });

  const activeThread = store.getActiveThreadShell();
  const activeProject = store.getProjectForThread();
  const activeRun = state.threadProjection?.runs.find(
    (r) =>
      r.status === "running" ||
      r.status === "starting" ||
      r.status === "preparing" ||
      r.status === "waiting",
  );
  const isRunning =
    Boolean(activeRun) || activeThread?.status === "running" || activeThread?.status === "starting";

  const paletteCommands = useMemo<PaletteCommand[]>(
    () => [
      {
        id: "new-thread",
        label: "New Thread",
        shortcut: "Ctrl+N",
        action: () => setOverlay("new-thread"),
      },
      {
        id: "switch-model",
        label: "Switch Provider / Model",
        shortcut: "Ctrl+O",
        action: () => setOverlay("model-picker"),
      },
      {
        id: "toggle-plan",
        label: "Toggle Plan / Build Mode",
        shortcut: "/plan",
        action: () => void store.toggleInteractionMode(),
      },
      {
        id: "toggle-runtime",
        label: "Toggle Full Access / Supervised",
        shortcut: "/mode",
        action: () => void store.toggleRuntimeMode(),
      },
      {
        id: "stop-run",
        label: "Stop Active Agent Run",
        shortcut: "Ctrl+X",
        action: () => void store.stopActiveThread(),
      },
      {
        id: "open-diff",
        label: "Inspector: Working Tree Diff",
        shortcut: "/diff",
        action: () => openInspectorTab("diff"),
      },
      {
        id: "open-git",
        label: "Inspector: Git Branches & Pull",
        shortcut: "/git",
        action: () => openInspectorTab("git"),
      },
      {
        id: "open-files",
        label: "Inspector: Workspace Files",
        shortcut: "/files",
        action: () => openInspectorTab("files"),
      },
      {
        id: "open-term",
        label: "Inspector: Server Terminal",
        shortcut: "/term",
        action: () => openInspectorTab("term"),
      },
      {
        id: "add-project",
        label: "Add Project Workspace",
        shortcut: "/project",
        action: () => setOverlay("add-project"),
      },
      {
        id: "rename-thread",
        label: "Rename Active Thread",
        shortcut: "/rename",
        action: () => setOverlay("rename-thread"),
      },
      {
        id: "switch-theme",
        label: "Switch Color Theme",
        shortcut: "/theme",
        action: () => setOverlay("theme-picker"),
      },
      {
        id: "toggle-sidebar",
        label: "Toggle Sidebar",
        shortcut: "Ctrl+B",
        action: () => setSidebarOpen((p) => !p),
      },
      {
        id: "help",
        label: "Show Keyboard Shortcuts",
        shortcut: "?",
        action: () => setOverlay("help"),
      },
      {
        id: "quit",
        label: "Quit T3 Code Terminal",
        shortcut: "Ctrl+Q",
        action: quit,
      },
    ],
    [store, openInspectorTab, quit],
  );

  if (state.phase !== "connected") {
    return (
      <ConnectScreen
        theme={theme}
        phase={state.phase}
        origin={state.origin}
        error={state.connectionError}
        discoveredServers={state.discoveredServers}
        onConnect={(origin, token) => void store.connectToServer(origin, token)}
        onRetryDiscover={() => void store.bootstrap(cliOptions)}
        onQuit={quit}
      />
    );
  }

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={theme.bg}>
      {/* Main 3-pane workspace */}
      <box flexGrow={1} width="100%" flexDirection="row">
        {sidebarOpen ? (
          <Sidebar
            theme={theme}
            focused={!overlay && focus === "sidebar"}
            projects={state.projects}
            threads={state.threads}
            selectedThreadId={state.selectedThreadId}
            onSelectThread={(id) => store.selectThread(id)}
            onNewThread={() => setOverlay("new-thread")}
            onAddProject={() => setOverlay("add-project")}
            onTogglePin={(id) => void store.togglePinThread(id)}
            onToggleArchive={(id) => void store.toggleArchiveThread(id)}
            onFocusComposer={() => setFocus("composer")}
          />
        ) : null}

        <ChatPane
          theme={theme}
          chatFocused={!overlay && focus === "chat"}
          composerFocused={!overlay && focus === "composer"}
          thread={activeThread}
          project={activeProject}
          projection={state.threadProjection}
          loading={state.threadLoading}
          vcsStatus={state.vcsStatus}
          onSendMessage={(text) => store.sendMessage(text)}
          onSlashCommand={handleSlashCommand}
          onStopRun={() => void store.stopActiveThread()}
          onRespondApproval={(reqId, decision) => void store.respondApproval(reqId, decision)}
          onFocusComposer={() => setFocus("composer")}
          onBlurComposer={() => setFocus("chat")}
          onOpenModelPicker={() => setOverlay("model-picker")}
          onNewThread={() => setOverlay("new-thread")}
        />

        {inspectorOpen ? (
          <InspectorPane
            theme={theme}
            focused={!overlay && focus === "inspector"}
            activeTab={inspectorTab}
            onChangeTab={(tab) => openInspectorTab(tab)}
            vcsStatus={state.vcsStatus}
            vcsRefs={state.vcsRefs}
            diffPreview={state.diffPreview}
            diffLoading={state.diffLoading}
            projectFiles={state.projectFiles}
            filesLoading={state.filesLoading}
            previewFile={state.previewFile}
            terminal={state.terminal}
            onRefreshDiff={() => void store.refreshDiff()}
            onRefreshVcs={() => {
              const cwd = store.getActiveCwd();
              if (cwd) void store.refreshVcsForCwd(cwd);
            }}
            onSwitchBranch={(branch) => void store.switchBranch(branch)}
            onPullBranch={() => void store.pullBranch()}
            onLoadFiles={() => void store.loadProjectFiles()}
            onOpenFile={(p) => void store.openProjectFile(p)}
            onClosePreviewFile={() => store.closePreviewFile()}
            onOpenTerminal={() => store.openTerminal()}
            onSendTerminalCommand={(cmd) => void store.sendTerminalCommand(cmd)}
          />
        ) : null}
      </box>

      {/* Bottom status bar */}
      <StatusBar
        theme={theme}
        phase={state.phase}
        origin={state.origin}
        focus={focus}
        inspectorOpen={inspectorOpen}
        isRunning={isRunning}
        toast={state.toast}
      />

      {/* Modal overlays */}
      <Overlays
        theme={theme}
        overlay={overlay}
        onClose={() => setOverlay(null)}
        commands={paletteCommands}
        providers={state.serverConfig?.providers ?? []}
        currentModel={activeThread?.modelSelection}
        projects={state.projects}
        currentThreadTitle={activeThread?.title}
        onSelectModel={(sel) => void store.setModelSelection(sel)}
        onSelectTheme={(id) => {
          setThemeId(id);
          store.notify(`Theme -> ${id}`, "info");
        }}
        onCreateThread={(projectId, title) => void store.createThread({ projectId, title })}
        onAddProject={(root) => void store.addProject(root)}
        onRenameThread={(title) => {
          if (state.selectedThreadId) {
            void store.renameThread(state.selectedThreadId, title);
          }
        }}
      />
    </box>
  );
}
