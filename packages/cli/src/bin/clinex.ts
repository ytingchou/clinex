#!/usr/bin/env -S node --disable-warning=ExperimentalWarning

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";
import process from "node:process";
import { Command } from "commander";
import {
  checkClineCompatibility,
  checkCommand,
  detectWorkspace,
  ensureClinexDirs,
  getClinexPaths,
  shouldBranchSession,
  branchReason
} from "@clinex/core";
import { startDashboard } from "@clinex/dashboard";
import { ensureDaemon } from "../lib/daemon.js";
import { loadConfig, loadProfile, saveProfile, setActiveProfile } from "../lib/config.js";
import { runCline } from "../lib/cline.js";
import { createPluginRuntime, type PluginRuntime } from "../lib/plugins.js";
import {
  applyTmuxLayout,
  reflowCurrentTmuxWindow,
  tmuxAttachSession,
  tmuxCurrentPaneId,
  tmuxCreateDetachedSession,
  tmuxDetachClient,
  tmuxHasSession,
  tmuxListPanes,
  tmuxSelectPane,
  tmuxSendKeys
} from "../lib/tmux.js";

interface RunOptions {
  mode?: "plan" | "act";
  model?: string;
  yolo?: boolean;
  reasoningEffort?: "none" | "low" | "medium" | "high" | "xhigh";
  thinking?: string;
  timeout?: string;
  session?: string;
  dashboard?: boolean;
  reflow?: boolean;
}

interface AttachOptions {
  mode?: "plan" | "act";
  yolo?: boolean;
  pane?: string;
}

interface StartOptions {
  tmuxSession: string;
  panes: string;
  preset?: string;
  repo?: string[];
  seedSessions?: boolean;
  prefillAttach?: boolean;
  openDashboard?: boolean;
  pauseAll?: boolean;
  attach?: boolean;
}

const printSessionRows = (
  rows: Array<{
    id: string;
    workspaceName: string;
    status: string;
    tokenUsed: number;
    tokenLimit: number;
    title: string;
  }>
): void => {
  if (!rows.length) {
    console.log("No sessions yet.");
    return;
  }

  for (const row of rows) {
    const pct = Math.round((row.tokenUsed / row.tokenLimit) * 100);
    console.log(
      `${row.id.slice(0, 8)}  ${row.workspaceName.padEnd(18)}  ${row.status.padEnd(7)}  ${String(pct).padStart(3)}%  ${row.title}`
    );
  }
};

const normalizePrompt = (promptParts: string[]): string | undefined => {
  const prompt = promptParts.join(" ").trim();
  return prompt.length > 0 ? prompt : undefined;
};

const collectRepeatedOption = (value: string, previous: string[] = []): string[] => [
  ...previous,
  value
];

