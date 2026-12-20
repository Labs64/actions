# PR Gate Split Threshold Plan

> **For agentic workers:** Steps use checkbox (`- [ ]`) syntax for tracking. All tasks below are done except the last; the plan records what was built and why, for later sessions.

**Goal:** Make `single-concern` report only real multi-goal PRs, and stop both split rules from blocking on splits too small to be worth a separate PR.

**Problem:** On Labs64/actions#6 the gate blocked with `single-concern`: a checkout-folder fix and a private `HOME` for OpenCode. The old rule text ("covers more than one concern and can clearly be split") left "concern" undefined, so any two independently mergeable parts qualified, and nothing limited how small a part could be.

**Spec:** `docs/superpowers/specs/2026-12-16-pr-gate-design.md` (Built-in rules table and the split threshold paragraph below it, Behaviour step 5, Action inputs).

## Decisions

- A concern is a specific problem or feature, judged from the changes: for each change, is it needed to solve the same specific problem as the rest? The PR description explains intent but does not decide it, so a broad label ("hardening", "robustness") cannot merge two goals. Judging goals from the description first was rejected for that reason.
- Parts may change the same files. Sharing a file does not make a split unclear; parts whose code, tests or docs depend on each other do.
- Threshold (user decision): absolute, 30 changed lines by default, counted like `pr-size` (tests and docs included, `size-exclude` paths not). A relative threshold was rejected as harder to predict.
- Simple counting (user decision): a part's size is the sum of its files' additions and deletions; a file listed under several parts counts fully in each. This errs towards reporting: a small cleanup inside a file with a large functional change still blocks. An agent-supplied per-part estimate was considered and left out.
- Below the threshold the finding is downgraded to advisory with a reason in the summary, like the `pr-size` mechanical downgrade, not dropped.
- A part naming no file of the PR cannot be measured, so the finding keeps its severity.

## Tasks

### Task 1: Rule texts

- [x] `src/rules/builtin.ts`: new `single-concern` text (problems judged from the changes, necessity test, shared files allowed, dependent parts are not a clear split, split threshold, a file listed under each part it belongs to); `no-mixed-cleanup` lists a file with both under each part and skips cleanup under the threshold.
- [x] README rule list and spec rules table updated.

### Task 2: `split-min-lines` input

- [x] `action.yml` input (default `30`, `PRGATE_SPLIT_MIN_LINES`), reusable workflow input mirrored, README inputs table, spec inputs table.
- [x] `config.ts`: `splitMinLines`, positive integer.
- [x] Tests: `config.test.ts`, `action-yml.test.ts`, `Config` fixtures in `gate.test.ts` and `commands-handle.test.ts`.

### Task 3: Measuring and downgrade

- [x] `size.ts` `smallestPartLines(split, files, exclude)`: lines of the smallest part; undefined with fewer than two parts or a part without a PR file; renamed files match by previous path; excluded files count zero.
- [x] `state.ts`: `Finding.smallSplit` (lines of the smallest part, set while under the threshold), kept on fixed findings so a reopen stays advisory; `SPLIT_RULES`; `effectiveSeverity` returns advisory for a split rule with `smallSplit`.
- [x] `reconcile.ts`: optional `ctx.split`; every open split finding is measured again on each review, so a part that grows past the threshold blocks again.
- [x] `render.ts`: advisory split findings with `smallSplit` get the line "Advisory only: the smallest part changes N lines, under `split-min-lines`."
- [x] `prompt.ts`: a "Split threshold" section with the number when a split rule is active.
- [x] `gate.ts` wires the measuring and the prompt value.
- [x] Tests in `size`, `reconcile`, `state`, `render`, `prompt` and `gate` test files.

### Task 4: Check the rule wording live (open)

- [ ] Run the gate with the new texts on Labs64/actions#6 and on a sample PR with two clearly separate goals in separate files. Expected: the sample is still flagged; on #6, `single-concern` is expected to stay (the `HOME` part is a separate problem of more than 30 lines), which is the intended outcome.
