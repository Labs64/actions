# Labs64 Actions

Reusable GitHub Actions and workflows for Labs64 projects.

## Actions

- [pr-gate](pr-gate/README.md): checks pull requests against built-in and repository rules with an AI agent. Setup, inputs, rules and commands are in its README.

## Repository layout

| Path | Content |
| --- | --- |
| `pr-gate/` | The `pr-gate` action: `action.yml`, the TypeScript source in `src/`, tests in `test/`, evaluation cases for real models in `evals/`, the `Dockerfile` and the OpenCode config. |
| `.github/workflows/pr-gate.yml` | Reusable workflow that repositories call. |
| `.github/workflows/pr-gate-ci.yml` | Typechecks and tests `pr-gate` and builds its image (without pushing) on changes to it. |
| `.github/workflows/pr-gate-selftest.yml` | Runs `pr-gate` on this repository's own pull requests. |
| `.github/workflows/pr-gate-release.yml` | On a `v<major>.<minor>.<patch>` tag, pushes the image to `ghcr.io/labs64/pr-gate` and moves the `v<major>` tag. |
| `docs/superpowers/` | Design spec and implementation plan for `pr-gate`. |

## Releasing

The repository has one version for all actions: a `v<major>.<minor>.<patch>` tag releases everything in it. Today that is `pr-gate`: set the image tag in `pr-gate/action.yml` to the new version, then push the tag. The release workflow fails if the two differ. Only a final release (no prerelease suffix) that is the highest one within its major moves the `v<major>` tag that callers pin to.

## License

Licensed under the Apache License 2.0. See [LICENSE](LICENSE).
