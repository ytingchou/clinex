import { spawnSync } from "node:child_process";
import { chooseLayout, getTerminalSize, type LayoutPlan } from "@clinex/core";

const runTmux = (args: string[]): boolean => {
  const result = spawnSync("tmux", args, { stdio: "ignore" });
  return result.status === 0;
};

const tmuxOutput = (args: string[]): string | null => {
  const result = spawnSync("tmux", args, { encoding: "utf8" });
  if (result.status !== 0) {
    return null;
  }

  return result.stdout.trim();
};

const tmuxOutputLines = (args: string[]): string[] => {
  const output = tmuxOutput(args);
  if (!output) {
    return [];
  }

  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
};

const layoutTemplateForPaneCount = (paneCount: number): LayoutPlan["template"] => {
  if (paneCount <= 1) {
    return "single";
  }

  if (paneCount === 2) {
    return "two-pane";
  }

  if (paneCount === 3) {
    return "three-pane";
  }

  if (paneCount <= 4) {
    return "grid-2x2";
  }

  return "grid-2x3";
};

export const tmuxAvailable = (): boolean => {
  const check = spawnSync("bash", ["-lc", "command -v tmux"], { stdio: "ignore" });
  return check.status === 0;
};

const desiredPaneCount = (template: LayoutPlan["template"]): number => {
  switch (template) {
    case "single":
      return 1;
    case "two-pane":
      return 2;
    case "three-pane":
      return 3;
    case "grid-2x2":
      return 4;
    case "grid-2x3":
      return 6;
    default:
      return 1;
  }
};

export const reflowCurrentTmuxWindow = (
  sessionCount: number
): { applied: boolean; layout: LayoutPlan; reason: string } => {
  const layout = chooseLayout({
    sessionCount,
    ...getTerminalSize(),
    tmuxAvailable: tmuxAvailable()
  });

  if (layout.mode !== "tmux") {
    return {
      applied: false,
      layout,
      reason: layout.reason
    };
  }

  if (!process.env.TMUX) {
    return {
      applied: false,
      layout,
      reason: "tmux is installed but current shell is not inside a tmux session"
    };
  }

  const paneCountRaw = tmuxOutput(["display-message", "-p", "#{window_panes}"]);
  const paneCount = paneCountRaw ? Number(paneCountRaw) : 1;
  const targetPanes = desiredPaneCount(layout.template);

  if (Number.isFinite(paneCount) && paneCount < targetPanes) {
    for (let i = paneCount; i < targetPanes; i += 1) {
      runTmux(["split-window", "-h"]);
    }
  }

  switch (layout.template) {
    case "single":
      runTmux(["select-layout", "even-horizontal"]);
      break;
    case "two-pane":
      runTmux(["select-layout", "even-horizontal"]);
      break;
    case "three-pane":
      runTmux(["select-layout", "main-vertical"]);
      break;
    case "grid-2x2":
      runTmux(["select-layout", "tiled"]);
      break;
    case "grid-2x3":
      runTmux(["select-layout", "tiled"]);
      break;
  }

  return {
    applied: true,
    layout,
    reason: `applied ${layout.template} layout`
  };
};

export const tmuxHasSession = (name: string): boolean => runTmux(["has-session", "-t", name]);

export const tmuxCreateDetachedSession = (name: string, cwd: string): boolean =>
  runTmux(["new-session", "-d", "-s", name, "-c", cwd]);

export const tmuxAttachSession = (name: string): boolean =>
  spawnSync("tmux", ["attach-session", "-t", name], { stdio: "inherit" }).status === 0;

export const tmuxDetachClient = (): boolean => runTmux(["detach-client"]);

export const tmuxListPanes = (target?: string): string[] => {
  const args = ["list-panes", "-F", "#{pane_id}"];
  if (target) {
    args.push("-t", target);
  }
  return tmuxOutputLines(args);
};

export const tmuxCurrentPaneId = (): string | null => {
  const paneId = tmuxOutput(["display-message", "-p", "#{pane_id}"]);
  if (!paneId || paneId.length === 0) {
    return null;
  }

  return paneId;
};

export const tmuxSelectPane = (paneId: string): boolean =>
  runTmux(["select-pane", "-t", paneId]);

export const tmuxSendKeys = (paneId: string, command: string, withEnter = true): boolean => {
  const sent = runTmux(["send-keys", "-t", paneId, command]);
  if (!sent || !withEnter) {
    return sent;
  }

  return runTmux(["send-keys", "-t", paneId, "C-m"]);
};

export interface ApplyTmuxLayoutInput {
  paneCount: number;
  target?: string;
  cwd?: string;
}

export const applyTmuxLayout = (
  input: ApplyTmuxLayoutInput
): { applied: boolean; template: LayoutPlan["template"]; reason: string } => {
  if (!tmuxAvailable()) {
    return {
      applied: false,
      template: "single",
      reason: "tmux not available"
    };
  }

  const targetPanes = Math.max(1, Math.min(6, Math.floor(input.paneCount)));
  const template = layoutTemplateForPaneCount(targetPanes);
  const paneArgs = ["display-message", "-p"];
  if (input.target) {
    paneArgs.push("-t", input.target);
  }
  paneArgs.push("#{window_panes}");

  const paneCountRaw = tmuxOutput(paneArgs);
  const currentPanes = paneCountRaw ? Number(paneCountRaw) : 1;
  if (!Number.isFinite(currentPanes)) {
    return {
      applied: false,
      template,
      reason: "failed to read current tmux pane count"
    };
  }

  for (let i = currentPanes; i < targetPanes; i += 1) {
    const splitArgs = ["split-window"];
    if (input.target) {
      splitArgs.push("-t", input.target);
    }
    splitArgs.push("-h");
    if (input.cwd) {
      splitArgs.push("-c", input.cwd);
    }
    runTmux(splitArgs);
  }

  const layoutArgs = ["select-layout"];
  if (input.target) {
    layoutArgs.push("-t", input.target);
  }
  switch (template) {
    case "single":
      layoutArgs.push("even-horizontal");
      break;
    case "two-pane":
      layoutArgs.push("even-horizontal");
      break;
    case "three-pane":
      layoutArgs.push("main-vertical");
      break;
    case "grid-2x2":
      layoutArgs.push("tiled");
      break;
    case "grid-2x3":
      layoutArgs.push("tiled");
      break;
  }
  runTmux(layoutArgs);

  return {
    applied: true,
    template,
    reason: `applied ${template} layout`
  };
};
