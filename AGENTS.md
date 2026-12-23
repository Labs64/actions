# AGENTS.md

Guidance for AI agents working in this repository. For what the repository contains, see [README.md](README.md). Do not repeat its content here.

## Project

`pr-gate`, today the only action here, is TypeScript on Node 24, run as a Docker container action. Read its [design](pr-gate/docs/design.md) before changing behaviour; it holds the non-goals and the decisions not to reverse.

## Commands

Run from `pr-gate/`:

```sh
npm ci
npm run typecheck   # tsc --noEmit, includes tests
npm test            # vitest run
npm run build       # tsc to dist/
docker build .      # the image CI builds without pushing
npm run evals       # verdicts of a real model on known cases, see evals/README.md
```

CI (`pr-gate-ci.yml`) runs typecheck, tests and the image build. Run typecheck and tests before declaring work done.

## Conventions

- Dependencies are pinned to exact versions. Keep it that way, and update `package-lock.json` with them.
- GitHub access goes through the port in `src/github/port.ts`. Keep logic in the pure modules and tests against a fake port. Only `octokit-port.ts` talks to the API.
- Agent output is untrusted. It is redacted and neutralized before it reaches comments (`redact.ts`, `render.ts`). Keep that in any new output path.
- The summary comment must stay within GitHub's size limit. Anything that adds to it needs to work with the existing shortening.
- The OpenRouter key reaches the agent only for `openrouter/` models. Do not widen that.
- Built-in rules live in `src/rules/builtin.ts`. A rule change needs matching updates in the README's rule list and in the tests.
- Changes to what the model gets or runs on need an evaluation before and after, see [pr-gate/evals/README.md](pr-gate/evals/README.md).
- Changing an input means changing `action.yml`, the reusable workflow `.github/workflows/pr-gate.yml` and the README inputs table together. `test/action-yml.test.ts` checks part of this.
- Keep the Dockerfile's OpenCode version pinned. Changing it means re-verifying the [platform notes](pr-gate/docs/platform-notes.md).

## Documentation

Each fact has one home. Everywhere else, link to it instead of copying.

| Topic | Home |
| --- | --- |
| What `pr-gate` does and how to use it: setup, inputs, models, rules, findings, commands, permissions | [pr-gate/README.md](pr-gate/README.md) |
| Why: goals, non-goals, decisions, rejected alternatives, security, accepted risks | [pr-gate/docs/design.md](pr-gate/docs/design.md) |
| Verified behaviour of OpenCode and GitHub | [pr-gate/docs/platform-notes.md](pr-gate/docs/platform-notes.md) |
| Evaluations: when, how, adding cases | [pr-gate/evals/README.md](pr-gate/evals/README.md) |
| Repository layout, versioning, releases | [README.md](README.md) |
| Rules for working in this repository | this file |
| Rule texts, prompt, output schema, agent permissions | the source; do not copy them into documents |

With every change:

- Update the home of each fact the change affects, in the same change, and remove what it makes stale, here too.
- Document what is on the branch, not plans or history. Mark what is not verified.
- Specs and plans of a session (for example `docs/superpowers/`) are working files. Before the work is merged, move what lasts (decisions, rejected alternatives, accepted risks, open checks) into the homes above and delete them. None may reach `main`; git history keeps them.
- A new topic gets one home and a row in this table.

## Releases

Do not push tags or move the `v<major>` tag; the maintainer releases. Do not introduce per-action tags. Steps and versioning are in the [root README](README.md#releasing).

## Git

- Commit messages are a single line, in the imperative, saying what changed and why. No body.
- Never add `Co-Authored-By` or "Generated with Claude Code" lines to commits or pull request descriptions.
- Commit or push only when asked.
- Update a pull request branch by rebasing it on its base, not by merging the base in, and push with `--force-with-lease`. When a stacked pull request's parent was squash-merged, drop the parent's commits in the rebase. Do not rewrite a branch that someone else has pushed to.
