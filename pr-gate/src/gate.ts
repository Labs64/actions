import { type AgentOutput, AgentOutputError, parseAgentOutput } from './agent/output.js'
import { type ThreadReply, buildPrompt } from './agent/prompt.js'
import { AgentRunError, type runAgent as RunAgent } from './agent/run-opencode.js'
import { meetsPermission } from './commands/parse.js'
import type { GitHubPort, PullInfo } from './github/port.js'
import { reconcile, type ThreadAction } from './reconcile.js'
import { blankForReset, completeReset } from './reset.js'
import { neutralize, renderSummary, renderThreadBody } from './render.js'
import { redactSecrets } from './redact.js'
import type { Rule } from './rules/builtin.js'
import { loadRules } from './rules/load.js'
import { countSize, linesWithoutTestData, type PrFile, sizeExcluder, smallestPartLines } from './size.js'
import { type Finding, type State, decodeState, verdict } from './state.js'
import type { Config, RepoRole } from './types.js'

export const CONTENTS_WRITE_NOTICE =
  'Finding threads are not resolved automatically: grant the workflow `contents: write` to enable it.'
export const THREADS_NOT_UPDATED_NOTICE =
  'Some finding threads could not be updated; see the workflow log for details.'

export interface Logger {
  info(msg: string): void
  warning(msg: string): void
}

export interface GateDeps {
  config: Config
  gh: GitHubPort
  runAgent: typeof RunAgent
  readFile: (p: string) => Promise<string | null>
  pr: number
  now: () => string
  log: Logger
}

export interface GateResult {
  verdict: 'pass' | 'fail' | 'skipped'
  summary: string
}

export async function runGate(deps: GateDeps): Promise<GateResult> {
  const { config, gh, pr: n, log } = deps
  const pull = await gh.getPull(n)
  if (pull.headRepo !== pull.baseRepo) {
    log.info('Skipping: pull request from a fork.')
    return { verdict: 'skipped', summary: 'Skipped: pull request from a fork.' }
  }
  if (pull.draft) {
    log.info('Skipping: draft pull request.')
    return { verdict: 'skipped', summary: 'Skipped: draft pull request.' }
  }

  const notices: string[] = []
  const active = await loadRules(deps, notices)

  const files = await gh.listFiles(n)
  const size = countSize(files, config.sizeExclude)
  const sizeOverLimit = size.lines > config.sizeLimit

  const decoded = decodeState((await gh.findSummaryComment(n))?.body ?? null)
  if (decoded.warning) notices.push(decoded.warning)
  let state = decoded.state
  const rerunAtStart = state.forceRerun === true
  const reset = state.reset
  let agentFailed = false

  if (state.lastReviewedSha === pull.headSha && !state.forceRerun && !reset) {
    log.info(`Head ${pull.headSha.slice(0, 7)} was already reviewed; skipping the review.`)
  } else {
    const modelRules = active.filter((r) => r.id !== 'pr-size' || sizeOverLimit)
    // The earlier findings stay in `state`: they are cleared only when this review succeeds.
    const base = reset ? blankForReset(state) : state
    let out: AgentOutput | null = null
    try {
      if (modelRules.length === 0) log.info('No active rule needs the model; skipping the agent.')
      else if (files.length === 0) log.info('The pull request changes no files; skipping the agent.')
      else out = await review(deps, pull, files, size, base, modelRules)
    } catch (e) {
      if (!(e instanceof AgentRunError || e instanceof AgentOutputError)) throw e
      const message = redactSecrets(e.message, [config.openrouterApiKey, config.githubToken])
      log.warning(`Review agent failed: ${message}`)
      state = { ...state, lastError: message }
      agentFailed = true
    }
    if (!agentFailed) {
      const result = reconcile(base, out, {
        headSha: pull.headSha,
        rules: active,
        sizeOverLimit,
        size: { lines: size.lines, limit: config.sizeLimit },
        now: deps.now(),
        split: {
          smallestPart: (split) => smallestPartLines(split, files, config.sizeExclude),
          minLines: config.splitMinLines,
        },
        linesWithoutTestData: (testData) => linesWithoutTestData(testData, files, config.sizeExclude),
      })
      let { actions } = result
      let threadsOf = result.state.findings
      const before = state.findings
      state = result.state
      if (reset) {
        const done = completeReset(state, before, reset, pull.headSha)
        state = done.state
        actions = [...done.actions, ...actions]
        threadsOf = [...done.cleared, ...threadsOf]
      }
      await applyActions(deps, pull.headSha, files[0]?.path, threadsOf, actions, notices)
    }
  }

  state = await mergeBeforeWrite(deps, decoded.state, state, rerunAtStart)

  const summary = renderSummary(state, active, {
    threadUrl: (f) => (f.thread ? gh.threadUrl(n, f.thread.commentId) : undefined),
    notices,
    agentFailed,
  })
  await gh.upsertSummaryComment(n, summary)

  const result = agentFailed ? (config.onError === 'pass' ? 'pass' : 'fail') : verdict(state, active)
  return { verdict: result, summary }
}

