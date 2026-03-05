import { spawnSync } from "node:child_process";

export interface CommandCheckResult {
  ok: boolean;
  path: string | null;
  version: string | null;
}

const run = (command: string, args: string[]): string | null => {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.status !== 0) {
    return null;
  }

  const output = `${result.stdout}\n${result.stderr}`.trim();
  return output.length > 0 ? output : null;
};

export const commandPath = (command: string): string | null => {
  const output = run("bash", ["-lc", `command -v ${command}`]);
  return output?.split(/\r?\n/)[0] ?? null;
};

export const commandVersion = (command: string, args: string[] = ["--version"]): string | null => {
  const output = run(command, args);
  return output?.split(/\r?\n/)[0] ?? null;
};

export const checkCommand = (
  command: string,
  versionArgs: string[] = ["--version"]
): CommandCheckResult => {
  const path = commandPath(command);
  if (!path) {
    return { ok: false, path: null, version: null };
  }

  return {
    ok: true,
    path,
    version: commandVersion(command, versionArgs)
  };
};