const runTask = async (promptParts: string[], options: RunOptions): Promise<number> => {
  const daemon = await ensureDaemon();
  const plugins = await createPluginRuntime(daemon);
  const workspace = detectWorkspace(process.cwd());

  await daemon.call("registerWorkspace", {
    workspaceId: workspace.workspaceId,
    workspacePath: workspace.workspacePath,
    workspaceName: workspace.workspaceName
  });

  const profile = loadProfile();
  const mode = options.mode ?? profile?.mode ?? "plan";
  const yolo = options.yolo ?? profile?.yolo ?? false;
  const model = options.model ?? profile?.model;
  const reasoningEffort = options.reasoningEffort ?? profile?.reasoningEffort;
  const shouldAutoReflow = options.reflow ?? profile?.reflowAuto ?? false;

  let sessionId = options.session;
  if (!sessionId) {
    const title = normalizePrompt(promptParts) ?? "Interactive task";
    const session = await daemon.call<{ id: string }>("startSession", {
      workspaceId: workspace.workspaceId,
      title
    });
    sessionId = session.id;
    await plugins.onSessionStart({
      workspacePath: workspace.workspacePath,
      sessionId: session.id,
      timestamp: Date.now()
    });
  }

  if (options.dashboard || profile?.dashboardAutoOpen) {
    try {
      const dashboard = await startDashboard();
      console.log(`Dashboard: ${dashboard.url}`);
    } catch (error) {
      console.error(`Failed to start dashboard: ${String(error)}`);
    }
  }

  const result = await runCline({
    workspacePath: workspace.workspacePath,
    prompt: normalizePrompt(promptParts),
    mode,
    yolo,
    model,
    reasoningEffort,
    thinkingTokens: options.thinking ? Number(options.thinking) : undefined,
    timeoutSec: options.timeout ? Number(options.timeout) : undefined,
    beforeCommand: async (command, args) => {
      await plugins.onBeforeCommand(command, args);
    }
  });

  const session = await daemon.call<{
    id: string;
    tokenUsed: number;
    tokenLimit: number;
    title: string;
  } | null>("getSession", { sessionId });

  const increment = result.newTasks.reduce(
    (sum, task) => sum + (task.tokensIn || 0) + (task.tokensOut || 0),
    0
  );

  if (session) {
    const newTokenUsed = session.tokenUsed + increment;
    await daemon.call("updateSessionToken", {
      sessionId: session.id,
      tokenUsed: newTokenUsed
    });

    if (result.latestTask) {
      await daemon.call("appendEvent", {
        sessionId: session.id,
        ts: Date.now(),
        kind: "cline_task",
        payload: {
          taskId: result.latestTask.id,
          task: result.latestTask.task,
          tokensIn: result.latestTask.tokensIn,
          tokensOut: result.latestTask.tokensOut,
          totalCost: result.latestTask.totalCost
        }
      });
    }

    if (shouldBranchSession(newTokenUsed, true)) {
      const summary =
        result.latestTask?.task ?? normalizePrompt(promptParts) ?? "Auto-branch due to token budget";
      const branch = await daemon.call<{ id: string }>("branchSession", {
        parentSessionId: session.id,
        title: `${session.title} (branch)`,
        summary: `${branchReason(newTokenUsed)}\n\nCarry-over summary: ${summary}`
      });
      console.log(`Created branch session: ${branch.id}`);
      await plugins.onSessionBranch(
        {
          workspacePath: workspace.workspacePath,
          sessionId: session.id,
          timestamp: Date.now()
        },
        branch.id
      );
    }

    await daemon.call("touchSession", { sessionId: session.id, status: "paused" });
  }

  await daemon.call("snapshot");

  if (shouldAutoReflow) {
    const sessions = await daemon.call<Array<{ status: string }>>("listSessions", { limit: 6 });
    const activeCount = sessions.filter((row) => row.status === "active").length;
    const reflow = reflowCurrentTmuxWindow(Math.max(1, activeCount));
    if (reflow.applied) {
      console.log(`Layout: ${reflow.reason}`);
    }
  }

  return result.exitCode;
};

const openUrl = (url: string): void => {
  spawn("xdg-open", [url], {
    detached: true,
    stdio: "ignore"
  }).unref();
};

const printTmuxGuide = (): void => {
  const lines = [
    "Tmux quick start for Clinex:",
    "1) Start/attach: clinex tmux start",
    "2) Add pane (no keybindings): clinex tmux split",
    "3) Focus next pane (no keybindings): clinex tmux next",
    "4) List panes: clinex tmux panes",
    "5) Detach current tmux client: clinex tmux detach",
    "6) Re-attach later: tmux attach -t dev",
    "",
    "Recommended Clinex workflow:",
    "- One-command setup: clinex start --pause-all",
    "- Tri-repo setup: clinex start --preset tri-repo --repo <path-a> --repo <path-b> --repo <path-c>",
    "- Tri-repo + dashboard: clinex start --preset tri-repo --open-dashboard --pause-all",
    "- Start first task: clinex \"hello\"",
    "- Create more tasks: clinex \"task B\" / clinex \"task C\"",
    "- List sessions: clinex sessions",
    "- Reflow layout manually: clinex sessions --reflow",
    "- Dispatch one thread to next pane: clinex attach <session-id> --pane next \"continue\"",
    "- Continue one session in pane: clinex attach <session-id> \"continue\""
  ];

  for (const line of lines) {
    console.log(line);
  }
};