async function review(
  deps: GateDeps,
  pull: PullInfo,
  files: PrFile[],
  size: { lines: number; files: number },
  state: State,
  rules: Rule[],
): Promise<AgentOutput> {
  const { config, gh, pr: n } = deps
  const last = state.lastReviewedSha
  const sinceLast = last !== undefined && last !== pull.headSha ? await gh.compare(last, pull.headSha) : null
  const prompt = buildPrompt({
    rules,
    pr: { title: pull.title, body: pull.body, commits: pull.commits },
    size: { lines: size.lines, files: size.files, limit: config.sizeLimit },
    files,
    previous: state.findings,
    discussion: await discussion(deps, state.findings),
    ...(last !== undefined ? { lastReviewedSha: last } : {}),
    sinceLast,
    excluded: sizeExcluder(config.sizeExclude),
    splitMinLines: config.splitMinLines,
  })
  const text = await deps.runAgent(prompt, {
    model: config.model,
    apiKey: config.openrouterApiKey,
    cwd: config.repoDir,
    timeoutMs: config.timeoutMinutes * 60_000,
  })
  // The agent could read a secret from somewhere and echo it; nothing it says may carry one.
  return parseAgentOutput(redactSecrets(text, [config.openrouterApiKey, config.githubToken]))
}

async function discussion(deps: GateDeps, findings: Finding[]): Promise<Map<string, ThreadReply[]>> {
  const out = new Map<string, ThreadReply[]>()
  const threaded = findings.filter((f) => f.thread !== undefined)
  if (threaded.length === 0) return out
  const { gh, pr: n, config } = deps
  const replies = await gh.threadReplies(
    n,
    threaded.map((f) => f.thread!.commentId),
  )
  const roles = new Map<string, Promise<RepoRole>>()
  const role = (login: string): Promise<RepoRole> => {
    if (!roles.has(login)) roles.set(login, gh.permission(login))
    return roles.get(login)!
  }
  for (const f of threaded) {
    const list: ThreadReply[] = []
    for (const r of replies.get(f.thread!.commentId) ?? []) {
      list.push({ ...r, canOverride: meetsPermission(await role(r.author), config.overridePermission) })
    }
    if (list.length > 0) out.set(f.id, list)
  }
  return out
}

