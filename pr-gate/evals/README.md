# Evaluations

Pull requests with known verdicts, run through the whole gate with a real model. Run them before and after changing the prompt, a built-in rule, the default model or the OpenCode version. Only GitHub is replaced; prompt, agent, parsing and split threshold are the real ones.

`npm test` checks the cases themselves without a model.

## Running

Needs the `opencode` CLI on the `PATH`, at the version pinned in the [Dockerfile](../Dockerfile). From `pr-gate/`:

```sh
npm run evals                         # every case 3 times, default model
npm run evals -- -t sweep             # cases whose name contains "sweep"
EVAL_RUNS=5 EVAL_MODEL=openrouter/<id> OPENROUTER_API_KEY=... npm run evals
```

| Variable | Default | Meaning |
|----------|---------|---------|
| `EVAL_MODEL` | the action's default model | `opencode/<model>` or `openrouter/<model>`. |
| `EVAL_RUNS` | `3` | Runs per case. |
| `EVAL_TIMEOUT_MINUTES` | `5` | Limit for one run. |
| `OPENROUTER_API_KEY` | empty | Required for `openrouter/` models. |

## Reading the result

- All runs of a case pass: stable.
- Some fail: the model is unsure. Compare with the same case before your change.
- All fail: wrong verdict. The message shows the findings that differ from the expected ones.
- "No evaluation, the agent failed": a provider error, a timeout or an answer that is not valid JSON. It says nothing about the verdict, but in production such a run is decided by `on-error`.

## Adding a case

Create `cases/<name>/` with the files before the pull request in `base/`, the added and changed files in `head/`, and a `case.yml`. [`case.ts`](case.ts) documents its fields. Deleted files are not supported.

- `why` says what the case guards. The model does not see it, nor the case name.
- `parts` groups the changed files into the split a reviewer could propose, whether right or wrong. Each part needs at least 30 changed lines, because the threshold would otherwise turn a wrong finding into an advisory one.
- `previous` lists the findings of earlier reviews, which makes the case a follow-up run. They get the IDs `F1`, `F2` and so on, and `expect.previous` gives the status each must have afterwards.
- `expect.blocking` lists exactly the rules that must block. `expect.absent` lists rules that must not even be advisory.
- A wrong verdict on a real pull request is a good source: reduce it to a small case first, without private code.
