# pr-gate design

Why pr-gate is built the way it is: goals, decisions, rejected alternatives and accepted risks. What it does is in the [README](../README.md), verified OpenCode and GitHub behaviour is in the [platform notes](platform-notes.md). "User decision" marks a choice the maintainers made explicitly; do not reverse one without asking.

## Purpose

Reviewers spend time on pull requests that should not have reached them in their current shape: too big, mixing several concerns, or mixing cleanup with functional change. pr-gate stops those before a human opens them. It is meant to grow into a general AI-based gate with more rules, including ones that need the code around the change.

Goals:

- Report the no-go cases where the author sees them, and block the merge for blocking findings only.
- Every rule can be switched off or re-graded, and repositories can add their own.
- Run on GitHub-hosted and self-hosted Linux runners.
- Work without a key by default (user decision: free OpenCode models by default, OpenRouter optional).

Non-goals:

- Line-by-line code review, style linting, or anything a linter already does.
- Changing code, pushing commits or approving pull requests.
- macOS or Windows runners: a Docker container action runs on Linux only.
- Pull requests from forks.

What it must not become:

- A gate authors learn to ignore: noisy, inconsistent, or blocking on mechanical changes. A few well-reasoned findings beat many weak ones.
- An agent that pull request content can steer into writing to the repository or leaking secrets.

## Architecture

The action has two modes. On `pull_request` it collects the pull request, asks the agent, reconciles the answer with the stored findings, updates threads and summary, and sets the verdict. On comment events it parses a command, checks the commenter's permission, updates the stored state and re-runs the gate; it never calls the model.

The agent only investigates and returns JSON. Size counting, severities, comments and the verdict are the action's own code. The core (rules, size, state, reconcile, render, command parsing) is pure; GitHub and OpenCode sit behind `src/github/port.ts` and `runAgent`, so the flow is tested with fakes.

- **Harness:** OpenCode, because it works with any OpenRouter model, has a non-interactive JSON mode and can be restricted to read-only tools. It is pinned in the image, so its fast release pace cannot change behaviour between runs. Rejected: Claude Code headless through OpenRouter (tied to one model vendor in practice, not open source) and an own agent loop (rebuilds a harness piece by piece as the gate grows).
- **Packaging:** a pre-built image, so runners pull instead of build. The container runs as root because container actions need that to access `GITHUB_WORKSPACE`.
- **Inputs** reach the container as `PRGATE_<NAME>` through `runs.env`, which avoids relying on hyphenated `INPUT_*` names in Docker actions.

## Rules

