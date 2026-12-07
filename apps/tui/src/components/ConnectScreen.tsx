import { useKeyboard } from "@opentui/react";
import { useState } from "react";

import type { DiscoveredServer } from "../client/discovery.ts";
import type { ConnectionPhase } from "../client/store.ts";
import type { TuiTheme } from "../theme/themes.ts";

interface ConnectScreenProps {
  theme: TuiTheme;
  phase: ConnectionPhase;
  origin: string | null;
  error: string | null;
  discoveredServers: DiscoveredServer[];
  onConnect: (origin: string, tokenOrPair?: string) => void;
  onRetryDiscover: () => void;
  onQuit: () => void;
}

export function ConnectScreen({
  theme,
  phase,
  origin,
  error,
  discoveredServers,
  onConnect,
  onRetryDiscover,
  onQuit,
}: ConnectScreenProps) {
  const [urlValue, setUrlValue] = useState(origin ?? "http://127.0.0.1:3773");
  const [tokenValue, setTokenValue] = useState("");
  const [activeField, setActiveField] = useState<"url" | "token">("token");

  useKeyboard((key) => {
    if (key.ctrl && (key.name === "q" || key.name === "c")) {
      onQuit();
      return;
    }
    if (key.name === "tab") {
      setActiveField((prev) => (prev === "url" ? "token" : "url"));
      return;
    }
    if (key.ctrl && key.name === "r") {
      onRetryDiscover();
    }
  });

  const isBusy = phase === "discovering" || phase === "connecting";

  return (
    <box
      width="100%"
      height="100%"
      backgroundColor={theme.bg}
      justifyContent="center"
      alignItems="center"
      flexDirection="column"
      padding={2}
    >
      <box
        width={72}
        border
        borderStyle="rounded"
        borderColor={theme.borderFocused}
        backgroundColor={theme.bgPanel}
        flexDirection="column"
        padding={2}
        gap={1}
      >
        <box flexDirection="row" justifyContent="space-between" alignItems="center">
          <text fg={theme.accent}>
            <strong>T3 CODE · TERMINAL</strong>
          </text>
          <text fg={theme.textSubtle}>OpenTUI</text>
        </box>

        <text fg={theme.textMuted}>
          {isBusy
            ? phase === "discovering"
              ? "Scanning for local T3 Code servers..."
              : `Connecting to ${origin ?? urlValue}...`
            : "Connect to a local or remote T3 Code server"}
        </text>

        {error ? (
          <box
            border
            borderStyle="single"
            borderColor={theme.error}
            backgroundColor={theme.bgElevated}
            paddingLeft={1}
            paddingRight={1}
          >
            <text fg={theme.error}>{error}</text>
          </box>
        ) : null}

        {discoveredServers.length > 0 ? (
          <box flexDirection="column" gap={0}>
            <text fg={theme.textSubtle}>Discovered local servers:</text>
            {discoveredServers.map((srv) => (
              <text key={srv.origin} fg={theme.success}>
                {`  ● ${srv.origin} (${srv.label ?? srv.source}${srv.serverVersion ? ` v${srv.serverVersion}` : ""})`}
              </text>
            ))}
          </box>
        ) : null}

        <box flexDirection="column" gap={0}>
          <text fg={activeField === "url" ? theme.accent : theme.textMuted}>
            Server URL (Tab to switch field):
          </text>
          <box
            border
            borderStyle="single"
            borderColor={activeField === "url" ? theme.borderFocused : theme.border}
            backgroundColor={theme.bg}
            height={3}
            paddingLeft={1}
            paddingRight={1}
          >
            <input
              value={urlValue}
              focused={!isBusy && activeField === "url"}
              placeholder="http://127.0.0.1:3773"
              textColor={theme.text}
              backgroundColor={theme.bg}
              onInput={(v: string) => setUrlValue(v)}
              onSubmit={() => onConnect(urlValue, tokenValue)}
            />
          </box>
        </box>

        <box flexDirection="column" gap={0}>
          <text fg={activeField === "token" ? theme.accent : theme.textMuted}>
            Pairing URL or Token (optional for local no-auth server):
          </text>
          <box
            border
            borderStyle="single"
            borderColor={activeField === "token" ? theme.borderFocused : theme.border}
            backgroundColor={theme.bg}
            height={3}
            paddingLeft={1}
            paddingRight={1}
          >
            <input
              value={tokenValue}
              focused={!isBusy && activeField === "token"}
              placeholder="Paste 't3 pair' URL or token, then press Enter"
              textColor={theme.text}
              backgroundColor={theme.bg}
              onInput={(v: string) => setTokenValue(v)}
              onSubmit={() => onConnect(urlValue, tokenValue)}
            />
          </box>
        </box>

        <box flexDirection="row" justifyContent="space-between" paddingTop={1}>
          <text fg={theme.textSubtle}>Enter: Connect · Tab: Switch field · Ctrl+R: Rescan</text>
          <text fg={theme.textSubtle}>Ctrl+Q: Quit</text>
        </box>
      </box>
    </box>
  );
}
