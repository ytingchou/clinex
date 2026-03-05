import type { LayoutInput, LayoutPlan } from "./types.js";

export const chooseLayout = (input: LayoutInput): LayoutPlan => {
  if (!input.tmuxAvailable) {
    return {
      mode: "single",
      template: "single",
      reason: "tmux not available; falling back to single-pane TUI"
    };
  }

  if (input.sessionCount <= 1) {
    return {
      mode: "tmux",
      template: "single",
      reason: "single active session"
    };
  }

  if (input.sessionCount === 2) {
    return {
      mode: "tmux",
      template: "two-pane",
      reason: "two active sessions"
    };
  }

  if (input.sessionCount === 3) {
    return {
      mode: "tmux",
      template: "three-pane",
      reason: "three active sessions"
    };
  }

  if (input.sessionCount <= 4) {
    return {
      mode: "tmux",
      template: "grid-2x2",
      reason: "four active sessions"
    };
  }

  return {
    mode: "tmux",
    template: "grid-2x3",
    reason: "five or six active sessions"
  };
};

export const getTerminalSize = (): { columns: number; rows: number } => ({
  columns: process.stdout.columns ?? 120,
  rows: process.stdout.rows ?? 30
});
