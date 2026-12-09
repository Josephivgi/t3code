import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export interface CliOptions {
  url?: string;
  token?: string;
  pairUrl?: string;
  baseDir?: string;
  theme?: string;
  showHelp: boolean;
}

export interface DiscoveredServer {
  origin: string;
  source: "cli" | "runtime-state" | "probe";
  label?: string;
  environmentId?: string;
  serverVersion?: string;
  pid?: number;
}

export interface SavedCredential {
  origin: string;
  accessToken: string;
  savedAt: string;
}

export function parseCliArgs(argv: ReadonlyArray<string>): CliOptions {
  const options: CliOptions = { showHelp: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg) continue;
    if (arg === "-h" || arg === "--help") {
      options.showHelp = true;
    } else if (arg === "--url" && argv[i + 1]) {
      options.url = argv[++i];
    } else if (arg.startsWith("--url=")) {
      options.url = arg.slice("--url=".length);
    } else if (arg === "--token" && argv[i + 1]) {
      options.token = argv[++i];
    } else if (arg.startsWith("--token=")) {
      options.token = arg.slice("--token=".length);
    } else if (arg === "--pair" && argv[i + 1]) {
      options.pairUrl = argv[++i];
    } else if (arg.startsWith("--pair=")) {
      options.pairUrl = arg.slice("--pair=".length);
    } else if (arg === "--base-dir" && argv[i + 1]) {
      options.baseDir = argv[++i];
    } else if (arg.startsWith("--base-dir=")) {
      options.baseDir = arg.slice("--base-dir=".length);
    } else if (arg === "--theme" && argv[i + 1]) {
      options.theme = argv[++i];
    } else if (arg.startsWith("--theme=")) {
      options.theme = arg.slice("--theme=".length);
    }
  }
  return options;
}

export function printCliHelp(): void {
  console.log(`T3 Code Terminal App (OpenTUI)

Usage:
  bun run tui [options]

Options:
  --url <origin>       Connect to a specific T3 Code server (e.g. http://127.0.0.1:3773)
  --token <token>      Bearer access token or one-time pairing token
  --pair <url>         Pairing URL from 't3 pair' (e.g. http://127.0.0.1:5733/pair#token=...)
  --base-dir <dir>     T3 Code data directory (defaults to T3CODE_HOME or ~/.t3)
  --theme <name>       Initial theme (t3-dark, tokyo-night, catppuccin, gruvbox, solarized)
  -h, --help           Show this help message
`);
}

export function resolveT3BaseDir(override?: string): string {
  const raw = override || process.env.T3CODE_HOME || NodePath.join(NodeOS.homedir(), ".t3");
  if (raw.startsWith("~/")) {
    return NodePath.join(NodeOS.homedir(), raw.slice(2));
  }
  return NodePath.resolve(raw);
}

export function normalizeOrigin(input: string): string {
  const trimmed = input.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  const url = new URL(withScheme);
  return url.origin;
}

export function parsePairingInput(raw: string): { origin?: string; token: string } {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const hashParams = new URLSearchParams(url.hash.replace(/^#/, ""));
      const token =
        hashParams.get("token") ??
        url.searchParams.get("token") ??
        url.searchParams.get("credential") ??
        "";
      return { origin: url.origin, token };
    } catch {
      return { token: trimmed };
    }
  }
  return { token: trimmed };
}

function getCredentialsPath(baseDir: string): string {
  return NodePath.join(baseDir, "tui-credentials.json");
}

export function loadSavedCredentials(baseDir: string): Record<string, SavedCredential> {
  const credPath = getCredentialsPath(baseDir);
  try {
    const raw = NodeFS.readFileSync(credPath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, SavedCredential>;
    }
  } catch {
    // Missing or unreadable credentials file
  }
  return {};
}

export function saveCredential(baseDir: string, origin: string, accessToken: string): void {
  const normalized = normalizeOrigin(origin);
  const existing = loadSavedCredentials(baseDir);
  existing[normalized] = {
    origin: normalized,
    accessToken,
    savedAt: new Date().toISOString(),
  };
  const credPath = getCredentialsPath(baseDir);
  NodeFS.mkdirSync(NodePath.dirname(credPath), { recursive: true });
  NodeFS.writeFileSync(credPath, `${JSON.stringify(existing, null, 2)}\n`, { mode: 0o600 });
}

export function clearCredential(baseDir: string, origin: string): void {
  const normalized = normalizeOrigin(origin);
  const existing = loadSavedCredentials(baseDir);
  if (!(normalized in existing)) return;
  delete existing[normalized];
  const credPath = getCredentialsPath(baseDir);
  try {
    NodeFS.writeFileSync(credPath, `${JSON.stringify(existing, null, 2)}\n`, { mode: 0o600 });
  } catch {
    // Ignore write failures on clear
  }
}

