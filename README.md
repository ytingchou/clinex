# Clinex

Clinex is a Linux-first wrapper around `cline` that provides a Codex-app-like workflow:
- zero-config startup
- workspace auto-detection from current terminal directory
- multi-session orchestration with a local daemon
- token rollover policy for 128k models (branch at 85% on task boundaries)
- tmux adaptive layout and local web dashboard
- optional profiles/config persistence and plugin registry

## Requirements

- Linux
- Node.js 24+
- `cline` installed and authenticated
- `tmux` (optional, for adaptive multi-pane layout)

## Install (from this repo)

```bash
npm install
npm run build
npm link -w @clinex/cli
```

## Cheat Sheet + Tutorials

- See [CLINEX_CHEATSHEET.md](./CLINEX_CHEATSHEET.md) for copy-paste command reference, scenario-based guides, and Codex App style workflows.

## Golden Sample Plugin

- See [examples/plugins/README.md](./examples/plugins/README.md) for a complete plugin example.
- Quick install:
  - `clinex plugins register session-journal ./examples/plugins/session-journal.plugin.mjs`

## Commands

```bash
clinex start --pause-all
clinex start --preset tri-repo --repo ~/work/repo-a --repo ~/work/repo-b --repo ~/work/repo-c
clinex start --preset tri-repo --open-dashboard --pause-all
clinex run "plan migration for checkout service"
clinex "quick task without subcommand"
clinex run "hello" --reflow
clinex sessions
clinex sessions --pause-all
clinex sessions --reflow
clinex attach <session-id> "continue with tests"
clinex attach <session-id> --pane next "continue with tests"
clinex tmux guide
clinex tmux start
clinex tmux split
clinex tmux next
clinex tmux panes
clinex tmux detach
clinex tmux layout --from-active
clinex dashboard --open
clinex config save default --mode plan --reasoning-effort medium --reflow-auto
clinex config list
clinex doctor
clinex metrics
clinex plugins register my-plugin /path/to/plugin.js
```

## Tmux Beginner Guide (Step by Step)

```bash
# 1) Start or attach tmux safely
clinex start --pause-all

# Optional: one-command tri-repo pane bootstrap
clinex start --preset tri-repo \
  --repo ~/work/repo-a \
  --repo ~/work/repo-b \
  --repo ~/work/repo-c \
  --pause-all

# 2) Show tmux shortcut cheat sheet
clinex tmux guide

# 2.1) No-keybinding pane control
clinex tmux split
clinex tmux panes
clinex tmux next

# 3) (tri-repo preset) each pane will prefill `clinex attach <session-id>`
# Just move to each pane and press Enter.

# 4) Example: run a task in pane A
clinex "hello"

# 5) While pane A is busy, use pane B for control commands
# (if pane B does not exist yet, create it with `clinex tmux split`)
clinex sessions

# 6) Continue target session (same pane or dispatch to another pane)
clinex attach <session-id> "continue"
clinex attach <session-id> --pane next "continue"

# 7) Apply pane layout only when you want
clinex sessions --reflow
# or
clinex tmux layout --from-active

# 8) Detach without keybindings
clinex tmux detach
```

Tips:
- If `clinex "hello"` is actively running in pane A, do not run `clinex sessions` in pane A. Use pane B.
- If you only have one busy pane, open another terminal and run:
  `tmux split-window -t dev:0 -h && tmux select-layout -t dev:0 tiled && tmux attach -t dev`
- If layout looks odd, run `clinex sessions --pause-all` then `clinex tmux layout --sessions 1`.
- Detach tmux without keybindings: `clinex tmux detach` (then re-attach with `tmux attach -t dev`).
- Use `clinex start --preset tri-repo --no-seed-sessions` if you only want pane layout without auto session mapping.

## Architecture

- `@clinex/core`: workspace detection, token policy, SQLite state, RPC client, compatibility checks
- `@clinex/daemon`: local Unix-socket RPC daemon (`clinexd`)
- `@clinex/cli`: user command surface (`clinex`)
- `@clinex/dashboard`: optional local web dashboard
- `@clinex/plugin-sdk`: plugin interfaces

## Storage

- Config: `~/.config/clinex/config.toml`
- Data: `~/.local/share/clinex/clinex.sqlite`
- State/socket: `~/.local/state/clinex/`

## Notes

- `clinex` preserves `cline` auth/secrets and does not copy API keys.
- Metrics/dashboard are local-only (no telemetry upload).
