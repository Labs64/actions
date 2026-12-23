# PR Gate: AI-based pull request fence

Status: approved
Date: 2026-12-16

## Intent

Reviewers at Labs64 keep spending time on pull requests that should never have
reached them in their current shape: too big, mixing several concerns, or mixing
cleanup with functional change. The PR Gate is a reusable GitHub Action that
checks every pull request against a set of rules with an AI agent and stops those
cases before a human reviewer opens the PR.

It is the first action in `Labs64/actions` and is meant to grow into a general
AI-based gate for pull requests: more rules over time, including ones that need to
read the code around the change.

## Goals

- Catch the predefined no-go cases on every PR and report them where the author
  sees them.
- Block the merge (via a failing check and branch protection) for blocking
  findings; never block for advisory ones.
- Rules: built-in set, all on by default, each switchable and re-gradable from the
  workflow; extra rules from a file in the target repository.
- Run on GitHub-hosted Linux runners and on Labs64's self-hosted Linux runner.
- Use OpenCode's free models by default, with the model selectable; OpenRouter
  is the optional provider for other models (user decision).

## Non-goals

- Line-by-line code review, style linting, or anything a linter already does.
- Fixing or rewriting code, pushing commits, or approving PRs.
- Supporting macOS or Windows runners.
- Reviewing PRs from forks (skipped; see Behaviour).

## Anti-goals

- A gate authors learn to ignore: noisy, inconsistent, or blocking on
  mechanical changes. Fewer, well-reasoned findings beat many weak ones.
- An agent that can be steered by PR content into writing to the repository or
  leaking secrets.

## Constraints

- Docker container action (Linux only). Accepted: all target runners are Linux;
  the self-hosted runner already runs service containers.
- Model access through OpenCode's free models (`opencode/<model>`, no key) or
  OpenRouter (`openrouter/<model>`, needs a key) only.
- Must work with `pull_request` events from branches in the same repository.

## Approaches considered (harness)

The harness only investigates the PR and returns findings as structured data.
Size counting, fork skipping, comments and the check result are the action's own
code either way.

1. **OpenCode** (chosen). Open-source, provider-agnostic agent with native
   OpenRouter support (`openrouter/<model>`), a non-interactive
   `opencode run --format json` mode for CI, and permission settings to keep the
   agent read-only. Any OpenRouter model works. Pinned in the Docker image so its
   fast release pace cannot change behaviour between runs; upgrades get a test
   run.
2. **Claude Code headless via OpenRouter's Anthropic-compatible endpoint.** The
   most mature agent for reading code, but in practice tied to one model vendor
   and not open source.
3. **Own minimal agent loop** against OpenRouter with a few read-only tools.
   Full control and the smallest image, but as the gate grows we would rebuild a
   harness piece by piece.

Picked: OpenCode, because it fits OpenRouter-with-any-model, is a real agent with
room to grow, and pinning it in Docker removes most of the churn risk.

## Built-in rules (initial set)

Each rule has an ID, a plain-language description the agent reads, and a default
severity (`blocking` or `advisory`). All are on by default.

| ID | What it catches | Default | How it is judged |
|----|-----------------|---------|------------------|
| `pr-size` | PR too big to review well | blocking | The action counts changed lines and files, excluding configurable patterns (lockfiles, generated, vendored). Over the limit, the agent receives the counts and the limit and decides: real size → blocking; bulk is mechanical (renames, formatting, generated code it recognises) → downgraded to advisory with the reason; test data → see below. Under the limit, the rule passes without a model judgement. |
| `single-concern` | PR solves more than one problem and can clearly be split | blocking | Agent judgement. A concern is a specific problem or feature, judged from the changes by asking whether each change is needed for the same problem; a broad label in the PR description does not merge concerns. Instances of the same specific defect or change throughout the codebase are one concern, even when each could be merged alone (user decision); different defects that only share a category are not. Parts may share files; parts that depend on each other are not a clear split. The finding names each concern and lists its files, as a ready split plan. |
| `no-mixed-cleanup` | Cleanup/refactoring mixed with functional change | blocking | Agent judgement. More specific case of `single-concern`: when both apply, only `no-mixed-cleanup` is reported. The finding separates cleanup files/hunks from functional ones. |