const ensureInsideTmux = (): boolean => {
  if (process.env.TMUX) {
    return true;
  }

  console.log("Not inside tmux yet. Use: clinex tmux start");
  return false;
};

const printStartNextSteps = (): void => {
  console.log("Next steps:");
  console.log("- Create task: clinex \"task A\"");
  console.log("- Create another: clinex \"task B\"");
  console.log("- List sessions: clinex sessions");
  console.log("- Continue one: clinex attach <session-id> \"continue\"");
  console.log("- Switch to next pane: clinex attach <session-id> --pane next \"continue\"");
  console.log("- Reflow later: clinex sessions --reflow");
};

const shellQuote = (input: string): string => `'${input.replace(/'/g, `'\\''`)}'`;

const resolveAttachPaneId = (pane: string): { paneId: string; currentPaneId: string | null } => {
  const panes = tmuxListPanes();
  if (panes.length === 0) {
    throw new Error("failed to resolve tmux panes");
  }

  const currentPaneId = tmuxCurrentPaneId();
  const normalized = pane.trim();
  if (normalized === "next") {
    if (!currentPaneId) {
      return { paneId: panes[0] as string, currentPaneId };
    }

    const index = panes.indexOf(currentPaneId);
    if (index < 0) {
      return { paneId: panes[0] as string, currentPaneId };
    }

    return { paneId: panes[(index + 1) % panes.length] as string, currentPaneId };
  }

  if (normalized.startsWith("%")) {
    if (!panes.includes(normalized)) {
      throw new Error(`pane '${pane}' not found in current window (${panes.join(", ")})`);
    }
    return { paneId: normalized, currentPaneId };
  }

  const paneNumber = Number(normalized);
  if (!Number.isInteger(paneNumber) || paneNumber < 1 || paneNumber > panes.length) {
    throw new Error(
      `invalid pane '${pane}'. use 1-${panes.length}, a pane id like %3, or 'next'`
    );
  }

  return { paneId: panes[paneNumber - 1] as string, currentPaneId };
};

const buildAttachCommand = (
  sessionId: string,
  promptParts: string[],
  options: Pick<AttachOptions, "mode" | "yolo">
): string => {
  let command = `clinex attach ${shellQuote(sessionId)}`;
  if (options.mode) {
    command += ` --mode ${options.mode}`;
  }
  if (options.yolo) {
    command += " --yolo";
  }

  const prompt = normalizePrompt(promptParts);
  if (prompt) {
    command += ` ${shellQuote(prompt)}`;
  }

  return command;
};

const TRI_REPO_COUNT = 3;

interface TriRepoPlanItem {
  index: number;
  label: string;
  path: string;
  paneId?: string;
  workspaceId?: string;
  sessionId?: string;
}

const resolveTriRepoPaths = (workspacePath: string, options: StartOptions): string[] => {
  const fallback = resolve(workspacePath);
  const requested = (options.repo ?? []).slice(0, TRI_REPO_COUNT).map((entry) => resolve(entry));

  const paths: string[] = [];
  for (let index = 0; index < TRI_REPO_COUNT; index += 1) {
    const candidate = requested[index] ?? fallback;
    paths.push(existsSync(candidate) ? candidate : fallback);
  }

  return paths;
};

const buildTriRepoPlan = (paths: string[]): TriRepoPlanItem[] =>
  paths.map((path, index) => ({
    index,
    label: `repo-${index + 1}`,
    path
  }));

const spawnDetachedSelf = (args: string[]): void => {
  const selfScript = process.argv[1];
  if (selfScript && selfScript.length > 0) {
    spawn(process.execPath, [selfScript, ...args], {
      detached: true,
      stdio: "ignore"
    }).unref();
    return;
  }

  spawn("clinex", args, {
    detached: true,
    stdio: "ignore"
  }).unref();
};

const applyTriRepoPresetToPanes = (plan: TriRepoPlanItem[], prefillAttach = true): void => {
  for (const item of plan) {
    if (!item.paneId) {
      continue;
    }

    const boot = `cd ${shellQuote(item.path)} && clear && echo "[clinex] ${item.label} ready: $(pwd)"`;
    tmuxSendKeys(item.paneId, boot);

    if (prefillAttach && item.sessionId) {
      const attachCmd = `clinex attach ${item.sessionId}`;
      tmuxSendKeys(item.paneId, attachCmd, false);
    }
  }

  console.log("Applied preset tri-repo:");
  for (const item of plan) {
    const sessionPart = item.sessionId ? ` session=${item.sessionId}` : "";
    console.log(`- ${item.label.padEnd(14)} -> ${item.path}${sessionPart}`);
  }
};

const prepareTriRepoPlan = async (
  daemon: Awaited<ReturnType<typeof ensureDaemon>>,
  plugins: PluginRuntime,
  workspacePath: string,
  options: StartOptions
): Promise<TriRepoPlanItem[]> => {
  const paths = resolveTriRepoPaths(workspacePath, options);
  const plan = buildTriRepoPlan(paths);
  const existingSessions = await daemon.call<Array<{
    id: string;
    workspacePath: string;
    title: string;
  }>>("listSessions", { limit: 500 });

  const shouldSeed = options.seedSessions !== false;

  for (const item of plan) {
    const detected = detectWorkspace(item.path);
    await daemon.call("registerWorkspace", {
      workspaceId: detected.workspaceId,
      workspacePath: detected.workspacePath,
      workspaceName: detected.workspaceName
    });
    item.workspaceId = detected.workspaceId;
    item.path = detected.workspacePath;
    item.label = detected.workspaceName || basename(detected.workspacePath) || `repo-${item.index + 1}`;

    if (!shouldSeed) {
      continue;
    }

    const existing = existingSessions.find((row) => row.workspacePath === detected.workspacePath);
    if (existing) {
      item.sessionId = existing.id;
      continue;
    }

    const created = await daemon.call<{ id: string }>("startSession", {
      workspaceId: detected.workspaceId,
      title: `${item.label} bootstrap`
    });
    item.sessionId = created.id;
    await plugins.onSessionStart({
      workspacePath: detected.workspacePath,
      sessionId: created.id,
      timestamp: Date.now()
    });
    await daemon.call("touchSession", { sessionId: created.id, status: "paused" });
  }

  return plan;
};

const startBeginnerWorkspace = async (options: StartOptions): Promise<void> => {
  const daemon = await ensureDaemon();
  const plugins = await createPluginRuntime(daemon);
  const workspace = detectWorkspace(process.cwd());
  const preset = (options.preset ?? "").trim().toLowerCase();
  if (preset && preset !== "tri-repo") {
    throw new Error(`unsupported preset '${options.preset}'. supported presets: tri-repo`);
  }
  let paneCount = Math.max(1, Math.min(6, Number(options.panes) || 3));
  if (preset === "tri-repo") {
    paneCount = Math.max(paneCount, 3);
  }

  await daemon.call("registerWorkspace", {
    workspaceId: workspace.workspaceId,
    workspacePath: workspace.workspacePath,
    workspaceName: workspace.workspaceName
  });

  if (options.pauseAll) {
    const paused = await daemon.call<{ paused: number }>("sessions.pauseActive");
    console.log(`Paused ${paused.paused} active session(s).`);
  }

  const triRepoPlan =
    preset === "tri-repo" ? await prepareTriRepoPlan(daemon, plugins, workspace.workspacePath, options) : null;

  if (options.openDashboard) {
    spawnDetachedSelf(["dashboard", "--open"]);
    console.log("Started dashboard in background.");
  }

  if (process.env.TMUX) {
    const layout = applyTmuxLayout({
      paneCount,
      cwd: workspace.workspacePath
    });
    console.log(layout.reason);
    if (triRepoPlan) {
      const paneIds = tmuxListPanes();
      for (let i = 0; i < triRepoPlan.length; i += 1) {
        const item = triRepoPlan[i];
        if (item) {
          item.paneId = paneIds[i];
        }
      }
      applyTriRepoPresetToPanes(triRepoPlan, options.prefillAttach !== false);
    }
    printStartNextSteps();
    return;
  }

  const sessionName = options.tmuxSession || "dev";
  const existed = tmuxHasSession(sessionName);
  if (!existed) {
    const created = tmuxCreateDetachedSession(sessionName, workspace.workspacePath);
    if (!created) {
      throw new Error(`failed to create tmux session '${sessionName}'`);
    }
  }

  const targetWindow = `${sessionName}:0`;
  const layout = applyTmuxLayout({
    paneCount,
    target: targetWindow,
    cwd: workspace.workspacePath
  });

  console.log(layout.reason);
  if (triRepoPlan) {
    const paneIds = tmuxListPanes(targetWindow);
    for (let i = 0; i < triRepoPlan.length; i += 1) {
      const item = triRepoPlan[i];
      if (item) {
        item.paneId = paneIds[i];
      }
    }
    applyTriRepoPresetToPanes(triRepoPlan, options.prefillAttach !== false);
  }

  if (options.attach === false) {
    console.log(`Prepared tmux session '${sessionName}'.`);
    console.log(`Attach with: tmux attach -t ${sessionName}`);
    printStartNextSteps();
    return;
  }

  const attached = tmuxAttachSession(sessionName);
  if (!attached) {
    throw new Error(`failed to attach tmux session '${sessionName}'`);
  }
};

const program = new Command();
program
  .name("clinex")
  .description("Codex-like Linux workflow on top of Cline CLI")
  .version("0.1.0");

program
  .command("start")
  .description("One-command beginner setup: tmux + pane layout + workspace registration")
  .option("--tmux-session <name>", "tmux session name", "dev")
  .option("--panes <number>", "target pane count (1-6)", "3")
  .option("--preset <name>", "starter preset (supported: tri-repo)")
  .option(
    "--repo <path>",
    "repo path for tri-repo preset (repeat up to 3 times)",
    collectRepeatedOption,
    []
  )
  .option("--no-seed-sessions", "do not create/reuse starter sessions for tri-repo")
  .option("--no-prefill-attach", "do not prefill attach command in each pane")
  .option("--open-dashboard", "start local dashboard in background")
  .option("--pause-all", "mark all active sessions as paused before setup")
  .option("--no-attach", "prepare tmux session but do not attach")
  .action(async (options: StartOptions) => {
    await startBeginnerWorkspace(options);
  });

program
  .command("run [prompt...]")
  .description("Run a task with workspace/session orchestration")
  .option("--mode <mode>", "plan or act")
  .option("--model <model>")
  .option("-y, --yolo", "enable yolo mode")
  .option("--reasoning-effort <effort>", "none|low|medium|high|xhigh")
  .option("--thinking <tokens>", "thinking token budget")
  .option("-t, --timeout <seconds>", "timeout in seconds")
  .option("-s, --session <id>", "attach run output to existing session")
  .option("--dashboard", "start local dashboard")
  .option("--reflow", "apply tmux layout after this task")
  .action(async (promptParts: string[] = [], options: RunOptions) => {
    const exitCode = await runTask(promptParts, options);
    process.exitCode = exitCode;
  });

program
  .command("sessions")
  .description("List known sessions")
  .option("-l, --limit <number>", "result limit", "20")
  .option("--json", "emit json")
  .option("--reflow", "apply tmux layout now")
  .option("--pause-all", "mark all active sessions as paused before listing")
  .action(async (options: { limit: string; json?: boolean; reflow?: boolean; pauseAll?: boolean }) => {
    const daemon = await ensureDaemon();
    if (options.pauseAll) {
      const paused = await daemon.call<{ paused: number }>("sessions.pauseActive");
      console.log(`Paused ${paused.paused} active session(s).`);
    }
    const rows = await daemon.call<
      Array<{
        id: string;
        workspaceName: string;
        status: string;
        tokenUsed: number;
        tokenLimit: number;
        title: string;
      }>
    >("listSessions", { limit: Number(options.limit) });

    if (options.json) {
      console.log(JSON.stringify(rows, null, 2));
    } else {
      printSessionRows(rows);
    }

    if (options.reflow) {
      const activeCount = rows.filter((row) => row.status === "active").length;
      const result = reflowCurrentTmuxWindow(Math.max(activeCount, 1));
      console.log(result.reason);
    }
  });

program
  .command("attach <sessionId> [prompt...]")
  .description("Attach to a session and optionally run a prompt")
  .option("--mode <mode>", "plan or act")
  .option("--yolo", "enable yolo")
  .option("--pane <target>", "run attach in another tmux pane (1..N, %pane-id, or next)")
  .action(
    async (
      sessionId: string,
      promptParts: string[] = [],
      options: AttachOptions
    ) => {
      const daemon = await ensureDaemon();
      const plugins = await createPluginRuntime(daemon);
      const rows = await daemon.call<
        Array<{ id: string; workspacePath: string; title: string }>
      >("listSessions", { limit: 200 });
      const session = rows.find((row) => row.id === sessionId);

      if (!session) {
        throw new Error(`session '${sessionId}' not found`);
      }

      if (options.pane) {
        if (!process.env.TMUX) {
          throw new Error("`--pane` requires running inside tmux");
        }
        const { paneId, currentPaneId } = resolveAttachPaneId(options.pane);
        if (currentPaneId && paneId === currentPaneId) {
          throw new Error(
            "target pane resolves to current pane. choose another pane or run attach without --pane"
          );
        }

        const command = buildAttachCommand(sessionId, promptParts, options);
        const sent = tmuxSendKeys(paneId, command);
        if (!sent) {
          throw new Error(`failed to send attach command to pane ${paneId}`);
        }

        console.log(`Dispatched to pane ${paneId}: ${command}`);
        return;
      }

      await daemon.call("touchSession", { sessionId, status: "active" });

      if (promptParts.length === 0) {
        console.log(`Attached to session ${sessionId} (${session.title})`);
        return;
      }

      const result = await runCline({
        workspacePath: session.workspacePath,
        prompt: normalizePrompt(promptParts),
        mode: options.mode ?? "plan",
        yolo: options.yolo,
        beforeCommand: async (command, args) => {
          await plugins.onBeforeCommand(command, args);
        }
      });

      const latest = result.latestTask;
      if (latest) {
        await daemon.call("appendEvent", {
          sessionId,
          ts: Date.now(),
          kind: "cline_task",
          payload: latest
        });
      }

      await daemon.call("touchSession", { sessionId, status: "paused" });

      process.exitCode = result.exitCode;
    }
  );

program
  .command("dashboard")
  .description("Start local web dashboard")
  .option("--open", "open browser")
  .option("--port <number>", "preferred port", "7777")
  .action(async (options: { open?: boolean; port: string }) => {
    const paths = getClinexPaths();
    ensureClinexDirs(paths);

    await ensureDaemon();
    const handle = await startDashboard({ preferredPort: Number(options.port) });
    console.log(`Dashboard running at ${handle.url}`);

    if (options.open) {
      openUrl(handle.url);
      console.log("Opened in browser.");
    }
  });

const tmux = program.command("tmux").description("tmux helpers for beginners");

tmux
  .command("guide")
  .description("Show beginner tmux + clinex workflow")
  .action(() => {
    printTmuxGuide();
  });

tmux
  .command("start [name]")
  .description("Start or attach tmux session (default: dev)")
  .action((name = "dev") => {
    const tmuxCheck = checkCommand("tmux", ["-V"]);
    if (!tmuxCheck.ok) {
      throw new Error("tmux is not installed. Install tmux first.");
    }

    if (process.env.TMUX) {
      console.log("Already inside tmux.");
      return;
    }

    if (!tmuxHasSession(name)) {
      const created = tmuxCreateDetachedSession(name, process.cwd());
      if (!created) {
        throw new Error(`failed to create tmux session '${name}'`);
      }
    }

    const attached = tmuxAttachSession(name);
    if (!attached) {
      throw new Error(`failed to attach tmux session '${name}'`);
    }
  });

tmux
  .command("layout")
  .description("Apply pane layout using target/active session count")
  .option("--sessions <number>", "target session count", "2")
  .option("--from-active", "use active session count from daemon")
  .action(async (options: { sessions: string; fromActive?: boolean }) => {
    if (!ensureInsideTmux()) {
      return;
    }

    let count = Math.max(1, Number(options.sessions) || 1);
    if (options.fromActive) {
      const daemon = await ensureDaemon();
      const rows = await daemon.call<Array<{ status: string }>>("listSessions", { limit: 6 });
      count = Math.max(1, rows.filter((row) => row.status === "active").length);
    }

    const result = reflowCurrentTmuxWindow(count);
    console.log(result.reason);
  });

tmux
  .command("panes")
  .description("List panes in current window")
  .action(() => {
    if (!ensureInsideTmux()) {
      return;
    }

    const panes = tmuxListPanes();
    const currentPane = tmuxCurrentPaneId();
    if (panes.length === 0) {
      console.log("No panes found.");
      return;
    }

    for (let index = 0; index < panes.length; index += 1) {
      const paneId = panes[index] as string;
      const currentTag = paneId === currentPane ? " (current)" : "";
      console.log(`${index + 1}. ${paneId}${currentTag}`);
    }
  });

tmux
  .command("next")
  .description("Focus next pane in current window (no tmux keybindings)")
  .action(() => {
    if (!ensureInsideTmux()) {
      return;
    }

    const panes = tmuxListPanes();
    if (panes.length <= 1) {
      console.log("Only one pane in current window.");
      return;
    }

    const currentPane = tmuxCurrentPaneId();
    const currentIndex = currentPane ? panes.indexOf(currentPane) : -1;
    const nextPane = panes[(currentIndex + 1 + panes.length) % panes.length] as string;
    const selected = tmuxSelectPane(nextPane);
    if (!selected) {
      throw new Error(`failed to focus pane ${nextPane}`);
    }

    console.log(`Focused pane ${nextPane}.`);
  });

tmux
  .command("detach")
  .description("Detach current tmux client")
  .action(() => {
    if (!ensureInsideTmux()) {
      return;
    }

    const detached = tmuxDetachClient();
    if (!detached) {
      throw new Error("failed to detach tmux client");
    }
  });

tmux
  .command("split")
  .description("Add one pane and rebalance layout (max 6 panes)")
  .action(() => {
    if (!ensureInsideTmux()) {
      return;
    }

    const currentCount = tmuxListPanes().length;
    const targetCount = Math.min(6, Math.max(1, currentCount + 1));
    if (targetCount === currentCount) {
      console.log("Already at max pane count (6).");
      return;
    }

    const result = applyTmuxLayout({
      paneCount: targetCount,
      cwd: process.cwd()
    });
    console.log(result.reason);
  });

const config = program.command("config").description("Manage runtime profiles");

config
  .command("save <name>")
  .description("Save current runtime settings as profile")
  .option("--model <model>")
  .option("--mode <mode>")
  .option("--reasoning-effort <effort>")
  .option("--yolo", "enable yolo by default")
  .option("--dashboard-auto-open", "auto-start dashboard")
  .option("--reflow-auto", "auto-apply tmux reflow after every run")
  .action(async (name: string, options: Record<string, unknown>) => {
    const profile = {
      model: options.model as string | undefined,
      mode: options.mode as "plan" | "act" | undefined,
      reasoningEffort: options.reasoningEffort as
        | "none"
        | "low"
        | "medium"
        | "high"
        | "xhigh"
        | undefined,
      yolo: Boolean(options.yolo),
      dashboardAutoOpen: Boolean(options.dashboardAutoOpen),
      reflowAuto: Boolean(options.reflowAuto)
    };

    saveProfile(name, profile);

    const daemon = await ensureDaemon();
    await daemon.call("profile.save", { name, data: profile });

    console.log(`Saved profile '${name}'.`);
  });

config
  .command("load <name>")
  .description("Set active profile")
  .action(async (name: string) => {
    setActiveProfile(name);
    console.log(`Active profile: ${name}`);
  });

config
  .command("list")
  .description("List known profiles")
  .action(async () => {
    const local = loadConfig();
    const daemon = await ensureDaemon();
    const remote = await daemon.call<Array<{ name: string; updatedAt: number }>>("profile.list");

    console.log(`Active: ${local.activeProfile ?? "(none)"}`);
    const names = new Set<string>([
      ...Object.keys(local.profiles),
      ...remote.map((entry) => entry.name)
    ]);

    if (names.size === 0) {
      console.log("No profiles found.");
      return;
    }

    for (const name of [...names].sort()) {
      console.log(`- ${name}`);
    }
  });

program
  .command("doctor")
  .description("Check local runtime compatibility")
  .action(async () => {
    const paths = getClinexPaths();
    ensureClinexDirs(paths);

    const cline = checkCommand("cline");
    const tmux = checkCommand("tmux", ["-V"]);
    const compat = checkClineCompatibility(cline.version);

    console.log(`cline: ${cline.path ?? "missing"}`);
    console.log(`cline version: ${cline.version ?? "unknown"}`);
    console.log(`cline compatibility: ${compat.message}`);
    console.log(`tmux: ${tmux.path ?? "missing"}`);
    console.log(`tmux version: ${tmux.version ?? "unknown"}`);
    console.log(`socket path: ${paths.socketPath}`);
    console.log(`db path: ${paths.dbPath}`);

    try {
      const daemon = await ensureDaemon();
      const ping = await daemon.call<{ ts: number }>("ping");
      console.log(`daemon: healthy (${new Date(ping.ts).toISOString()})`);
    } catch (error) {
      console.log(`daemon: unhealthy (${String(error)})`);
    }
  });

const plugins = program.command("plugins").description("Manage plugins");

plugins
  .command("register <name> <entrypoint>")
  .description("Register plugin entrypoint")
  .action(async (name: string, entrypoint: string) => {
    const daemon = await ensureDaemon();
    const normalizedEntrypoint =
      entrypoint.startsWith("file://") ? entrypoint : resolve(entrypoint);
    await daemon.call("plugin.register", { name, entrypoint: normalizedEntrypoint, enabled: true });
    console.log(`Registered plugin '${name}' -> ${normalizedEntrypoint}`);
  });

plugins
  .command("list")
  .description("List plugins")
  .action(async () => {
    const daemon = await ensureDaemon();
    const rows = await daemon.call<Array<{ name: string; entrypoint: string; enabled: boolean }>>(
      "plugin.list"
    );

    if (!rows.length) {
      console.log("No plugins registered.");
      return;
    }

    for (const row of rows) {
      console.log(`${row.enabled ? "[on] " : "[off]"} ${row.name} -> ${row.entrypoint}`);
    }
  });

plugins
  .command("enable <name>")
  .description("Enable plugin")
  .action(async (name: string) => {
    const daemon = await ensureDaemon();
    await daemon.call("plugin.enable", { name, enabled: true });
    console.log(`Enabled plugin '${name}'.`);
  });

plugins
  .command("disable <name>")
  .description("Disable plugin")
  .action(async (name: string) => {
    const daemon = await ensureDaemon();
    await daemon.call("plugin.enable", { name, enabled: false });
    console.log(`Disabled plugin '${name}'.`);
  });

program
  .command("metrics")
  .description("Sync and display local usage metrics")
  .option("--limit <number>", "row limit", "30")
  .action(async (options: { limit: string }) => {
    const daemon = await ensureDaemon();
    const sync = await daemon.call<{ ingestedTasks: number; usageRows: number }>(
      "metrics.syncClineHistory"
    );
    const rows = await daemon.call<
      Array<{ day: string; workspacePath: string; tokensIn: number; tokensOut: number; cost: number }>
    >("metrics.list", { limit: Number(options.limit) });

    console.log(`Ingested ${sync.ingestedTasks} tasks into ${sync.usageRows} usage rows.`);
    for (const row of rows) {
      console.log(
        `${row.day}  ${row.workspacePath}  tokens=${row.tokensIn + row.tokensOut}  cost=$${row.cost.toFixed(4)}`
      );
    }
  });

program
  .argument("[prompt...]", "run without subcommand")
  .action(async (promptParts: string[] = []) => {
    if (promptParts.length === 0) {
      program.help();
      return;
    }

    const exitCode = await runTask(promptParts, {});
    process.exitCode = exitCode;
  });

program.parseAsync(process.argv).catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
