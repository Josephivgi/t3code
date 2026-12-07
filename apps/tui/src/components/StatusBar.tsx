import type { ConnectionPhase, ToastMessage } from "../client/store.ts";
import type { TuiTheme } from "../theme/themes.ts";

export type FocusArea = "sidebar" | "chat" | "composer" | "inspector";

interface StatusBarProps {
  theme: TuiTheme;
  phase: ConnectionPhase;
  origin: string | null;
  focus: FocusArea;
  inspectorOpen: boolean;
  isRunning: boolean;
  toast: ToastMessage | null;
}

export function StatusBar({
  theme,
  phase,
  origin,
  focus,
  inspectorOpen,
  isRunning,
  toast,
}: StatusBarProps) {
  const statusColor =
    phase === "connected"
      ? theme.success
      : phase === "reconnecting" || phase === "connecting" || phase === "discovering"
        ? theme.warning
        : theme.error;

  const statusSymbol = phase === "connected" ? "●" : "◌";
  const hostLabel = origin ? origin.replace(/^https?:\/\//, "") : "disconnected";

  const toastColor =
    toast?.kind === "error"
      ? theme.error
      : toast?.kind === "warning"
        ? theme.warning
        : toast?.kind === "success"
          ? theme.success
          : theme.info;

  const hints = isRunning
    ? "Ctrl+P Palette  Ctrl+M Model  Ctrl+X Stop  Ctrl+I Inspector  Ctrl+Q Quit"
    : "Ctrl+P Palette  Ctrl+N New  Ctrl+M Model  Ctrl+B Sidebar  Ctrl+I Inspector  ? Help";

  return (
    <box
      height={1}
      width="100%"
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
      backgroundColor={theme.bgPanel}
      paddingLeft={1}
      paddingRight={1}
    >
      <box flexDirection="row" gap={1}>
        <text fg={statusColor}>{`${statusSymbol} ${hostLabel}`}</text>
        <text fg={theme.textSubtle}>|</text>
        <text fg={theme.accent}>{`[${focus.toUpperCase()}]`}</text>
        {inspectorOpen ? <text fg={theme.textMuted}>inspector:on</text> : null}
      </box>
      <box flexDirection="row" gap={1}>
        {toast ? (
          <text fg={toastColor}>{toast.text}</text>
        ) : (
          <text fg={theme.textMuted}>{hints}</text>
        )}
      </box>
    </box>
  );
}
