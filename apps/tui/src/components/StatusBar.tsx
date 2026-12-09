import type { ConnectionPhase, ToastMessage } from "../client/store.ts";
import type { FocusArea } from "../layout.ts";
import type { TuiTheme } from "../theme/themes.ts";

interface StatusBarProps {
  theme: TuiTheme;
  phase: ConnectionPhase;
  origin: string | null;
  focus: FocusArea;
  isRunning: boolean;
  toast: ToastMessage | null;
  compact: boolean;
}

const FOCUS_HINTS: Record<FocusArea, string> = {
  sidebar: "j/k move · Enter open · / search",
  chat: "↑/↓ scroll · w work log · i type",
  composer: "Enter send · Esc leave · / commands",
  inspector: "1-4 tabs · j/k move · Enter open",
};

export function StatusBar({
  theme,
  phase,
  origin,
  focus,
  isRunning,
  toast,
  compact,
}: StatusBarProps) {
  const connected = phase === "connected";
  const hostLabel = origin ? origin.replace(/^https?:\/\//, "") : "disconnected";
  const toastColor =
    toast?.kind === "error"
      ? theme.error
      : toast?.kind === "warning"
        ? theme.warning
        : toast?.kind === "success"
          ? theme.success
          : theme.info;
  const globalHints = isRunning
    ? "^X stop · ^P commands · ? help"
    : "^P commands · ^N new · ? help";

  return (
    <box
      height={1}
      flexShrink={0}
      width="100%"
      flexDirection="row"
      justifyContent="space-between"
      gap={2}
      overflow="hidden"
      backgroundColor={theme.bgElevated}
      paddingLeft={1}
      paddingRight={1}
    >
      <box flexDirection="row" gap={1} flexShrink={0}>
        <text fg={connected ? theme.success : theme.warning} wrapMode="none">
          {connected ? "●" : "◌"}
        </text>
        {compact ? null : (
          <text fg={theme.textMuted} wrapMode="none">
            {hostLabel}
          </text>
        )}
        <text fg={theme.accent} wrapMode="none">
          {focus}
        </text>
      </box>
      <box flexDirection="row" flexShrink={1} overflow="hidden">
        {toast ? (
          <text fg={toastColor} wrapMode="none">
            {toast.text}
          </text>
        ) : (
          <text fg={theme.textSubtle} wrapMode="none">
            {compact ? globalHints : `${FOCUS_HINTS[focus]} · ${globalHints}`}
          </text>
        )}
      </box>
    </box>
  );
}
