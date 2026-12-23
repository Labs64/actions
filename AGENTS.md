# AGENTS.md

Guidance for AI agents working in this repository. For what the repository contains, see [README.md](README.md). Do not repeat its content here.

## Project

`Labs64/actions` holds reusable GitHub Actions. Today it has one, `pr-gate` (TypeScript on Node 24, run as a Docker container action). Its behaviour and non-goals are in [docs/superpowers/specs/2026-12-16-pr-gate-design.md](docs/superpowers/specs/2026-12-16-pr-gate-design.md). Read the spec before changing behaviour. User-facing documentation is in [pr-gate/README.md](pr-gate/README.md). Verified facts about OpenCode and the platform are in [pr-gate/docs/platform-notes.md](pr-gate/docs/platform-notes.md).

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
- Agent output is untrusted. It is redacted and neutralized before it reaches comments (`redact.ts`, `text.ts`). Keep that in any new output path.
- The summary comment must stay within GitHub's size limit. Anything that adds to it needs to work with the existing shortening.
- The OpenRouter key reaches the agent only for `openrouter/` models. Do not widen that.
- Built-in rules live in `src/rules/builtin.ts`. A rule change needs matching updates in the README's rule list and in the tests.
- After changing the prompt, a built-in rule, the default model or the OpenCode version, run the evaluations ([pr-gate/evals/README.md](pr-gate/evals/README.md)) and compare with the results before the change.
- Changing an input means changing `action.yml`, the reusable workflow `.github/workflows/pr-gate.yml` and the README inputs table together. `test/action-yml.test.ts` checks part of this.
- Keep the Dockerfile's OpenCode version pinned. Changing it means re-verifying `platform-notes.md`.

## Documentation

Each fact lives in one document. Link instead of copying. User-facing behaviour goes in `pr-gate/README.md`, design intent in the spec, repository layout and release steps in the root README. Update the document that owns a fact when you change it.

## Releases and versioning

Do not push tags or move the `v<major>` tag. The release steps are in the root README, and the maintainer performs them.

This repository is an internal collection and incubator for actions, with one shared version: a repo-wide `v<major>.<minor>.<patch>` tag releases every action. Do not introduce per-action tags. If a shared version starts to hurt, the plan is prefixed tags per action (`<action>/v1.0.0`). An action mature enough for the Marketplace moves to its own repository, because the Marketplace needs `action.yml` at the repository root. When a second action is added, extend `pr-gate-release.yml` to build every action's image and check each `action.yml` against the tag.

## Git

- Commit messages are a single line, in the imperative, saying what changed and why. No body.
- Never add `Co-Authored-By` or "Generated with Claude Code" lines to commits or pull request descriptions.
- Commit or push only when asked.
- Update a pull request branch by rebasing it on its base, not by merging the base in, and push with `--force-with-lease`. When a stacked pull request's parent was squash-merged, drop the parent's commits in the rebase. Do not rewrite a branch that someone else has pushed to.
