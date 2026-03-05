import { spawn } from "node:child_process";
import {
  readClineTaskHistory,
  type ClineTaskHistoryItem
} from "@clinex/core";

export interface RunClineOptions {
  workspacePath: string;
  prompt?: string;
  mode: "plan" | "act";
  yolo?: boolean;
  model?: string;
  reasoningEffort?: "none" | "low" | "medium" | "high" | "xhigh";
  thinkingTokens?: number;
  timeoutSec?: number;
  taskId?: string;
  beforeCommand?: (command: string, args: string[]) => Promise<void> | void;
}

export interface RunClineResult {
  exitCode: number;
  latestTask: ClineTaskHistoryItem | null;
  newTasks: ClineTaskHistoryItem[];
}

const runProcess = (command: string, args: string[]): Promise<number> =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: "inherit"
    });

    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });

export const runCline = async (options: RunClineOptions): Promise<RunClineResult> => {
  const before = readClineTaskHistory();
  const beforeIds = new Set(before.map((item) => item.id));

  const args: string[] = ["-c", options.workspacePath];

  if (options.mode === "plan") {
    args.push("-p");
  } else {
    args.push("-a");
  }

  if (options.yolo) {
    args.push("-y");
  }

  if (options.model) {
    args.push("-m", options.model);
  }

  if (options.reasoningEffort) {
    args.push("--reasoning-effort", options.reasoningEffort);
  }

  if (options.thinkingTokens && options.thinkingTokens > 0) {
    args.push("--thinking", String(options.thinkingTokens));
  }

  if (options.timeoutSec && options.timeoutSec > 0) {
    args.push("--timeout", String(options.timeoutSec));
  }

  if (options.taskId) {
    args.push("-T", options.taskId);
  }

  if (options.prompt && options.prompt.trim().length > 0) {
    args.push(options.prompt);
  }

  if (options.beforeCommand) {
    await options.beforeCommand("cline", args);
  }

  const exitCode = await runProcess("cline", args);

  const after = readClineTaskHistory();
  const newTasks = after.filter((item) => !beforeIds.has(item.id));

  return {
    exitCode,
    latestTask: newTasks[0] ?? null,
    newTasks
  };
};
