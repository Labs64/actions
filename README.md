# Labs64 Actions

Reusable GitHub Actions and workflows for Labs64 projects.

## Actions

- [pr-gate](pr-gate/README.md): checks pull requests against built-in and repository rules with an AI agent. Setup, inputs, rules and commands are in its README.

## Repository layout

| Path | Content |
| --- | --- |
| `pr-gate/` | The `pr-gate` action: `action.yml`, the TypeScript source in `src/`, tests in `test/`, evaluation cases for real models in `evals/`, design and platform notes in `docs/`, the `Dockerfile` and the OpenCode config. |
| `.github/workflows/pr-gate.yml` | Reusable workflow that repositories call. |
| `.github/workflows/pr-gate-ci.yml` | Typechecks and tests `pr-gate` and builds its image (without pushing) on changes to it. |
| `.github/workflows/pr-gate-selftest.yml` | Runs `pr-gate` on this repository's own pull requests. |
| `.github/workflows/pr-gate-release.yml` | On a `v<major>.<minor>.<patch>` tag, pushes the image to `ghcr.io/labs64/pr-gate` and moves the `v<major>` tag. |

## Releasing

The repository has one version for all actions: a `v<major>.<minor>.<patch>` tag releases everything in it. Today that is `pr-gate`: set the image tag in `pr-gate/action.yml` and in `pr-gate/test/action-yml.test.ts` to the new version, merge that, then push the tag. The release workflow fails if the tag and `action.yml` differ. Only a final release (no prerelease suffix) that is the highest one within its major moves the `v<major>` tag that callers pin to.

A new action's image package has to be made public by hand after its first push, because runners pull it anonymously and the workflow token cannot change its visibility.

This repository is an internal collection and incubator for actions. If the shared version starts to hurt, the plan is prefixed tags per action (`<action>/v1.0.0`). An action mature enough for the Marketplace moves to its own repository, because the Marketplace needs `action.yml` at the repository root. When a second action is added, `pr-gate-release.yml` has to build every action's image and check each `action.yml` against the tag.

## License

Licensed under the Apache License 2.0. See [LICENSE](LICENSE).