Split threshold (user decision): a split is worth separate PRs only when each part is big enough to review alone. The agent is told the threshold (`split-min-lines`, default 30 changed lines). The action also checks it: it adds up the changed lines of each part's files, counted like `pr-size`, and a `single-concern` or `no-mixed-cleanup` finding whose smallest part is under the threshold is advisory, with the reason in the summary. A file listed under several parts counts fully in each, which errs towards reporting. A part naming no file of the PR cannot be measured and leaves the finding as it is. Open split findings are measured again on every review.

Test data (user decision): fixtures and other files that tests only read are skimmed, not reviewed line by line, so they do not count as size. The agent names them (`testData`: paths, or folders ending in `/`) because usage, not a folder name, decides; the action subtracts them and downgrades the finding only when the rest is within `size-limit`, so the agent's opinion of the size alone cannot do it. An entry that matches no file changes nothing. The remaining risk is code mislabelled as test data; the summary lists the entries for that reason. Excluding fixture folders by default was rejected: it misses other folders and hides their diffs from the agent.

All three are PR-level rules: each finding gets a file-level thread anchored to
the most relevant file (see "Finding threads"). Line-level threads are for
future rules that point at specific lines.

## Configuration

### Action inputs

| Input | Default | Meaning |
|-------|---------|---------|
| `openrouter-api-key` | empty | OpenRouter key, from a repository or org secret. Required only for `openrouter/` models. |
| `model` | `opencode/subq-savant-1.4-free` (user decision: free models by default) | OpenCode model ID, `<provider>/<model>`: `opencode/<model>` (free, no key) or `openrouter/<model>` (needs `openrouter-api-key`). Any other provider is a configuration error. |
| `github-token` | `${{ github.token }}` | For reading the PR and posting comments. |
| `rules` | empty | Per-rule overrides, one per line: `<id>: off \| blocking \| advisory`. Unlisted rules keep their defaults. |
| `rules-file` | `.github/pr-gate-rules.md` | Path to extra rules in the target repo. Missing file is not an error. |
| `size-limit` | `400` changed lines (my call) | Threshold for `pr-size`. |
| `size-exclude` | lockfiles, `**/generated/**`, `vendor/**`, `dist/**` (my call) | Newline-separated globs excluded from the size count. |
| `split-min-lines` | `30` changed lines (user decision) | Smallest split part that lets `single-concern` or `no-mixed-cleanup` block; counted like `pr-size`. |
| `timeout-minutes` | `10` (my call) | Hard cap on the agent run. |
| `on-error` | `pass` | `pass` or `fail` when the gate itself cannot evaluate the PR. |
| `override-permission` | `write` | Minimum repo permission to use `/pr-gate` commands (`write`, `maintain`, `admin`). |
| `path` | empty (the workspace) | Folder of the PR checkout, relative to the workspace; the agent works there and `rules-file` is read from it. A path outside the workspace is a configuration error. |

Example:

```yaml
- uses: Labs64/actions/pr-gate@v1
  with:
    rules: |
      no-mixed-cleanup: advisory
    size-limit: 600
```

### Repository rules file

Markdown, one rule per second-level heading, so it reads well for humans too:

```markdown
## no-db-migrations-without-ticket (blocking)
Any change under db/migrations must reference a ticket ID in the PR description.

## changelog-entry (advisory)
User-facing changes should add an entry to CHANGELOG.md.
```

Heading = rule ID and default severity; body = what the agent checks. The `rules`
input can override repository rules by ID like built-in ones. A repository rule
with the same ID as a built-in rule is rejected with a warning (no silent
shadowing).

## Behaviour

1. **Trigger**: the consuming workflow runs on `pull_request` (`opened`,
   `synchronize`, `reopened`, `ready_for_review`). Draft PRs are skipped (my call;
   they are not ready for review).
2. **Fork PRs**: if the head repository differs from the base repository, the
   action writes a notice and exits successfully without calling the model.
3. **Collect**: the action fetches PR metadata (title, description, commits) and
   the diff, computes size numbers with exclusions applied, and loads the active
   rules (built-in after overrides, plus the repo file).
4. **Investigate**: OpenCode runs non-interactively in the checkout of the PR's
   head commit (the folder given by the `path` input, by default the workspace)
   with a prompt containing the rules, PR metadata, size numbers and the diff. It
   may read and search files in that checkout; it may not edit files, run shell
   commands that change state, or use the network beyond the model provider. It must
   return JSON matching the findings schema.

   On a follow-up run (a previous gate run exists for this PR), the prompt also
   carries the previous context (see "Follow-up runs"), and the agent must
   account for every open previous finding instead of reviewing from scratch.
