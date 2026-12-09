import { SyntaxStyle } from "@opentui/core";
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import type { ProjectId } from "@t3tools/contracts";

import type { CliOptions } from "./client/discovery.ts";
import { loadTuiSettings, saveTuiSettings } from "./client/settings.ts";
import { T3TuiStore } from "./client/store.ts";
import { findActiveRun } from "./client/timeline.ts";
import { ChatPane } from "./components/ChatPane.tsx";
import { ConnectScreen } from "./components/ConnectScreen.tsx";
import { InspectorPane, type InspectorTab } from "./components/InspectorPane.tsx";
import { Overlays, type OverlayKind, type PaletteCommand } from "./components/Overlays.tsx";
import { Sidebar } from "./components/Sidebar.tsx";
import { StatusBar } from "./components/StatusBar.tsx";
import { computeLayout, type FocusArea } from "./layout.ts";
import { resolveTheme, TUI_THEMES, type TuiTheme } from "./theme/themes.ts";

interface AppProps {
  store: T3TuiStore;
  cliOptions: CliOptions;
  onExit: () => void;
}

function useSyntaxStyle(theme: TuiTheme): SyntaxStyle {
  const renderer = useRenderer();
  const style = useMemo(
    () =>
      SyntaxStyle.fromStyles(
        {
          default: { fg: theme.text },
          conceal: { fg: theme.textSubtle },
          "markup.heading": { fg: theme.accent, bold: true },
          "markup.strong": { fg: theme.text, bold: true },
          "markup.italic": { fg: theme.text, italic: true },
          "markup.strikethrough": { fg: theme.textSubtle },
          "markup.raw": { fg: theme.info },
          "markup.raw.block": { fg: theme.info },
          "markup.list": { fg: theme.accent },
          "markup.quote": { fg: theme.textMuted, italic: true },
          "markup.link.label": { fg: theme.accent, underline: true },
          "markup.link.url": { fg: theme.textSubtle },
        },
        renderer.nativeScene,
      ),
    [theme, renderer],
  );
  useEffect(() => () => style.destroy(), [style]);
  return style;
}

