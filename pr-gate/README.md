# pr-gate

A GitHub Action that checks pull requests against built-in and repository rules using an AI agent. Findings become review threads on the PR and a summary comment. Blocking findings fail the check.

The PR's diff and files are read by a hosted model (a free OpenCode model by default, or one through OpenRouter), so the code leaves GitHub. Do not use it on repositories where that is not acceptable. See [Models](#models).

Why it works this way is in the [design](docs/design.md).

## Standard setup

Repositories call the reusable workflow `Labs64/actions/.github/workflows/pr-gate.yml`. It holds the job, event filter, concurrency, checkout and the action step. It checks out the pull request's head commit, the commit the findings point at, into `.pr-gate/repo` in the workspace (see [Self-hosted runners](#self-hosted-runners) for why).

1. Only for OpenRouter models (see [Models](#models)): set the OpenRouter key once as an org secret, available to all repositories:

   ```sh
   gh secret set --org Labs64 PR_GATE_OPENROUTER_API_KEY --visibility all
   ```

2. Add this workflow to the repository (the whole per-repository setup):

   ```yaml
   on:
     pull_request:
       types: [opened, synchronize, reopened, ready_for_review]
     issue_comment:
       types: [created]
     pull_request_review_comment:
       types: [created]
   permissions:
     contents: write   # resolves finding threads; `read` works with a notice
     pull-requests: write
     actions: write
   jobs:
     pr-gate:
       uses: Labs64/actions/.github/workflows/pr-gate.yml@v1
       secrets: inherit
   ```

Triggers and permissions stay in the caller, because a called workflow cannot grant itself more permissions than the caller gives it. Keep the `pull_request` trigger and the two comment triggers in this one workflow file: commands re-run the gate's workflow run, and the gate reads the state that commands write.

To make the gate block merges, mark its check as required in branch protection (or a ruleset). The check is named after the job, `pr-gate` (shown as `pr-gate / pr-gate` when called through the reusable workflow). With `on-error: pass` (the default), a run in which the gate itself fails, for example when the model provider is down, shows as green. When the agent failed, the summary comment says the verdict was not evaluated.

The workflow skips:

- pull requests from forks, because they get no secrets;
- pull requests opened by Dependabot, for the same reason.

Both are skipped silently: no comment is posted, and `/pr-gate` commands on fork pull requests get no reply. Draft pull requests are not reviewed either; the check passes, and the review starts when the pull request is marked ready.

Every action input except `openrouter-api-key`, `github-token` and `path` can be passed with `with:`. Empty means the action's default:

```yaml
jobs:
  pr-gate:
    uses: Labs64/actions/.github/workflows/pr-gate.yml@v1
    secrets: inherit
    with:
      size-limit: '600'
      rules: |
        single-concern: advisory
```

To use a different key, pass it instead of `secrets: inherit`:

```yaml
    secrets:
      PR_GATE_OPENROUTER_API_KEY: ${{ secrets.MY_OTHER_KEY }}
```

### Self-hosted runners

The extra input `runs-on` (default `ubuntu-latest`) takes a runner label, or a JSON array of labels:

```yaml
    with:
      runs-on: '["self-hosted", "linux"]'
```

The runner must be able to run Docker container actions and pull `ghcr.io/labs64/pr-gate` without credentials, so the GHCR package must be public.

On a self-hosted runner, the jobs of a repository share one workspace folder. A container job runs as root, so it can leave files there that a later checkout on the host cannot remove, and that checkout fails with `Permission denied` ([actions/runner#434](https://github.com/actions/runner/issues/434)). The reusable workflow checks out into `.pr-gate/repo`, a folder no other job uses, so such files do not affect the gate. The gate itself writes nothing into the workspace. The repository's other jobs are not covered: run them either all in containers or all on the host.

## Using the action directly

For cases the reusable workflow does not cover:

```yaml
jobs:
  pr-gate:
    # Fork and Dependabot PRs get no secrets, so they are skipped instead of failing.
    if: >-
      (github.event_name == 'pull_request'
        && github.event.pull_request.head.repo.full_name == github.repository
        && github.event.pull_request.user.login != 'dependabot[bot]')
      || (github.event_name != 'pull_request' && startsWith(github.event.comment.body, '/pr-gate'))
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: Labs64/actions/pr-gate@v1
        with:
          openrouter-api-key: ${{ secrets.PR_GATE_OPENROUTER_API_KEY }}
```

Use the same `on:` and `permissions:` as in the standard setup. Keep `persist-credentials: false` on the checkout: otherwise the token is written to `.git/config`, where the agent can read it. On a self-hosted runner that also runs container jobs, check out into a folder of its own and pass it as `path`, as the reusable workflow does (see [Self-hosted runners](#self-hosted-runners)).

pr-gate must sit in its own workflow file, with the `pull_request` and comment triggers in that same file. After an override the action re-runs the whole workflow run, so other jobs in the same file would run again.

Only the workflow's `GITHUB_TOKEN` is supported as `github-token`. The gate recognises its own comments as `github-actions[bot]`.

## Inputs

| Input | Default | Meaning |
|-------|---------|---------|
| `openrouter-api-key` | empty | OpenRouter API key, from a repository or org secret. Required only for `openrouter/` models. |
| `model` | `opencode/deepseek-v4.1-flash-free` | OpenCode model ID, `<provider>/<model>`: `opencode/<model>` (free, no key) or `openrouter/<model>` (needs `openrouter-api-key`). |
| `github-token` | `${{ github.token }}` | Token for reading the pull request and posting comments. |
| `rules` | empty | Per-rule overrides, one per line: `<id>: off \| blocking \| advisory`. Unlisted rules keep their defaults. |
| `rules-file` | `.github/pr-gate-rules.md` | Path to extra rules in the target repository. A missing file is not an error. |
| `size-limit` | `400` | Changed-line threshold for the `pr-size` rule. |
| `size-exclude` | empty (built-in list) | Newline-separated globs excluded from the size count. Empty means: `**/package-lock.json`, `**/yarn.lock`, `**/pnpm-lock.yaml`, `**/composer.lock`, `**/Gemfile.lock`, `**/Cargo.lock`, `**/poetry.lock`, `**/go.sum`, `**/generated/**`, `vendor/**`, `dist/**`. |
| `split-min-lines` | `30` | Changed lines the smallest part of a proposed split needs before `single-concern` blocks. Counted like `size-limit`, tests and docs included. |
| `timeout-minutes` | `10` | Hard cap on the agent run, in minutes. |
| `on-error` | `pass` | `pass` or `fail` when the gate itself cannot evaluate the pull request. |
| `override-permission` | `write` | Minimum repository permission to use `/pr-gate` commands (`write`, `maintain`, `admin`). |
| `path` | empty | Folder of the pull request checkout, relative to the workspace. Empty means the workspace itself. The agent works in this folder and `rules-file` is read from it. The reusable workflow sets it to `.pr-gate/repo`. |

## Models

The default model, `opencode/deepseek-v4.1-flash-free`, is one of the free models OpenCode offers out of the box. It needs no key.

OpenCode offers free models for a limited time and can withdraw them. A withdrawn model fails every run with "Model unavailable". Free models also have a usage limit, and a run over it fails with "Free usage limit reached". Under `on-error: pass` (the default) such a run shows as green, although nothing was reviewed. Where the gate matters, set an `openrouter/` model in `model:` and keep it up to date.

Data handling: according to [OpenCode](https://opencode.ai/docs/console/models/) (read 2026-12-23), the default model's provider retains no requests and does not train on them. Other free models have other terms, and some use requests to improve the model.

With an `openrouter/` model, the agent's requests in a normal run go to that model only. The session-title request that OpenCode would send to a second model is disabled, and CI checks it ([platform notes](docs/platform-notes.md#requests-to-other-models-verified-2026-12-18-opencode-v251)). OpenRouter then routes the request to a provider that serves the model.

To use a model through OpenRouter, set `model: openrouter/<id>` and provide the `PR_GATE_OPENROUTER_API_KEY` secret (see [Standard setup](#standard-setup)):

```yaml
    secrets: inherit
    with:
      model: openrouter/anthropic/claude-sonnet-5.5
```

Other providers are rejected with a `ConfigError`.

## Built-in rules

| ID | Default | Catches |
|----|---------|---------|
| `pr-size` | blocking | PR too big to review well. Changed lines are counted outside `size-exclude`; over `size-limit` the agent decides whether the size is real or mechanical (then advisory). Test data does not count: see below. |
| `single-concern` | blocking | PR solves more than one problem, or mixes cleanup or refactoring with a functional change, and can clearly be split into PRs that each make sense alone. The agent judges the problems from the changes; a broad label in the description does not make them one. The same kind of change in many places (one bug fixed wherever it occurs, one API replaced at all its uses) is one problem. |

A split is only worth it when each part is big enough to review on its own. When the smallest part of a `single-concern` split changes fewer than `split-min-lines` lines (default 30, counted like the PR size), the finding is advisory and the summary says why. A file listed under several parts counts fully in each, so a small cleanup inside a file with a large functional change still blocks. The action measures the split again on every push, so a part that grows past the threshold blocks again.

Over `size-limit`, the agent names the files that are test data: fixtures, snapshots, recorded responses and other files that tests only read. The action counts the rest, and when that is within `size-limit` the finding is advisory. The summary lists the files left out, so check that no real code is among them. Test code still counts. The size is measured again on every push. To leave files out without a judgement, use `size-exclude`; the agent then does not get their diffs.

Set a rule to `off`, `blocking` or `advisory` with the `rules` input.

`no-mixed-cleanup` is a former name of `single-concern`. The commands still accept it, and it stands for the whole rule. The `rules` input does not: a setting for it is ignored, with a notice in the summary.

## Rules file

Extra rules go in a Markdown file in the repository (default `.github/pr-gate-rules.md`), one rule per second-level heading. The heading is the rule ID and its default severity; the body says what the agent checks:

```markdown
## no-db-migrations-without-ticket (blocking)
Any change under db/migrations must reference a ticket ID in the PR description.

## changelog-entry (advisory)
User-facing changes should add an entry to CHANGELOG.md.
```

The `rules` input can override repository rules by ID like built-in ones. A repository rule with the same ID as a built-in rule is rejected with a warning.

## Findings

Each finding has an ID and its own review thread, on a line or, for findings about the whole pull request, on a file. After a push the gate checks the previous findings again. It replies in the thread when a finding is updated, fixed, reopened, moved to another file or overridden, and resolves the thread when the finding is fixed.

The summary comment lists all findings and is updated on every run; the job summary has the same content. Resolving a thread by hand neither closes nor overrides the finding.

A run on a commit that was already reviewed reuses the stored findings and does not call the model.

More than 10 unresolved findings make the pull request a no-go: it is blocked, and the summary says to split it or rework it. New findings beyond 10 are not stored but still count, and so do reopened ones. Overrides do not lift this; the next review with 10 or fewer unresolved findings does.

To get rid of findings that are wrong or duplicates, `/pr-gate reset` reviews the pull request again without telling the model about the earlier findings. Once that review succeeds, the findings that were open, overridden ones included, are cleared: their threads get a reply and are resolved, and the summary lists the latest 20 under "Cleared" with who cleared them and at which commit. A finding that still applies should come back as a new one with a new ID, but the model can miss it, so check the cleared list. If the review fails, nothing is cleared, and the next run tries again. Rule overrides stay; overrides of single findings go with the finding.

## Commands

Comment on the PR (or reply in a finding thread) with:

| Command | Effect |
|---------|--------|
| `/pr-gate override <rule> [: reason]` | Blocking findings of `<rule>` become advisory on this PR. |
| `/pr-gate override F<n> [: reason]` | Only finding `F<n>` becomes advisory. |
| `/pr-gate revoke <rule> \| F<n>` | Removes the override. |
| `/pr-gate rerun` | Re-evaluates the PR with the model instead of reusing stored findings. |
| `/pr-gate reset` | Reviews the PR from scratch and clears the earlier findings, see [Findings](#findings). |

- Finding IDs (`F1`, `F2`, ...) are shown in the summary comment and in each thread, and stay the same across pushes.
- In a reply inside a finding thread the target can be left out: `/pr-gate override: reason` overrides that finding.
- Allowed: users with at least `override-permission` on the repository. The PR author may use only `rerun` and `reset`, so nobody overrides findings on their own PR. Others get a reply saying the command was ignored.
- Overrides are recorded in the summary comment with user, reason and time. Overridden findings are still reported, as advisory. A rule override lasts for the life of the PR; a finding override stays on its finding until revoked or fixed. Fixing a finding clears its override, so if the finding is later reopened it is blocking again.
- A command may land while a gate run is in progress. The gate keeps every override added, changed or revoked by a command during its run, except on findings that a reset clears; a `/pr-gate rerun` or `/pr-gate reset` sent then is answered with a request to send it again after the run finishes.
- After an override or revoke the action re-runs the latest gate run for the PR's head commit. That re-run reuses stored findings and makes no model call, which turns the check green or red.
- Comment-triggered runs use the workflow from the default branch, so commands only work once the workflow is merged there.

## Permissions

| Permission | Why |
|------------|-----|
| `pull-requests: write` | Posts the summary comment and review threads. |
| `contents: write` | Resolves finding threads. With `contents: read` the gate works but leaves threads open and says so in a notice. |
| `actions: write` | Re-runs the gate after an override or revoke. |

The agent reads the PR with read-only tools. It has no GitHub token and, of the secrets, only the OpenRouter key in its environment, and that only for `openrouter/` models; the action's own code does all writing. On comment events nothing from the PR is checked out and the model is not called. OpenCode's own data, which includes the prompt, stays in a temporary folder inside the action's container and is deleted after the run.

## Missing secret

If an `openrouter/` model is configured and `PR_GATE_OPENROUTER_API_KEY` is not available to the repository, the run fails with a `ConfigError` that names it:

> Missing openrouter-api-key: set the org secret PR_GATE_OPENROUTER_API_KEY and pass it to the action

Check that the org secret is visible to the repository and that the caller uses `secrets: inherit` (or passes the key explicitly).