5. **Validate**: the action parses and validates the JSON. Findings for unknown or
   disabled rules are dropped. Severities come from the active configuration, not
   from the model (except the `pr-size` mechanical and test data downgrades and the split
   threshold below the rules table). An open previous
   finding the agent did not account for is kept open unchanged (my call:
   conservative; a finding never disappears silently).
6. **Report**:
   - One summary comment, found by a hidden marker and updated in place on every
     run: verdict, then every finding with its ID, status (open, overridden,
     fixed), severity and reason (and the split plan for the concern rules).
     Fixed findings stay listed, struck through, with the commit that fixed them.
   - Every finding gets its own review thread (line-level, or file-level for
     PR-level findings), opened once and kept for the life of the finding (see
     "Finding threads").
   - Job summary (`$GITHUB_STEP_SUMMARY`) with the same content.
7. **Verdict**: the step fails if there is at least one open, non-overridden
   blocking finding; otherwise it succeeds. Branch protection can then require
   the check.
   At most 10 findings are unresolved (open) at a time, whatever their severity
   or overrides (user decision). New findings beyond that are not stored; their
   count is saved in the state as `overflow`. While open findings plus overflow
   exceed 10 (reopened findings count too), the verdict is blocked, whatever
   the overrides, and the summary says the pull request is a no-go: split it or
   rework it. Each reconciled run recounts the overflow. The agent is told to
   report at most 10 unresolved findings, most important first.

### Findings schema (agent output)

```json
{
  "previous": [
    { "id": "F2", "status": "fixed", "note": "Cleanup moved to a separate PR; only the fix remains." },
    { "id": "F3", "status": "open", "note": "Unchanged." },
    { "id": "F4", "status": "updated", "explanation": "…", "location": { "path": "src/a.ts", "line": 57 }, "note": "Now also affects b.ts." }
  ],
  "findings": [
    {
      "rule": "single-concern",
      "title": "Two separate concerns",
      "explanation": "…",
      "mechanical": false,
      "location": { "path": "src/a.ts", "line": 42 },
      "anchor": "src/a.ts",
      "split": [ { "concern": "…", "files": ["…"] } ]
    }
  ]
}
```

`location` is for line-level findings; `anchor` is the file for the thread of a
PR-level finding.

`previous` holds the verdict on each open previous finding: `open` (still
present, unchanged), `updated` (still present, explanation or location changed),
`fixed`. `findings` holds only new ones; the action assigns their IDs. A finding
has either `location` or `anchor`; `split`, `mechanical` and `testData` are optional. A `fixed` verdict must say in `note` what
change fixed it.

8. **State**: the summary comment carries hidden machine-readable state: last
   reviewed head SHA, all findings with ID, status, history, thread IDs, and
   active overrides. A run on the same head SHA (e.g. a re-run after an override)
   reuses the stored findings instead of calling the model again; only
   `/pr-gate rerun` forces a fresh model run on the same SHA.

### Follow-up runs

After a push, the agent does not review from scratch. Its prompt carries:

- all previous findings with ID, rule, status, explanation, location, override
  (who, why);
- the discussion in each finding's thread (replies from authors and reviewers),
  each reply marked with its author and whether that user may use override
  commands;
- the last reviewed SHA, the diff since then (what the author changed in
  response), and the full PR diff.

The agent must give a verdict on every open previous finding (`open`, `updated`,
`fixed`) and report only genuinely new findings. Identity is kept by finding ID,
so overrides simply stay on their finding across pushes; no fingerprint matching
is needed. Overridden findings are re-checked too: if fixed they are closed like
any other.

Discussion is context, not authority: the prompt states that a finding is fixed
only by a code or PR change, never by an argument in a reply. Only override
commands from permitted users change a finding's severity.

Not chosen: resuming the agent's own session from the previous run. Runners are
ephemeral, so the session would need storing as an artifact between runs; the
structured context above gives the agent what it needs at a fraction of the
size.

### Finding threads

- A line-level finding gets an inline review comment when first
  reported; that comment's thread is the finding's record.
- On each follow-up run, every change to the finding is a reply in its thread:
  "Updated in <sha>: …" (explanation or location changed), "Overridden by
  @user: reason", "Override revoked by @user", "Fixed in <sha>: …". Unchanged
  findings get no reply, to keep threads quiet.
- When a finding is fixed, the gate replies and marks the thread resolved
  (GraphQL `resolveReviewThread`). If a fixed finding reappears, the gate
  unresolves the thread and replies "Reopened in <sha>: …".