export function App({ store, cliOptions, onExit }: AppProps) {
  const renderer = useRenderer();
  const { width } = useTerminalDimensions();
  const state = useSyncExternalStore(store.subscribe, store.getState);

  const [themeId, setThemeId] = useState(
    () => cliOptions.theme ?? loadTuiSettings(state.baseDir).theme ?? "t3-dark",
  );
  const [previewThemeId, setPreviewThemeId] = useState<string | null>(null);
  const theme = useMemo(() => resolveTheme(previewThemeId ?? themeId), [previewThemeId, themeId]);
  const syntaxStyle = useSyntaxStyle(theme);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("diff");
  const [focus, setFocus] = useState<FocusArea>("composer");
  const [overlay, setOverlay] = useState<OverlayKind>(null);
  const [sidebarTextEntry, setSidebarTextEntry] = useState(false);
  const [inspectorTextEntry, setInspectorTextEntry] = useState(false);
  const [newThreadProjectId, setNewThreadProjectId] = useState<ProjectId | null>(null);
  const typingInPane =
    (focus === "sidebar" && sidebarTextEntry) || (focus === "inspector" && inspectorTextEntry);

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

  const applyTheme = useCallback(
    (id: string) => {
      if (!TUI_THEMES[id]) {
        store.notify(`Unknown theme "${id}". Try /theme to pick one.`, "warning");
        return;
      }
      setPreviewThemeId(null);
      setThemeId(id);
      saveTuiSettings(state.baseDir, { ...loadTuiSettings(state.baseDir), theme: id });
      store.notify(`Theme: ${TUI_THEMES[id]!.name}`, "info");
    },
    [store, state.baseDir],
  );

  const loadInspectorTab = useCallback(
    (tab: InspectorTab) => {
      if (tab === "diff") void store.refreshDiff();
      if (tab === "git") {
        const cwd = store.getActiveCwd();
        if (cwd) void store.refreshVcsForCwd(cwd);
      }
      if (tab === "files") void store.loadProjectFiles();
    },
    [store],
  );

  const openInspectorTab = useCallback(
    (tab: InspectorTab) => {
      setInspectorOpen(true);
      setInspectorTab(tab);
      setFocus("inspector");
      loadInspectorTab(tab);
      if (tab === "term" && !store.getState().terminal) store.openTerminal();
    },
    [store, loadInspectorTab],
  );

  const toggleInspector = useCallback(() => {
    if (inspectorOpen) {
      setInspectorOpen(false);
      if (focus === "inspector") setFocus("composer");
    } else {
      setInspectorOpen(true);
      setFocus("inspector");
      loadInspectorTab(inspectorTab);
    }
  }, [inspectorOpen, focus, inspectorTab, loadInspectorTab]);

  const toggleSidebar = useCallback(() => {
    if (sidebarOpen) {
      setSidebarOpen(false);
      if (focus === "sidebar") setFocus("composer");
    } else {
      setSidebarOpen(true);
      setFocus("sidebar");
    }
  }, [sidebarOpen, focus]);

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
          if (arg) void store.switchBranch(arg);
          else openInspectorTab("git");
          break;
        case "/files":
          openInspectorTab("files");
          break;
        case "/term":
        case "/terminal":
          openInspectorTab("term");
          break;
        case "/theme":
          if (arg) applyTheme(arg);
          else setOverlay("theme-picker");
          break;
        case "/project":
          if (arg) void store.addProject(arg);
          else setOverlay("add-project");
          break;
        case "/rename":
          if (arg && state.selectedThreadId) void store.renameThread(state.selectedThreadId, arg);
          else setOverlay("rename-thread");
          break;
        case "/help":
          setOverlay("help");
          break;
        case "/quit":
        case "/exit":
          quit();
          break;
        default:
          store.notify(`Unknown command ${cmd}. Type /help for the list.`, "warning");
      }
    },
    [store, openInspectorTab, applyTheme, quit, state.selectedThreadId],
  );

  const cycleFocus = useCallback(
    (direction: 1 | -1) => {
      const order: FocusArea[] = [
        ...(sidebarOpen ? (["sidebar"] as const) : []),
        "chat",
        "composer",
        ...(inspectorOpen ? (["inspector"] as const) : []),
      ];
      const idx = order.indexOf(focus);
      setFocus(order[(idx + direction + order.length) % order.length]!);
    },
    [sidebarOpen, inspectorOpen, focus],
  );

  const workspaceVisible = state.phase === "connected" || state.phase === "reconnecting";

  useKeyboard((key) => {
    if (!workspaceVisible) return;

    if (key.ctrl && key.name === "q") {
      quit();
      return;
    }
    if (overlay) return;

    if (key.ctrl && key.name === "r" && state.phase === "reconnecting") {
      store.reconnectNow();
      return;
    }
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
    if (key.ctrl && key.name === "t") {
      setOverlay("theme-picker");
      return;
    }
    if (key.ctrl && key.name === "b") {
      toggleSidebar();
      return;
    }
    if (key.ctrl && key.name === "e") {
      toggleInspector();
      return;
    }
    if (key.ctrl && key.name === "x") {
      void store.stopActiveThread();
      return;
    }
    if (key.name === "tab" && !key.ctrl && !key.meta) {
      cycleFocus(key.shift ? -1 : 1);
      return;
    }
    if (key.name === "?" && focus !== "composer" && !typingInPane) {
      setOverlay("help");
    }
  });

  const activeThread = store.getActiveThreadShell();
  const activeProject = store.getProjectForThread();
  const isRunning =
    Boolean(findActiveRun(state.threadProjection)) ||
    activeThread?.status === "running" ||
    activeThread?.status === "starting";

  const paletteCommands = useMemo<PaletteCommand[]>(
    () => [
      {
        id: "new-thread",
        label: "New thread",
        shortcut: "Ctrl+N",
        action: () => setOverlay("new-thread"),
      },
      {
        id: "switch-model",
        label: "Switch provider / model",
        shortcut: "Ctrl+O",
        action: () => setOverlay("model-picker"),
      },
      {
        id: "toggle-plan",
        label: "Toggle plan / build mode",
        shortcut: "/plan",
        action: () => void store.toggleInteractionMode(),
      },
      {
        id: "toggle-runtime",
        label: "Toggle full access / supervised",
        shortcut: "/mode",
        action: () => void store.toggleRuntimeMode(),
      },
      {
        id: "stop-run",
        label: "Stop the running agent",
        shortcut: "Ctrl+X",
        action: () => void store.stopActiveThread(),
      },
      {
        id: "open-diff",
        label: "Inspector: diff",
        shortcut: "/diff",
        action: () => openInspectorTab("diff"),
      },
      {
        id: "open-git",
        label: "Inspector: git branches",
        shortcut: "/git",
        action: () => openInspectorTab("git"),
      },
      {
        id: "open-files",
        label: "Inspector: files",
        shortcut: "/files",
        action: () => openInspectorTab("files"),
      },
      {
        id: "open-term",
        label: "Inspector: terminal",
        shortcut: "/term",
        action: () => openInspectorTab("term"),
      },
      {
        id: "add-project",
        label: "Add project",
        shortcut: "/project",
        action: () => setOverlay("add-project"),
      },
      {
        id: "rename-thread",
        label: "Rename thread",
        shortcut: "/rename",
        action: () => setOverlay("rename-thread"),
      },
      {
        id: "switch-theme",
        label: "Change theme",
        shortcut: "Ctrl+T",
        action: () => setOverlay("theme-picker"),
      },
      { id: "toggle-sidebar", label: "Toggle sidebar", shortcut: "Ctrl+B", action: toggleSidebar },
      {
        id: "toggle-inspector",
        label: "Toggle inspector",
        shortcut: "Ctrl+E",
        action: toggleInspector,
      },
      { id: "help", label: "Keyboard shortcuts", shortcut: "?", action: () => setOverlay("help") },
      { id: "quit", label: "Quit", shortcut: "Ctrl+Q", action: quit },
    ],
    [store, openInspectorTab, toggleSidebar, toggleInspector, quit],
  );

  if (!workspaceVisible) {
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

  const layout = computeLayout({ width, sidebarOpen, inspectorOpen, focus });
  const paneFocus = (area: FocusArea) => !overlay && focus === area;

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={theme.bg}>
      {state.phase === "reconnecting" ? (
        <box
          height={1}
          flexShrink={0}
          width="100%"
          flexDirection="row"
          gap={1}
          paddingLeft={1}
          paddingRight={1}
          backgroundColor={theme.warning}
          overflow="hidden"
        >
          <text fg={theme.accentText} wrapMode="none">
            <strong>Reconnecting…</strong>
          </text>
          <text fg={theme.accentText} wrapMode="none" flexShrink={1}>
            {`${state.connectionError ?? "Lost connection to the server"} · Ctrl+R retry now`}
          </text>
        </box>
      ) : null}

      <box flexGrow={1} width="100%" flexDirection="row">
        {layout.sidebar !== "hidden" ? (
          <Sidebar
            theme={theme}
            width={layout.sidebar === "full" ? undefined : layout.sidebarWidth}
            focused={paneFocus("sidebar")}
            projects={state.projects}
            threads={state.threads}
            archivedThreads={state.archivedThreads}
            selectedThreadId={state.selectedThreadId}
            onSelectThread={(id) => store.selectThread(id)}
            onNewThread={(projectId) => {
              setNewThreadProjectId(projectId ?? null);
              setOverlay("new-thread");
            }}
            onAddProject={() => setOverlay("add-project")}
            onTogglePin={(id) => void store.togglePinThread(id)}
            onToggleArchive={(id) => void store.toggleArchiveThread(id)}
            onShowArchivedChange={(show) => {
              if (show) void store.loadArchivedThreads();
              else store.hideArchivedThreads();
            }}
            onFocusComposer={() => setFocus("composer")}
            onTextEntryChange={setSidebarTextEntry}
          />
        ) : null}

        {layout.chat ? (
          <ChatPane
            theme={theme}
            syntaxStyle={syntaxStyle}
            compact={width < 100}
            chatFocused={paneFocus("chat")}
            composerFocused={paneFocus("composer")}
            thread={activeThread}
            project={activeProject}
            projection={state.threadProjection}
            loading={state.threadLoading}
            vcsStatus={state.vcsStatus}
            onSendMessage={(text) => store.sendMessage(text)}
            onSlashCommand={handleSlashCommand}
            onRespondApproval={(reqId, decision) => void store.respondApproval(reqId, decision)}
            onRespondUserInput={(reqId, answers) => void store.respondUserInput(reqId, answers)}
            onFocusComposer={() => setFocus("composer")}
            onBlurComposer={() => setFocus("chat")}
          />
        ) : null}

        {layout.inspector !== "hidden" ? (
          <InspectorPane
            theme={theme}
            width={layout.inspector === "full" ? undefined : layout.inspectorWidth}
            focused={paneFocus("inspector")}
            activeTab={inspectorTab}
            onChangeTab={(tab) => openInspectorTab(tab)}
            vcsStatus={state.vcsStatus}
            vcsRefs={state.vcsRefs}
            vcsLoading={state.vcsLoading}
            diffPreview={state.diffPreview}
            diffLoading={state.diffLoading}
            projectFiles={state.projectFiles}
            filesLoading={state.filesLoading}
            filesDirectory={state.filesDirectory}
            previewFile={state.previewFile}
            terminal={state.terminal}
            onRefreshDiff={() => void store.refreshDiff()}
            onRefreshVcs={() => {
              const cwd = store.getActiveCwd();
              if (cwd) void store.refreshVcsForCwd(cwd);
            }}
            onSwitchBranch={(branch) => void store.switchBranch(branch)}
            onPullBranch={() => void store.pullBranch()}
            onLoadFiles={(dir) => void store.loadProjectFiles(dir)}
            onOpenFile={(p) => void store.openProjectFile(p)}
            onClosePreviewFile={() => store.closePreviewFile()}
            onOpenTerminal={() => store.openTerminal()}
            onSendTerminalCommand={(cmd) => void store.sendTerminalCommand(cmd)}
            onTextEntryChange={setInspectorTextEntry}
          />
        ) : null}
      </box>

      <StatusBar
        theme={theme}
        phase={state.phase}
        origin={state.origin}
        focus={focus}
        isRunning={isRunning}
        toast={state.toast}
        compact={width < 100}
      />

      <Overlays
        key={overlay ?? "closed"}
        theme={theme}
        overlay={overlay}
        onClose={() => {
          setPreviewThemeId(null);
          setNewThreadProjectId(null);
          setOverlay(null);
        }}
        commands={paletteCommands}
        providers={state.serverConfig?.providers ?? []}
        currentModel={activeThread?.modelSelection}
        projects={state.projects}
        defaultProjectId={newThreadProjectId ?? activeProject?.id ?? null}
        currentThreadTitle={activeThread?.title}
        currentThemeId={themeId}
        onSelectModel={(sel) => void store.setModelSelection(sel)}
        onPreviewTheme={setPreviewThemeId}
        onSelectTheme={applyTheme}
        onCreateThread={(projectId, title) => void store.createThread({ projectId, title })}
        onAddProject={(root) => void store.addProject(root)}
        onRenameThread={(title) => {
          if (state.selectedThreadId) void store.renameThread(state.selectedThreadId, title);
        }}
      />
    </box>
  );
}
