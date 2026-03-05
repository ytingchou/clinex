import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PLUGIN_DIR = ".clinex/plugin-session-journal";

const ensurePluginDir = (workspacePath) => {
  const dir = join(workspacePath, PLUGIN_DIR);
  mkdirSync(dir, { recursive: true });
  return dir;
};

const appendLine = (filePath, line) => {
  appendFileSync(filePath, `${line}\n`, "utf8");
};

const modeFromArgs = (args) => {
  if (args.includes("-a")) {
    return "act";
  }
  if (args.includes("-p")) {
    return "plan";
  }
  return "unknown";
};

const workspaceFromArgs = (args) => {
  const workspaceFlag = args.indexOf("-c");
  if (workspaceFlag === -1) {
    return null;
  }

  const workspacePath = args[workspaceFlag + 1];
  if (!workspacePath || typeof workspacePath !== "string") {
    return null;
  }

  return workspacePath;
};

const commandToString = (command, args) =>
  [command, ...args].map((item) => JSON.stringify(item)).join(" ");

const writeSessionTemplateIfNeeded = (workspacePath, sessionId, timestamp) => {
  const dir = ensurePluginDir(workspacePath);
  const filePath = join(dir, `${sessionId}.md`);
  if (existsSync(filePath)) {
    return filePath;
  }

  const createdAt = new Date(timestamp).toISOString();
  writeFileSync(
    filePath,
    `# Clinex Session ${sessionId}\n\nCreated: ${createdAt}\nWorkspace: ${workspacePath}\n\n## Notes\n\n`,
    "utf8"
  );
  return filePath;
};

const appendSessionEvent = (workspacePath, kind, primaryId, secondaryId = "") => {
  const dir = ensurePluginDir(workspacePath);
  const now = new Date().toISOString();
  appendLine(join(dir, "index.log"), `${now}\t${kind}\t${primaryId}\t${secondaryId}`);
};

export const manifest = {
  name: "session-journal",
  version: "1.0.0",
  entrypoint: import.meta.url,
  description:
    "Creates per-session markdown notes and command logs under .clinex/plugin-session-journal."
};

export const hooks = {
  onSessionStart(context) {
    const noteFile = writeSessionTemplateIfNeeded(
      context.workspacePath,
      context.sessionId,
      context.timestamp
    );
    appendSessionEvent(context.workspacePath, "session_start", context.sessionId);
    appendLine(
      noteFile,
      `- ${new Date(context.timestamp).toISOString()} session started in ${context.workspacePath}`
    );
  },

  onSessionBranch(context, branchSessionId) {
    writeSessionTemplateIfNeeded(context.workspacePath, branchSessionId, Date.now());
    appendSessionEvent(context.workspacePath, "session_branch", context.sessionId, branchSessionId);
  },

  onBeforeCommand(command, args) {
    if (command !== "cline") {
      return;
    }

    const workspacePath = workspaceFromArgs(args);
    if (!workspacePath) {
      return;
    }

    const dir = ensurePluginDir(workspacePath);
    const mode = modeFromArgs(args);
    const serialized = commandToString(command, args);
    appendLine(join(dir, "commands.log"), `${new Date().toISOString()}\t${mode}\t${serialized}`);

    if (mode === "act" && !args.includes("--timeout")) {
      console.warn(
        "[session-journal] Running in act mode without --timeout. Consider adding a timeout for safer runs."
      );
    }
  }
};

export default {
  manifest,
  hooks
};