The rule texts the agent reads are in [`src/rules/builtin.ts`](../src/rules/builtin.ts), their effect in the README under [Built-in rules](../README.md#built-in-rules).

**Concerns.** A concern is a specific problem or feature, judged from the changes. Judging it from the description first was rejected, because a broad label ("hardening", "robustness") would merge unrelated goals. One defect or change repeated across the codebase is one concern, even when each place could be merged alone (user decision); different defects that only share a category are not. Parts may share files, but parts that depend on each other are not a clear split.

**Cleanup.** Cleanup or refactoring mixed with a functional change is a case of `single-concern`, not a rule of its own (user decision): both ask for the same split and have the same threshold. `no-mixed-cleanup` remains an alias in commands and saved state, so open pull requests keep working. Accepted consequence: an old override that was meant for cleanup only now covers all of `single-concern`. The `rules` input does not accept the old name (user decision), so an old setting cannot switch off or weaken the whole rule.

**Split threshold.** A split is worth it only when each part is big enough to review alone (user decision).

- The threshold is absolute (user decision). A relative one was rejected as harder to predict.
- A part's size is the sum of its files, and a file listed under several parts counts fully in each (user decision). This errs towards reporting. A per-part estimate from the agent was left out.
- A finding under the threshold becomes advisory instead of being dropped.
- A shortened summary can drop the split from the saved state. The finding then keeps the last measured size: blocking an advisory finding because its data was lost would be wrong. Accepted risk: a part that grows afterwards is not noticed.
- A split with fewer than two parts, or with a part that names no file of the pull request, cannot be measured and keeps the rule's severity.

**Test data.** Files that tests only read are skimmed, not reviewed line by line, so they do not count as size (user decision). The agent names them, because usage decides, not a folder name. The action subtracts them and downgrades the finding only when the rest is within the limit, so the agent's opinion of the size cannot do that alone. An entry that matches no file changes nothing. Excluding fixture folders by default was rejected: it misses other folders and hides their diffs from the agent. Accepted risk: code mislabelled as test data, which is why the summary lists the entries.

**Repository rules** cannot shadow a built-in rule by reusing its ID; that would change a known rule silently.

## Agent output

The schema is in [`src/agent/output.ts`](../src/agent/output.ts), the instructions in [`src/agent/prompt.ts`](../src/agent/prompt.ts).

- Severities come from the configuration, not from the model. The exceptions are the downgrades to advisory: mechanical size, which the agent decides, and test data and small splits, which the action measures.
- Findings for unknown or disabled rules are dropped.
- An open finding the agent does not mention stays open, so none disappears silently.
- A `fixed` verdict must say what fixed it.
- Only one `pr-size` finding is open, because a pull request has one size. A repeated one is merged into the open one, which keeps its ID and override; otherwise an accepted size would block again under a new ID. The merge can end "mechanical" but not set it, so a contradictory answer blocks. Duplicates in a saved state are merged the same way, and their threads say into which finding.
- At most 10 findings are unresolved at a time (user decision). The rest are only counted.
- Long texts are shortened, not rejected, and the summary is shortened in steps to stay within GitHub's comment limit. The last step saves the state without fixed findings.
- The diff in the prompt is cut at a fixed size; the agent can read the remaining files from the checkout.

## Follow-up runs

The agent does not start over after a push. It gets all previous findings, the replies in their threads and the full diff, and gives a verdict on each previous finding. Findings keep their ID, so overrides stay on them and no fingerprint matching is needed. Fixed findings are included so the agent can report one that came back.

The agent does not get the diff since the last reviewed commit (user decision). After a merge of the base branch, that diff holds changes that are not part of the pull request, and the agent reported them as a concern of their own. The rules apply to the whole pull request, so the full diff is enough to judge a previous finding. Accepted consequence: the agent does not see what the last push changed.

Resuming the agent's own session was rejected: runners are ephemeral, so the session would have to be stored between runs, and the structured context does the same at a fraction of the size.

State lives in a hidden marker in the summary comment, so the gate needs no storage of its own. If the marker is missing or unreadable, the gate starts fresh, with new IDs above any still visible in the comment.

Gate runs on one pull request queue and are never cancelled, because a cancelled run could open threads without saving them. Comment runs do not wait for them, so a command can write the state during a gate run. The gate re-reads the comment before writing and takes over the overrides that changed since it started; for the others it keeps its own value, so an override cleared by a fix is not restored.

## Threads

GitHub can only resolve threads attached to a file, so a finding about the whole pull request is anchored to the most relevant file and says so. When GitHub rejects the position, the gate falls back to the file, then to the first changed file, and last to the summary only.

Unchanged findings get no reply, to keep threads quiet. A thread resolved by hand stays resolved, because the gate should not fight over it, but the finding stays open: only a change or an override closes it.

## Failures

`on-error` defaults to `pass`: the gate offloads reviewers, and a reviewer still sees the pull request, so an outage of the model provider must not stall merges. A configuration error always fails the run.

## Commands

- `/pr-gate` instead of `@pr-gate`, so no GitHub account of that name is notified.
- The pull request author may not override, because that would let them pass their own pull request. They may ask for a new review: a re-run waives nothing, and a reset shows what it cleared.
- A reset exists because a finding closes only when the code changes, so a misfiled or duplicate one would otherwise need an override. The review runs without the earlier findings, so they cannot steer it, and clears them only when it succeeds, so an outage does not lose them.
- Accepted risk of a reset: the model's answers vary between runs, so a valid finding can be lost. Authors may still use it, without a limit per commit, because the summary shows what was cleared and by whom (user decision).
- A comment-triggered run cannot change the pull request's existing check. The action therefore re-runs the latest gate run for the head commit, which applies the override to the stored findings.

## Security

The agent reads untrusted content: the diff, the description and thread replies.

- It gets read-only tools inside the checkout, set in the system config [`opencode/opencode.json`](../opencode/opencode.json). Project configuration is disabled, so a pull request cannot widen them.
- Its environment holds `PATH`, `OPENCODE_*` settings and a private `HOME`, plus the OpenRouter key for `openrouter/` models only. It never gets a GitHub token; the action's own code does all writing.
- OpenCode's database holds the prompt. The default `HOME` of a container action is a folder on the host, which the runner user cannot clean after root wrote to it, so each run gets a `HOME` inside the container that is deleted afterwards.
- Agent output is redacted and neutralized before it is posted, so it cannot leak the key or token, mention people or forge the state marker.
- Fork pull requests are skipped, so `pull_request_target` is never needed.
- Commands are parsed by the action's own code. Permissions are checked through the API before anything changes, and nothing from the pull request is checked out.

Accepted risk: a reply could talk the agent into a wrong `fixed` verdict. The prompt treats replies as context, not authority, the verdict and its reason are visible in thread and summary, and `/pr-gate rerun` checks again. A reply alone never waives a finding; that takes an override or a reset, both visible in the summary.

## Reusable workflow

Repositories call a reusable workflow, so each needs only a short caller file and no repository names the key. Not chosen for now: organization rulesets that require a central workflow without any file per repository. Whether `secrets: inherit` and the comment triggers work there is unverified.

It checks out the head commit instead of the merge commit `actions/checkout` picks by default, so the files the agent reads match the lines its findings point at. Comment runs keep the event's ref, because commands read the rules file to validate rule IDs.

It checks out into a folder of its own because of root-owned files on self-hosted runners (see [Self-hosted runners](../README.md#self-hosted-runners)); `actions/checkout` cleans only the folder it is given. Rejected:

- Resetting ownership with `docker run ... chown`: breaks runners with rootless Docker and needs Docker on the host.
- Running the gate job in a container: fixes only callers that opt in, and leaves root-owned files for later host jobs.
- Fetching the tree inside the action: more code, and a tarball honours `export-ignore`, which can hide folders such as `/tests` and `/.github`.
- Requiring callers to check out first: a reusable workflow is its own job, so they cannot.

Fixing the runner itself (cleanup hook, ephemeral runners, rootless Docker) is the general solution and remains the runner owner's choice.

## Not verified

No result is recorded for these checks on a real self-hosted runner:

- After a container job left root-owned files in the workspace, the gate's checkout succeeds and `.pr-gate/repo` belongs to the runner user.
- After a gate run, `_work/_temp/_github_home` holds no `.local/share/opencode`.
