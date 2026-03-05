import { spawnSync } from "node:child_process";
import { basename, resolve } from "node:path";
import { hashShort } from "./util.js";

export interface WorkspaceIdentity {
  workspacePath: string;
  workspaceId: string;
  workspaceName: string;
  source: "git-root" | "cwd";
}

const readGitRoot = (cwd: string): string | null => {
  const result = spawnSync("git", ["-C", cwd, "rev-parse", "--show-toplevel"], {
    encoding: "utf8"
  });

  if (result.status !== 0) {
    return null;
  }

  const root = result.stdout.trim();
  return root.length > 0 ? root : null;
};

export const detectWorkspace = (cwd: string): WorkspaceIdentity => {
  const absolute = resolve(cwd);
  const gitRoot = readGitRoot(absolute);
  const workspacePath = gitRoot ?? absolute;

  return {
    workspacePath,
    workspaceId: hashShort(workspacePath),
    workspaceName: basename(workspacePath),
    source: gitRoot ? "git-root" : "cwd"
  };
};
