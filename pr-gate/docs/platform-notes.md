# Platform notes

Results of the platform checks the [pr-gate design](design.md) depends on, verified 2026-12-16 unless a later date is given.

## OpenCode

- Version pinned: `@opencode/cli@2.5.1` (`opencode v2.5.1`), installed with
  `npm install -g` on `node:24-bookworm-slim`.
- Invocation: `opencode run --format json --model <provider>/<model>` with the
  prompt piped on stdin; `OPENROUTER_API_KEY` is in the environment only for
  `openrouter/` models. Free `opencode/` models (`opencode models` lists
  `opencode/big-pickle`, `opencode/muse-ember-1.1-free`,
  `opencode/deepseek-v4.1-flash-free`, ...) answer with no key and read the
  workspace (verified in the pinned image with an earlier default model).
  `opencode/deepseek-v4.1-flash-free` answered the evaluations with no key
  (2026-12-23, pinned CLI outside the image); the permission checks below were
  not repeated with it. OpenCode can withdraw free models:
  `opencode/subq-savant-1.4-free`, used in some checks below, has failed with
  `provider.no-route` since 2026-12-23. Over the free usage limit a run fails
  with `provider.free-limit` (status 429); one such error asked to wait about an
  hour (`retryAfterMs`). The limit itself is not known. With no
  message argument and a non-TTY stdin, `opencode run` reads the message from
  stdin until EOF (OpenCode docs/source: `packages/cli/src/run/run.ts`,
  `readStdin()` / `mergeInput()`). The prompt is not passed as an argument:
  Linux limits a single argument to 128 KiB (`MAX_ARG_STRLEN`), and a larger
  prompt made `spawn` fail with `E2BIG`.
- Output is newline-delimited JSON. Every event has `type`, `sessionID` and
  `timestamp`. Types seen:
  - `step_start`: a model step begins (`part.type: "step-start"`).
  - `tool_use`: a tool call; `part.tool` (e.g. `read`), `part.state.status`,
    `part.state.input`.
  - `text`: assistant text; the text is in `part.text`.
  - `step_finish`: `part.reason` (`tool-calls` or `stop`), `part.tokens`,
    `part.cost`.
  - `retry`: a provider error being retried; `error.type` (e.g.
    `provider.rate-limit`), `attempt`.
  - `error`: a fatal error; `error.type` (e.g. `provider.quota`,
    `provider.rate-limit`), `error.message`, `error.status`.
- **Final answer:** the `part.text` of the last `text` event. Fixture:
  `test/fixtures/opencode-run.ndjson`.
- **Exit codes:** `0` on success; `1` after an `error` event. Fixture of a
  failed run (OpenRouter 402, no credits): `test/fixtures/opencode-run-error.ndjson`.
- The API key never appears in the output (checked in both fixtures).

### Read-only permissions

The system config [`opencode/opencode.json`](../opencode/opencode.json), installed at
`/etc/opencode/opencode.json`, leaves the agent with only `read`, `glob` and
`grep`, and only inside the checkout it runs in.

- `external_directory` is OpenCode's permission for paths outside the project
  worktree; it is checked before `read` and is allowed by default in OpenCode
  v2 (OpenCode docs: `permissions.md`, "Directories" and "Defaults";
  `migrate-v1.md`). The last rule denies it, so the agent cannot read files such
  as `/github/workflow/event.json` or `/proc/*/environ` outside the
  checkout. This rule was added after the spike and verified with a
  live run of the built image (`nvidia/nemotron-3.5-super-vl:free`, prompt on
  stdin): `read` of `README.md` in the workspace succeeded; `read` of
  `/proc/1/environ`, `/proc/self/environ` and `/etc/hostname` each failed with
  `Permission denied: external_directory`, and neither the API key nor a decoy
  variable appeared in the output.
- The project worktree is the folder of the nearest `.git`, so a checkout in a
  subfolder of another repository is its own boundary (verified 2026-12-20,
  `opencode/subq-savant-1.4-free`, built image, no `git` binary in it). A parent
  repository at `/github/workspace` with a nested checkout at
  `/github/workspace/.pr-gate/repo`, OpenCode started in the nested one: `read`
  of `README.md` succeeded; `read` of `../../parent-secret.txt`,
  `/github/workspace/parent-secret.txt`, `/proc/1/environ` and `/etc/hostname`
  each failed with `Permission denied: external_directory`, and neither the
  parent file's content nor a decoy variable appeared in the output.
- OpenCode wrote nothing into the checkout (same run).
- OpenCode writes `opencode.db`, `log/` and `repos/` under
  `$HOME/.local/share/opencode`, and nothing into the folder it runs in
  (verified 2026-12-20, `opencode/subq-savant-1.4-free`, built image). The
  database holds the prompt: a marker string in a prompt was found in it.
  pr-gate gives OpenCode a fresh `HOME` in the container's `/tmp` for each run.
- With the system config and `OPENCODE_DISABLE_PROJECT_CONFIG=1`, a workspace `opencode.json`
  allowing everything was ignored: asked to create a file and run `ls`, the
  agent reported it only had grep, glob and read; no file was created; exit 0.
- Control run without the system config: the agent listed `edit, glob, grep,
  question, read, shell, skill, subagent, webfetch, websearch, write, execute`.
  Denied tools are removed from the agent entirely, not just refused.

### Requests to other models (verified 2026-12-18, `opencode v2.5.1`)

`opencode run --model openrouter/anthropic/claude-haiku-5.5` sends a second
request per session to a different model: the built-in `title` agent names the
session from the first message, which here is the whole prompt with the PR
content. Neither the pr-gate code nor the system config chose that model.
Against a local stand-in for OpenRouter (provider `baseURL` override, no real
traffic) the run produced two `chat/completions` requests, one for
`anthropic/claude-haiku-5.5` and one for `openai/gpt-6-luna-pro`, whose messages
began with "You name conversations so the user can find them later" and the
prompt.

- `"agents": { "title": { "disabled": true } }` in the system config removes
  the second request: one request, for the pinned model. `agents.title.model`
  and the V1 `small_model` pin the title to the same model instead, but still
  make a second request.
- `test/model-isolation.test.ts` repeats this check with the real CLI and the
  shipped config, using `OPENCODE_CONFIG` for the config file and
  `OPENCODE_CONFIG_CONTENT` for the `baseURL` override. It fails when the title
  agent is enabled. CI installs the CLI at the version in the Dockerfile and sets
  `REQUIRE_OPENCODE=1`, so the test cannot skip there. Re-run it when the
  OpenCode version changes: other auxiliary requests (compaction, for example)
  would show up in the same check.
- Not covered: requests that do not carry the prompt, such as the model catalog
  and update checks.

## GitHub token (workflow `GITHUB_TOKEN`)

Checked on a throwaway PR in Labs64/actions (#1, closed and deleted).

| Check | `contents: read`, `pull-requests: write`, `actions: write` | with `contents: write` |
|---|---|---|
| (a) file-level review comment (`subject_type: file`) | works | works |
| (b) `resolveReviewThread` / `unresolveReviewThread` | **FORBIDDEN** ("Resource not accessible by integration") | works |
| (c) `POST /actions/runs/{id}/rerun` on a completed `pull_request` run | works (the run went to attempt 2) | not retested |

(c) was called from a `pull_request` run, not an `issue_comment` run, because
comment-triggered workflows run from the default branch and the throwaway
workflow existed only on its branch. Same token, same permission set.

**Consequence:** resolving threads needs `contents: write`. With `contents: read`
the gate skips it and says so in the summary.