async function applyActions(
  deps: GateDeps,
  headSha: string,
  fallbackPath: string | undefined,
  findings: Finding[],
  actions: ThreadAction[],
  notices: string[],
): Promise<void> {
  const { gh, pr: n } = deps
  const byId = new Map(findings.map((f) => [f.id, f]))
  let forbidden = false
  let failed = false

  // A GitHub error on one thread must not lose the thread refs already opened in this run:
  // the summary still has to be written, or the next run would open duplicate threads.
  const attempt = async (what: string, f: Finding, fn: () => Promise<void>): Promise<boolean> => {
    try {
      await fn()
      return true
    } catch (e) {
      deps.log.warning(`Could not ${what} for ${f.id}: ${(e as Error).message}`)
      failed = true
      return false
    }
  }

  const reply = (f: Finding, text: string): Promise<boolean> =>
    attempt('reply in the thread', f, async () => {
      // Replies carry agent notes and paths: untrusted text that must not mention people or open comments.
      if (f.thread) await gh.replyInThread(n, f.thread.commentId, neutralize(text))
    })

  const setResolved = (f: Finding, resolved: boolean): Promise<boolean> =>
    attempt(resolved ? 'resolve the thread' : 'unresolve the thread', f, async () => {
      const nodeId = f.thread?.nodeId
      if (typeof nodeId !== 'string') return
      if ((await gh.setResolved(nodeId, resolved)) === 'forbidden') forbidden = true
    })

  const open = async (f: Finding): Promise<void> => {
    const target = f.location ? { path: f.location.path, line: f.location.line } : f.anchor ? { path: f.anchor } : null
    if (target === null) return
    const body = renderThreadBody(f, f.location ? 'line' : 'file')
    delete f.thread
    await attempt('open a thread', f, async () => {
      const ref = await gh.openThread(n, headSha, body, target, fallbackPath)
      if (ref === null) deps.log.warning(`Could not open a thread for ${f.id}; it is listed in the summary only.`)
      else f.thread = ref
    })
  }

  for (const action of actions) {
    const f = byId.get(action.id)
    if (f === undefined) continue
    switch (action.kind) {
      case 'open':
        await open(f)
        break
      case 'reply':
        await reply(f, action.text)
        break
      case 'resolve':
      case 'unresolve':
        await setResolved(f, action.kind === 'resolve')
        break
      case 'move':
        await reply(f, action.text)
        await setResolved(f, true)
        await open(f)
        break
    }
  }
  if (forbidden) notices.push(CONTENTS_WRITE_NOTICE)
  if (failed) notices.push(THREADS_NOT_UPDATED_NOTICE)
}

/**
 * Commands may write the summary while the gate runs; they are the only other writers of overrides.
 * An override that changed in the comment since this run read it (added, changed or revoked by a
 * command) wins; an unchanged one keeps this run's value, so an override cleared on fix stays cleared.
 * A rerun or reset requested during this run is kept.
 */
async function mergeBeforeWrite(deps: GateDeps, start: State, state: State, rerunAtStart: boolean): Promise<State> {
  let comment: { body: string } | null
  try {
    comment = await deps.gh.findSummaryComment(deps.pr)
  } catch (e) {
    deps.log.warning(`Could not re-read the summary before writing; overrides were not merged: ${(e as Error).message}`)
    return state
  }
  if (comment === null) return state
  const fresh = decodeState(comment.body)
  if (fresh.warning) return state
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

  const startById = new Map(start.findings.map((f) => [f.id, f]))
  const freshById = new Map(fresh.state.findings.map((f) => [f.id, f]))
  const findings = state.findings.map((f) => {
    const latest = freshById.get(f.id)
    if (latest === undefined || same(latest.override, startById.get(f.id)?.override)) return f
    const merged = { ...f }
    if (latest.override) merged.override = latest.override
    else delete merged.override
    return merged
  })

  const ruleOverrides = { ...state.ruleOverrides }
  const ruleIds = new Set([...Object.keys(start.ruleOverrides), ...Object.keys(fresh.state.ruleOverrides)])
  for (const id of ruleIds) {
    const latest = Object.hasOwn(fresh.state.ruleOverrides, id) ? fresh.state.ruleOverrides[id] : undefined
    const before = Object.hasOwn(start.ruleOverrides, id) ? start.ruleOverrides[id] : undefined
    if (same(latest, before)) continue
    if (latest) ruleOverrides[id] = latest
    else delete ruleOverrides[id]
  }

  const merged: State = { ...state, findings, ruleOverrides }
  if (fresh.state.forceRerun === true && !rerunAtStart) merged.forceRerun = true
  if (fresh.state.reset && !same(fresh.state.reset, start.reset)) merged.reset = fresh.state.reset
  return merged
}
