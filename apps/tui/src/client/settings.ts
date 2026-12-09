import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface TuiSettings {
  theme?: string;
}

function settingsPath(baseDir: string): string {
  return NodePath.join(baseDir, "tui-settings.json");
}

export function loadTuiSettings(baseDir: string): TuiSettings {
  try {
    const parsed = JSON.parse(NodeFS.readFileSync(settingsPath(baseDir), "utf8")) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const theme = (parsed as Record<string, unknown>).theme;
      return typeof theme === "string" ? { theme } : {};
    }
  } catch {
    // Missing or unreadable settings fall back to defaults.
  }
  return {};
}

export function saveTuiSettings(baseDir: string, settings: TuiSettings): void {
  try {
    NodeFS.mkdirSync(baseDir, { recursive: true });
    NodeFS.writeFileSync(settingsPath(baseDir), `${JSON.stringify(settings, null, 2)}\n`);
  } catch {
    // Preferences are best effort; the session keeps working without them.
  }
}
