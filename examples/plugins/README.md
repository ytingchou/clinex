# Clinex Plugin Golden Sample

This folder contains a production-style sample plugin you can use as a template.

## Sample Plugin

- `session-journal.plugin.mjs`
  - Creates per-session markdown notes in your workspace.
  - Logs session lifecycle events (`start`, `branch`).
  - Logs every `cline` command invocation with mode (`plan` / `act`).
  - Warns when running `act` mode without `--timeout`.

Generated files (inside each workspace):

- `.clinex/plugin-session-journal/index.log`
- `.clinex/plugin-session-journal/commands.log`
- `.clinex/plugin-session-journal/<session-id>.md`

## Install and Use

From this repo root:

```bash
clinex plugins register session-journal ./examples/plugins/session-journal.plugin.mjs
clinex plugins list
```

Run a task:

```bash
clinex "hello"
```

Then inspect generated artifacts in your current workspace:

```bash
ls -la .clinex/plugin-session-journal
```

Disable or re-enable:

```bash
clinex plugins disable session-journal
clinex plugins enable session-journal
```

## Why This Is a Good Template

- Uses all major hooks (`onSessionStart`, `onSessionBranch`, `onBeforeCommand`).
- Keeps side effects local to the workspace.
- Uses deterministic, append-only logs for debugging.
- Handles missing context defensively.