export function readRuntimeStateOrigin(baseDir: string): {
  origin: string;
  pid?: number;
  serverVersion?: string;
} | null {
  const candidates = [
    NodePath.join(baseDir, "userdata", "server-runtime-state.json"),
    NodePath.join(baseDir, "server-runtime-state.json"),
  ];
  for (const candidate of candidates) {
    try {
      const raw = NodeFS.readFileSync(candidate, "utf8");
      const parsed = JSON.parse(raw) as {
        origin?: string;
        pid?: number;
        serverVersion?: string;
      };
      if (parsed && typeof parsed.origin === "string" && parsed.origin.length > 0) {
        return {
          origin: normalizeOrigin(parsed.origin),
          pid: typeof parsed.pid === "number" ? parsed.pid : undefined,
          serverVersion:
            typeof parsed.serverVersion === "string" ? parsed.serverVersion : undefined,
        };
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

export interface EnvironmentDescriptorInfo {
  environmentId: string;
  label: string;
  serverVersion?: string;
}

export async function probeEnvironment(
  origin: string,
  timeoutMs = 2000,
): Promise<EnvironmentDescriptorInfo | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${normalizeOrigin(origin)}/.well-known/t3/environment`, {
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      environmentId?: string;
      label?: string;
      serverVersion?: string;
    };
    if (typeof data.environmentId === "string") {
      return {
        environmentId: data.environmentId,
        label: typeof data.label === "string" ? data.label : origin,
        serverVersion: typeof data.serverVersion === "string" ? data.serverVersion : undefined,
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverLocalServers(baseDir: string): Promise<DiscoveredServer[]> {
  const found = new Map<string, DiscoveredServer>();

  const runtimeState = readRuntimeStateOrigin(baseDir);
  if (runtimeState) {
    const desc = await probeEnvironment(runtimeState.origin);
    if (desc) {
      found.set(runtimeState.origin, {
        origin: runtimeState.origin,
        source: "runtime-state",
        label: desc.label,
        environmentId: desc.environmentId,
        serverVersion: desc.serverVersion ?? runtimeState.serverVersion,
        pid: runtimeState.pid,
      });
    }
  }

  const probePorts = [3773, 13773, 3774, 13774];
  await Promise.all(
    probePorts.map(async (port) => {
      const origin = `http://127.0.0.1:${port}`;
      if (found.has(origin)) return;
      const desc = await probeEnvironment(origin, 800);
      if (desc) {
        found.set(origin, {
          origin,
          source: "probe",
          label: desc.label,
          environmentId: desc.environmentId,
          serverVersion: desc.serverVersion,
        });
      }
    }),
  );

  return [...found.values()];
}

export async function exchangePairingToken(
  origin: string,
  pairingToken: string,
): Promise<{ accessToken: string; expiresIn: number; scope: string }> {
  const normalized = normalizeOrigin(origin);
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    subject_token: pairingToken.trim(),
    subject_token_type: "urn:t3:params:oauth:token-type:environment-bootstrap",
    requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
    client_label: "T3 Code TUI",
    client_device_type: "desktop",
    client_os: NodeOS.platform(),
  });
  const res = await fetch(`${normalized}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Pairing failed (${res.status}): ${text || res.statusText}`);
  }
  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!data.access_token) {
    throw new Error("Server did not return an access_token.");
  }
  return {
    accessToken: data.access_token,
    expiresIn: typeof data.expires_in === "number" ? data.expires_in : 3600,
    scope: typeof data.scope === "string" ? data.scope : "",
  };
}

export async function mintWebSocketTicket(
  origin: string,
  accessToken?: string,
): Promise<{ ticket: string | null; authRequired: boolean }> {
  const normalized = normalizeOrigin(origin);
  const headers: Record<string, string> = {};
  if (accessToken) {
    headers["authorization"] = `Bearer ${accessToken}`;
  }

  for (const endpoint of ["/api/auth/websocket-ticket/rpc", "/api/auth/websocket-ticket"]) {
    const res = await fetch(`${normalized}${endpoint}`, {
      method: "POST",
      headers,
    });
    if (res.ok) {
      const data = (await res.json()) as { ticket?: string };
      return { ticket: typeof data.ticket === "string" ? data.ticket : null, authRequired: false };
    }
    if (res.status === 401 || res.status === 403) {
      return { ticket: null, authRequired: true };
    }
    if (res.status === 404) {
      continue;
    }
  }

  // Fallback for unsafe-no-auth or servers that don't require tickets
  return { ticket: null, authRequired: false };
}
