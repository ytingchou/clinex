import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getClineDataDir } from "./paths.js";
import type { ClineTaskHistoryItem } from "./types.js";
import { safeJsonParse } from "./util.js";

const readJsonFile = <T>(filePath: string, fallback: T): T => {
  if (!existsSync(filePath)) {
    return fallback;
  }

  return safeJsonParse<T>(readFileSync(filePath, "utf8"), fallback);
};

export const readClineTaskHistory = (clineDataDir = getClineDataDir()): ClineTaskHistoryItem[] => {
  const filePath = join(clineDataDir, "state", "taskHistory.json");
  const items = readJsonFile<ClineTaskHistoryItem[]>(filePath, []);

  return items
    .filter((item) => Boolean(item?.id))
    .sort((a, b) => b.ts - a.ts);
};

export interface ClineTaskArtifacts {
  metadata: Record<string, unknown>;
  uiMessages: Record<string, unknown>[];
  apiConversation: Record<string, unknown>[];
}

export const readClineTaskArtifacts = (
  taskId: string,
  clineDataDir = getClineDataDir()
): ClineTaskArtifacts => {
  const baseDir = join(clineDataDir, "tasks", taskId);

  return {
    metadata: readJsonFile(join(baseDir, "task_metadata.json"), {}),
    uiMessages: readJsonFile(join(baseDir, "ui_messages.json"), []),
    apiConversation: readJsonFile(join(baseDir, "api_conversation_history.json"), [])
  };
};

export interface WorkspaceUsage {
  day: string;
  workspacePath: string;
  tokensIn: number;
  tokensOut: number;
  totalCost: number;
  tasks: number;
}

export const summarizeUsageByWorkspaceDay = (
  history: ClineTaskHistoryItem[]
): WorkspaceUsage[] => {
  const map = new Map<string, WorkspaceUsage>();

  for (const item of history) {
    const day = new Date(item.ts).toISOString().slice(0, 10);
    const workspacePath = item.cwdOnTaskInitialization || "unknown";
    const key = `${day}::${workspacePath}`;
    const existing = map.get(key);

    if (existing) {
      existing.tokensIn += item.tokensIn || 0;
      existing.tokensOut += item.tokensOut || 0;
      existing.totalCost += item.totalCost || 0;
      existing.tasks += 1;
      continue;
    }

    map.set(key, {
      day,
      workspacePath,
      tokensIn: item.tokensIn || 0,
      tokensOut: item.tokensOut || 0,
      totalCost: item.totalCost || 0,
      tasks: 1
    });
  }

  return [...map.values()].sort((a, b) => {
    if (a.day === b.day) {
      return a.workspacePath.localeCompare(b.workspacePath);
    }

    return a.day < b.day ? 1 : -1;
  });
};
