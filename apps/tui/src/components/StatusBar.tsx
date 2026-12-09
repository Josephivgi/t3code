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
    ? "^P Palette ^O Model ^X Stop ^E Insp ^Q Quit"
    : "^P Palette ^N New ^O Model ^B Side ^E Insp ? Help";

  return (
    <box
      height={1}
      width="100%"
      flexDirection="row"
      justifyContent="space-between"
      alignItems="center"
      gap={2}
      overflow="hidden"
      backgroundColor={theme.bgPanel}
      paddingLeft={1}
      paddingRight={1}
    >
      <box flexDirection="row" gap={1} flexShrink={0}>
        <text fg={statusColor}>{`${statusSymbol} ${hostLabel}`}</text>
        <text fg={theme.textSubtle}>|</text>
        <text fg={theme.accent}>{`[${focus.toUpperCase()}]`}</text>
        {inspectorOpen ? <text fg={theme.textMuted}>insp:on</text> : null}
      </box>
      <box flexDirection="row" gap={1} flexShrink={1} overflow="hidden">
        {toast ? (
          <text fg={toastColor}>{toast.text}</text>
        ) : (
          <text fg={theme.textMuted}>{hints}</text>
        )}
      </box>
    </box>
  );
}
