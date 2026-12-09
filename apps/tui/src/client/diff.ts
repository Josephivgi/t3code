export interface FilePatch {
  path: string;
  lines: string[];
}

const HEADER = /^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/;

/** Splits a unified git diff into one patch per file, keyed by the post-change path. */
export function splitDiffByFile(diff: string): FilePatch[] {
  const patches: FilePatch[] = [];
  let current: FilePatch | null = null;
  for (const line of diff.split(/\r?\n/)) {
    const header = HEADER.exec(line);
    if (header) {
      current = { path: header[2]!, lines: [line] };
      patches.push(current);
      continue;
    }
    if (current) current.lines.push(line);
  }
  for (const patch of patches) {
    while (patch.lines.length > 1 && patch.lines[patch.lines.length - 1] === "") patch.lines.pop();
  }
  return patches;
}

export type DiffLineKind = "add" | "del" | "hunk" | "meta" | "context";

export function classifyDiffLine(line: string): DiffLineKind {
  if (line.startsWith("+++") || line.startsWith("---")) return "meta";
  if (line.startsWith("+")) return "add";
  if (line.startsWith("-")) return "del";
  if (line.startsWith("@@")) return "hunk";
  if (
    line.startsWith("diff --git") ||
    line.startsWith("index ") ||
    line.startsWith("new file") ||
    line.startsWith("deleted file") ||
    line.startsWith("similarity") ||
    line.startsWith("rename ")
  ) {
    return "meta";
  }
  return "context";
}
