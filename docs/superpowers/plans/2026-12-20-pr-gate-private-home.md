# PR Gate Private OpenCode HOME Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax for tracking. All tasks below are done except the last; the plan records what was built and why, for later sessions.

**Goal:** Keep OpenCode's data, which includes the prompt with PR content, off the runner host.

**Problem:** In a container action `HOME` is `/github/home`, mounted from the runner's `_work/_temp/_github_home`. OpenCode writes `opencode.db`, `log/` and `repos/` under `$HOME/.local/share/opencode`, and the database holds the prompt. The gate's container runs as root, so these files are root-owned on the host: the runner user cannot remove them when it cleans `_temp` at the next job, and the prompt stays on the runner.

**Approach:** `runAgent` creates a fresh folder with `mkdtemp` in the container's `/tmp`, runs OpenCode with `HOME` set to it, and removes it in `finally`. The container's `/tmp` is not mounted from the host, and the runner removes the container after the step.

**Spec:** `docs/superpowers/specs/2026-12-16-pr-gate-design.md` (Security).

**Origin:** split off Labs64/actions#6 (checkout folder), where the gate's `single-concern` rule found it to be a separate problem.

## Tasks

### Task 1: Private HOME

- [x] `run-opencode.ts`: `agentEnv` keeps only `PATH` and `OPENCODE_*`; `runAgent` sets `HOME` to a temp folder and removes it afterwards.
- [x] Tests: `agentEnv` keeps only `PATH` and `OPENCODE_*`; a fake `opencode` writes into `HOME`, and the folder differs from the caller's `HOME` and is gone afterwards.

### Task 2: Live check

- [x] Built image, prompt with a marker string: OpenCode wrote `opencode.db`, `log/` and `repos/` under `$HOME/.local/share/opencode` and nothing into its working folder; the marker was found in `opencode.db`. Recorded in `pr-gate/docs/platform-notes.md`.

### Task 3: Docs

- [x] Spec Security section, README Permissions paragraph, platform notes, the agent-environment constraint in the first plan.

### Task 4: Check on a self-hosted runner (open)

- [ ] After the release that ships this, run the gate on a self-hosted runner and check that `_work/_temp/_github_home` holds no `.local/share/opencode` afterwards.