- If the finding's line is gone from the latest diff, GitHub shows the thread
  as outdated; the gate keeps replying in it. If a finding moves to another file,
  the gate replies "Moved to <path>" and opens a new thread there; the old one is
  resolved.
- PR-level findings (no line, e.g. all three initial rules) get a file-level
  review thread (`subject_type: file`), because GitHub's resolvable threads must
  be attached to a file (REST `subject_type` and GraphQL
  `PullRequestReviewThreadSubjectType` allow only `line` and `file`;
  conversation-tab comments cannot be resolved). The agent names the anchor file
  in the finding (`anchor`), choosing the most relevant one, e.g. where the
  separate concerns meet; the action falls back to the first changed file if
  the anchor is missing or not in the diff. The thread opens with "Applies to
  the whole PR; anchored here because GitHub requires a file." From there it
  behaves like any finding thread: history replies, resolved when fixed.
- The summary comment lists every finding, line-level and PR-level alike, with a
  link to its thread; fixed ones are struck through.
- A human resolving a gate thread by hand does not close or override the
  finding. The gate leaves the thread resolved (no fights over UI state) and
  keeps the finding in the summary as open; overrides go through commands.

Verified (see `pr-gate/docs/platform-notes.md`): the workflow `GITHUB_TOKEN`
may resolve and unresolve review threads only with `contents: write`; with
`contents: read` GraphQL returns FORBIDDEN. The standard setup grants
`contents: write`. If a repository keeps `contents: read`, the gate degrades:
it still posts the "Fixed in …" / "Reopened in …" replies and updates the
summary, skips resolving, and the summary's notices say that threads are not
resolved without `contents: write`.

### Failures of the gate itself

When the model call fails, times out, or returns output that fails validation,
the `on-error` input decides:

- `pass` (default): the check succeeds; the summary comment says the gate could
  not evaluate the PR and why. Rationale: the gate offloads reviewers; a reviewer
  still sees the PR, so a model provider outage must not stall merges.
- `fail`: the check fails with a "gate error, re-run" message.

### Overrides by comment command

Modelled on Dependabot's comment commands. Slash syntax, not `@pr-gate`, so no
real GitHub account named `pr-gate` gets notified.

| Command | Effect |
|---------|--------|
| `/pr-gate override <rule> [: reason]` | Blocking findings of `<rule>` become advisory on this PR. |
| `/pr-gate override F<n> [: reason]` | Only finding `F<n>` becomes advisory. |
| `/pr-gate revoke <rule> \| F<n>` | Removes the override. |
| `/pr-gate rerun` | Re-evaluates the PR with the model (sets a flag in the state; the re-triggered gate run sees it and skips the stored-findings shortcut). |

- Each finding gets a short ID (`F1`, `F2`, …), shown in the summary comment and
  in its inline comment. Targets are told apart by form: `F<n>` is a finding,
  anything else a rule ID.
- Commands are accepted in any PR conversation comment and in replies to the
  gate's inline comments; in an inline reply the target may be omitted
  (`/pr-gate override: reason` overrides that finding).
- Finding overrides across new pushes: findings keep their ID across follow-up
  runs (see "Follow-up runs"), so a finding override stays on its finding until
  revoked or the finding is fixed. A rule override also applies to new findings
  of that rule.
- Who may: users with at least the permission in input `override-permission`
  (default `write`). The PR author may use only `rerun`: it waives nothing,
  while an override would let them pass their own PR. Others get a reply
  explaining why the command was ignored.
- An override is recorded in the summary comment state with user, reason and
  time, and shown in the summary ("overridden by @user: reason"). A rule
  override sticks for the life of the PR, across new pushes, until revoked; a
  finding override stays on its finding until revoked or the finding is fixed.
  Fixing a finding clears its override, so a reopened finding is blocking
  again. Overridden findings are still reported, as advisory.
- A command may save an override while a gate run is in progress. Before
  writing, the gate re-reads the summary and takes every override (per finding
  and per rule) that changed since the run started; for the others it keeps its
  own value, so an override cleared on fix is not restored.
- The action replies to the command comment to confirm or reject it, and for a
  finding with a thread, also records the override or revoke in that thread.
- Clearing the check: a comment-triggered run cannot change the PR's existing
  check, so after recording an override or revoke the action re-runs the latest
  gate run for the PR's head SHA via the Actions API. That re-run reuses stored
  findings (no model call) and applies the new overrides.
