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
```

CI (`pr-gate-ci.yml`) runs typecheck, tests and the image build. Run typecheck and tests before declaring work done.

## Conventions

- Dependencies are pinned to exact versions. Keep it that way, and update `package-lock.json` with them.
- GitHub access goes through the port in `src/github/port.ts`. Keep logic in the pure modules and tests against a fake port. Only `octokit-port.ts` talks to the API.
- Agent output is untrusted. It is redacted and neutralized before it reaches comments (`redact.ts`, `text.ts`). Keep that in any new output path.
- The summary comment must stay within GitHub's size limit. Anything that adds to it needs to work with the existing shortening.
- The OpenRouter key reaches the agent only for `openrouter/` models. Do not widen that.
- Built-in rules live in `src/rules/builtin.ts`. A rule change needs matching updates in the README's rule list and in the tests.
- Changing an input means changing `action.yml`, the reusable workflow `.github/workflows/pr-gate.yml` and the README inputs table together. `test/action-yml.test.ts` checks part of this.
- Keep the Dockerfile's OpenCode version pinned. Changing it means re-verifying `platform-notes.md`.

## Documentation

Each fact lives in one document. Link instead of copying. User-facing behaviour goes in `pr-gate/README.md`, design intent in the spec, repository layout and release steps in the root README. Update the document that owns a fact when you change it.

## Releases

Do not push tags or move the `v<major>` tag. The release steps are in the root README, and the maintainer performs them.

## Git

- Commit messages are a single line, in the imperative, saying what changed and why. No body.
- Never add `Co-Authored-By` or "Generated with Claude Code" lines to commits or pull request descriptions.
- Commit or push only when asked.
