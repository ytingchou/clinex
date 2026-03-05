import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DaemonClient, ensureClinexDirs, getClinexPaths } from "@clinex/core";

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const getBundledDaemonEntry = (): string => {
  const currentFile = fileURLToPath(import.meta.url);
  const currentDir = dirname(currentFile);
  return join(currentDir, "..", "bin", "clinexd.js");
};

const spawnDaemon = (): void => {
  const bundled = getBundledDaemonEntry();

  if (existsSync(bundled)) {
    const child = spawn(process.execPath, [bundled], {
      detached: true,
      stdio: "ignore"
    });
    child.unref();
    return;
  }

  const child = spawn("clinexd", [], {
    detached: true,
    stdio: "ignore"
  });
  child.unref();
};

export const ensureDaemon = async (): Promise<DaemonClient> => {
  const paths = getClinexPaths();
  ensureClinexDirs(paths);
  const client = new DaemonClient(paths.socketPath, 1200);

  try {
    await client.call("ping");
    return client;
  } catch {
    spawnDaemon();
  }

  for (let i = 0; i < 15; i += 1) {
    await sleep(200);

    try {
      await client.call("ping");
      return client;
    } catch {
      // Keep retrying.
    }
  }

  throw new Error("failed to connect to clinexd daemon");
};
