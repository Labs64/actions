# PR Gate Checkout Folder Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax for tracking. All tasks below are done; the plan records what was built and why, for later sessions.

**Goal:** Keep pr-gate working on a self-hosted runner whose workspace holds root-owned files from an earlier container job, without changing the consumer's other jobs.

**Problem:** On Labs64/NetLicensing-Core, pr-gate (`runs-on: self-hosted`) failed in `actions/checkout` (run 50500238428) with `Unable to create .../.git/index.lock: Permission denied`, then `EACCES: permission denied, rmdir .../.claude/skills`. A container job (`container: maven:3-eclipse-temurin-17`) had run as root in the same workspace on the same runner. The gate job checks out on the host as the runner user, which cannot remove root-owned files. This is actions/runner#434 (open since 2020, no runner-side fix).

**Approach:** The reusable workflow checks out into `.pr-gate/repo`, a workspace folder no other job uses, at the PR head commit. `actions/checkout` creates and cleans only the folder given as `path` (checked in its `git-source-provider.ts`), so files elsewhere in the workspace do not matter. A new action input `path` tells the action where the checkout is.

**Related:** the private `HOME` for OpenCode, first written alongside this change, is in `docs/superpowers/plans/2026-12-20-pr-gate-private-home.md` (Labs64/actions#8).

**Spec:** `docs/superpowers/specs/2026-12-16-pr-gate-design.md` (Behaviour step 4, Action inputs, Reusable workflow).

## Options considered and rejected

- Reset ownership with `docker run ... chown` before checkout. Breaks runners with rootless Docker (container uid maps to a subordinate uid, so the chown hands the workspace to a foreign uid), needs Docker on the host, and every reusable workflow that checks out would need the same workaround.
- A `job-container` input that runs the gate job in a container. Fixes only callers that opt in, and the gate in a container leaves root-owned files for later host jobs.
- The action fetches the PR tree itself (tarball or git) into a container-private folder. Most isolated, but more code; the tarball honours `export-ignore`, which hides `/tests` and `/.github` in repos such as NetLicensingClient-php.
- Requiring callers to check out before the gate. A reusable workflow is its own job, so callers cannot do that; for direct use it is already the contract and does not fix the failure.
- Fixing it on the runner (job-completed hook, ephemeral runners, rootless Docker) is the general fix for other jobs and stays the runner owner's choice.

## Constraints

- `path` is relative to the workspace; a path outside it is a `ConfigError`, as `actions/checkout` refuses one too. Empty means the workspace itself, so direct users see no change.
- `path` is not mirrored as a `workflow_call` input: the reusable workflow sets it.
- `pull_request` runs check out `github.event.pull_request.head.sha`; comment runs keep the event's default ref, because `/pr-gate` commands read `rules-file` to validate rule ids (`commands/handle.ts`).
- `persist-credentials: false` stays on every checkout.

## Tasks

### Task 1: `path` input

- [x] `action.yml`: input `path` (default empty), passed as `PRGATE_PATH`.
- [x] `config.ts`: `repoDir` = workspace resolved with `path`, refused when outside the workspace. `Config.workspace` renamed to `Config.repoDir`.
- [x] `gate.ts` runs OpenCode in `repoDir`; `rules/load.ts` reads `rules-file` from it.
- [x] Tests: `config.test.ts` (default, nested path, normalised path, `..`, absolute), `action-yml.test.ts` (input list; the defaults test covers the empty default), fixtures in `gate.test.ts` and `commands-handle.test.ts`.

### Task 2: Workflows

- [x] `pr-gate.yml`: checkout with `path: .pr-gate/repo` and the head-SHA `ref`; the action step gets `path: .pr-gate/repo`.
- [x] `pr-gate-selftest.yml`: the same checkout; the image rewrite and `uses:` point at `./.pr-gate/repo/pr-gate`.
- [x] `actionlint` passes on both.

### Task 3: Live OpenCode check

- [x] Built image, parent repo at `/github/workspace`, nested checkout at `.pr-gate/repo`, OpenCode started in the nested one. `read README.md` worked; reads of the parent's file, `/proc/1/environ` and `/etc/hostname` failed with `Permission denied: external_directory`. Recorded in `pr-gate/docs/platform-notes.md`.
- [x] OpenCode wrote nothing into the checkout, so the gate leaves nothing in the workspace. Recorded in the same notes.

### Task 4: Docs

- [x] `pr-gate/README.md`: standard setup, Self-hosted runners (actions/runner#434), direct use, `with:` note, inputs table.
- [x] Spec: Behaviour step 4, inputs table, Reusable workflow, direct-use example.

### Task 5: Verify on the real runner (open)

- [ ] After the release that ships this (new image version and `action.yml` image tag), open a NetLicensing-Core PR on the shared runner after the Maven container job. Expected: the gate's checkout succeeds, `.pr-gate/repo` is owned by the runner user, and the summary comment is posted.
