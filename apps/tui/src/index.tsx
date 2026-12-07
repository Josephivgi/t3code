#!/usr/bin/env bun
import { createCliRenderer } from "@opentui/core";
import { createRoot } from "@opentui/react";

import { App } from "./App.tsx";
import { parseCliArgs, printCliHelp, resolveT3BaseDir } from "./client/discovery.ts";
import { T3TuiStore } from "./client/store.ts";

async function main() {
  const cliOptions = parseCliArgs(process.argv.slice(2));
  if (cliOptions.showHelp) {
    printCliHelp();
    process.exit(0);
  }

  const baseDir = resolveT3BaseDir(cliOptions.baseDir);
  const store = new T3TuiStore(baseDir);

  const renderer = await createCliRenderer({
    exitOnCtrlC: false,
    useMouse: true,
  });

  const handleExit = () => {
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void store.dispose().finally(() => {
      try {
        renderer.destroy();
      } catch {
        // Ignore
      }
      process.exit(0);
    });
  });

  process.on("SIGTERM", () => {
    void store.dispose().finally(() => {
      try {
        renderer.destroy();
      } catch {
        // Ignore
      }
      process.exit(0);
    });
  });

  createRoot(renderer).render(<App store={store} cliOptions={cliOptions} onExit={handleExit} />);
}

main().catch((err) => {
  console.error("Failed to launch T3 Code Terminal:", err);
  process.exit(1);
});
