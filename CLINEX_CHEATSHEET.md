# Clinex Cheat Sheet + Scenario Tutorials

This guide is a practical reference for day-to-day `clinex` usage.

## Quick Start (Copy/Paste)

```bash
# 1) Start workspace + tmux layout
clinex start --pause-all

# 2) Run first task (creates a session)
clinex "implement checkout retries"

# 3) If the task is still running, move to another pane first
# (or create one with `clinex tmux split`)

# 4) See sessions
clinex sessions

# 5) Continue one session
clinex attach <session-id> "continue"
```

## Command Cheat Sheet

### Core Task Flow

```bash
# Run task and auto-create session
clinex "task prompt"

# Explicit run form (same behavior)
clinex run "task prompt"

# Run with mode/model controls
clinex run "task prompt" --mode plan --model gpt-5 --reasoning-effort medium

# Attach to existing session and continue
clinex attach <session-id> "continue with tests"

# Dispatch attach into another pane directly (inside tmux)
clinex attach <session-id> --pane next "continue with tests"

# Attach without prompt (mark active only)
clinex attach <session-id>

# List sessions
clinex sessions

# If current pane is busy running `clinex "..."`, run this from another pane
clinex sessions

# List as JSON
clinex sessions --json
```

### Tmux + Layout

```bash
# Start/attach tmux session
clinex tmux start

# Add a pane without tmux keybindings
clinex tmux split

# Focus next pane without tmux keybindings
clinex tmux next

# Show pane numbers/ids
clinex tmux panes

# Detach without tmux keybindings
clinex tmux detach

# Beginner setup (creates pane layout)
clinex start --pause-all

# Tri-repo preset (generic, non-role-based)
clinex start --preset tri-repo \
  --repo ~/work/repo-a \
  --repo ~/work/repo-b \
  --repo ~/work/repo-c \
  --pause-all

# Reflow using active sessions
clinex tmux layout --from-active

# Reflow to an explicit target count
clinex tmux layout --sessions 4
```

### Dashboard, Health, Metrics

```bash
# Start dashboard (and open browser)
clinex dashboard --open

# Runtime checks (cline/tmux/daemon paths + status)
clinex doctor

# Sync and print local usage metrics
clinex metrics --limit 30
```

### Profiles

```bash
# Save profile
clinex config save default --mode plan --reasoning-effort medium --reflow-auto

# Activate profile
clinex config load default

# List profiles
clinex config list
```

### Plugins

```bash
# Register the golden sample plugin from this repo
clinex plugins register session-journal ./examples/plugins/session-journal.plugin.mjs

# Register plugin
clinex plugins register my-plugin /path/to/plugin.js

# List plugins
clinex plugins list

# Toggle plugin
clinex plugins disable my-plugin
clinex plugins enable my-plugin
```

## Scenario Tutorials

### Scenario 1: First 10 Minutes

Goal: run one task, then continue it.

```bash
clinex doctor
clinex start --pause-all
clinex "draft rollout plan for payments service"
clinex sessions
clinex attach <session-id> "continue with implementation checklist"
```

What this gives you:
- A registered workspace
- A tracked session
- A clean way to continue context by session ID

### Scenario 2: Tri-Repo Working Session

Goal: coordinate 3 repos in 3 panes.

```bash
clinex start --preset tri-repo \
  --repo ~/work/web-app \
  --repo ~/work/api-service \
  --repo ~/work/data-pipeline \
  --pause-all
```

Then in each pane:
- Press Enter to run the prefilled `clinex attach <session-id>` command.
- Run follow-up prompts in that pane using `clinex attach <session-id> "..."`.

Tips:
- `tri-repo` does not assume repo purpose.
- Repo labels shown by Clinex come from detected workspace names.

### Scenario 2.5: No-Keybinding Pane Control

Goal: use tmux through `clinex` commands only.

```bash
clinex tmux start
clinex tmux split
clinex tmux panes
clinex tmux next
```

Thread switch without changing pane manually:

```bash
clinex sessions
clinex attach <session-id> --pane next "continue"
```

### Scenario 3: Add a New Parallel Session Mid-Work

Goal: create a new task and run it in another pane.

1. Create it:
```bash
clinex "task extra: investigate flaky tests"
```
2. Find the session ID:
```bash
clinex sessions
```
3. Move to another pane (or create one):
```bash
clinex tmux layout --sessions 2
```
4. Run that session in the target pane:
```bash
clinex attach <session-id> "start analysis"
```

Rule of thumb:
- A session runs in the pane where you execute `clinex attach` or `clinex run`.
- If you are already in another pane, dispatch directly: `clinex attach <session-id> --pane next "start analysis"`.

### Scenario 4: Recover from Layout Drift

Goal: clean up tmux when panes/sessions are out of sync.

```bash
clinex sessions --pause-all
clinex tmux layout --sessions 1
clinex sessions
```

Then grow again:
```bash
clinex tmux layout --sessions 3
```

### Scenario 5: Save a Repeatable Personal Workflow

Goal: avoid passing flags every run.

```bash
clinex config save focused --mode plan --reasoning-effort medium --reflow-auto
clinex config load focused
clinex "plan migration strategy"
```

## Codex App Style Scenarios

For users coming from Codex App, use this mapping:

| Codex App habit | Clinex equivalent |
|---|---|
| Start a new chat/thread | `clinex "new task prompt"` |
| Switch to another thread | `clinex sessions` then `clinex attach <session-id>` |
| Switch thread to next pane | `clinex attach <session-id> --pane next "continue"` |
| Run parallel threads | tmux panes + one session per pane |
| Open side dashboard | `clinex dashboard --open` |

### Scenario A: New Chat, Then Continue Later

Goal: same flow as creating a new Codex chat and returning to it.

```bash
clinex "create migration plan for user profile service"
# if current pane is busy, switch to another pane before listing sessions
clinex sessions
clinex attach <session-id> "continue and add rollout steps"
```

### Scenario B: Multiple Threads in Parallel

Goal: same as running multiple Codex chats/tabs simultaneously.

```bash
clinex start --pause-all
clinex "thread 1: fix flaky login test"
clinex "thread 2: optimize search endpoint"
clinex sessions --reflow
```

Then in each pane, run:

```bash
clinex attach <session-id> "continue"
```

Or dispatch to next pane from current pane:

```bash
clinex attach <session-id> --pane next "continue"
```

### Scenario C: Plan First, Then Act

Goal: replicate a plan-first workflow, then execute.

```bash
clinex run "design data backfill strategy" --mode plan
clinex sessions
clinex attach <session-id> --mode act "implement the approved plan now"
```

### Scenario D: Fast Context Switching

Goal: park current work and jump to another thread cleanly.

```bash
clinex sessions --pause-all
clinex sessions
clinex attach <target-session-id> "resume"
```

## Common Patterns

```bash
# Quick ad-hoc task
clinex "quick fix for CI failure"

# Continue existing session in current pane
clinex attach <session-id> "continue"

# Continue existing session in next pane (inside tmux)
clinex attach <session-id> --pane next "continue"

# Reflow panes after creating sessions
clinex sessions --reflow
```

## Common Pitfalls

- Running `clinex "..."` in the wrong pane. Switch pane first, then run the command.
- Forgetting session ID. Use `clinex sessions` frequently.
- Confusing `attach` vs `run`. `run` starts or uses `--session`; `attach` targets one existing session.
