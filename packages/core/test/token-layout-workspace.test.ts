import assert from "node:assert/strict";
import test from "node:test";
import {
  chooseLayout,
  detectWorkspace,
  getTokenSnapshot,
  shouldBranchSession
} from "../src/index.js";

test("token snapshot and branch trigger at 85% boundary", () => {
  const snap = getTokenSnapshot(108_800);
  assert.equal(snap.limit, 128_000);
  assert.equal(Math.round(snap.ratio * 100), 85);
  assert.equal(shouldBranchSession(108_800, true), true);
  assert.equal(shouldBranchSession(108_799, true), false);
  assert.equal(shouldBranchSession(120_000, false), false);
});

test("layout chooses tmux grid for 5 sessions", () => {
  const plan = chooseLayout({
    sessionCount: 5,
    columns: 160,
    rows: 48,
    tmuxAvailable: true
  });

  assert.equal(plan.mode, "tmux");
  assert.equal(plan.template, "grid-2x3");
});

test("layout falls back without tmux", () => {
  const plan = chooseLayout({
    sessionCount: 3,
    columns: 120,
    rows: 30,
    tmuxAvailable: false
  });

  assert.equal(plan.mode, "single");
  assert.equal(plan.template, "single");
});

test("workspace identity uses cwd path shape", () => {
  const detected = detectWorkspace(process.cwd());
  assert.ok(detected.workspacePath.length > 0);
  assert.ok(detected.workspaceId.length === 8);
  assert.ok(["git-root", "cwd"].includes(detected.source));
});