- Mode detection: the same action handles both events; on `issue_comment` /
  `pull_request_review_comment` it runs in command mode, on `pull_request` in
  gate mode.

Direct use of the action (the reusable workflow below wraps this):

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

## Security

- OpenCode keeps a database under `HOME` that holds the prompt, PR content
  included. The default `HOME` of a container action, `/github/home`, is a
  host folder the runner user cannot clean after a root process wrote to it,
  so the agent gets a private `HOME` in the container, removed after each run.
- The agent reads untrusted PR content, so it gets read-only tools only, no
  `GITHUB_TOKEN`, and in its environment only the OpenRouter key, and that
  only for `openrouter/` models. The action's own
  code holds the GitHub token and does all writing.
- Thread replies are fed to the agent on follow-up runs, so an author could
  try to talk the agent into marking a finding fixed. Mitigations: the prompt
  treats discussion as context only, a `fixed` verdict must name the change that
  fixed it, and severity changes come only from permitted override commands.
  Residual risk accepted: a wrong `fixed` verdict is visible in the thread and
  summary, and `/pr-gate rerun` re-checks.
- Fork PRs are skipped, so the workflow never needs `pull_request_target`.
- Required workflow permissions: `contents: write` (only to resolve finding
  threads; `contents: read` works with a notice), `pull-requests: write`,
  `actions: write` (to re-run the gate after an override). The token stays in
  the action's own code; the agent never sees it.
- Comment-triggered runs use the workflow from the default branch and never run
  the agent on command text; commands are parsed by the action's own code and the
  commenter's permission is checked via the API before anything is changed.
- On comment events, the action checks out nothing from the PR and does not call
  the model; it only updates state and triggers the re-run.

## Packaging and repository layout

- Action lives in `pr-gate/` in this repository and is used as
  `Labs64/actions/pr-gate@v1`.
- Docker container action using a pre-built image
  `ghcr.io/labs64/pr-gate:<version>` referenced from `action.yml`, so runners
  pull instead of build.
- Image contents: Node runtime, OpenCode at a pinned version, the action's own
  code (TypeScript, my call: the same ecosystem OpenCode ships in, and
  first-class GitHub API clients), built-in rule definitions.
- A workflow in this repository builds and publishes the image and moves the
  `v1` tag on release.

### Reusable workflow (standard setup)

Repositories do not use the action directly by default; they call a reusable
workflow, `Labs64/actions/.github/workflows/pr-gate.yml` (`on: workflow_call`),
which holds the job: event filter, concurrency, checkout and the action step.

- The checkout goes into `.pr-gate/repo`, a folder of the workspace that no
  other job uses, and the action gets it as `path`. On a self-hosted runner the
  jobs of a repository share one workspace, and a container job running as root
  can leave files there that a checkout on the host cannot remove
  (actions/runner#434). A folder of its own keeps the gate independent of other
  jobs without changing them.
- `pull_request` runs check out the PR's head commit, not the merge commit that
  `actions/checkout` picks by default, so the files the agent reads match the
  lines its findings point at. Comment runs keep the event's default ref.

- The default model is a free OpenCode model and needs no key. For
  `openrouter/` models, the OpenRouter key is an org-level secret named
  `PR_GATE_OPENROUTER_API_KEY` (action-prefixed), made available to all org repositories. Callers pass it
  with `secrets: inherit`; the reusable workflow references it by name, so no
  repository names the key. GitHub requires secrets to be passed explicitly to
  an action, so this is the closest to zero configuration.
- The workflow also declares the secret under `workflow_call.secrets`
  (optional), so a repository can pass a different key explicitly.
- Every action input except the key, the token and `path` (set by the
  workflow) is mirrored as a `workflow_call` input with an empty default (empty = the action's default),
  plus `runs-on` (default `ubuntu-latest`; a JSON array of labels is accepted
  for self-hosted runners).
- Triggers and permissions stay in the caller: a called workflow cannot grant
  itself more permissions than the caller gives it.

Caller (the whole per-repository setup):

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

Not chosen for now: org rulesets that require a central workflow on every
repository with no per-repository file; whether `secrets: inherit` and the
comment triggers work there is unverified.

## Left to the builder

- Prompt wording, and how the diff is truncated for very large PRs (the agent can
  still read files from the checkout).
- Exact OpenCode configuration for read-only permissions and model selection.
- Test strategy: unit tests for config parsing, size counting and comment
  rendering; a fixture-based end-to-end run against a test repository.
- Which lockfile names make up the default `size-exclude` list.
