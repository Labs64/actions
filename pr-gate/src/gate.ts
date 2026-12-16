import { join } from 'node:path'
import { type AgentOutput, AgentOutputError, parseAgentOutput } from './agent/output.js'
import { type ThreadReply, buildPrompt } from './agent/prompt.js'
import { AgentRunError, type runAgent as RunAgent } from './agent/run-opencode.js'
import { meetsPermission } from './commands/parse.js'
import type { GitHubPort, PullInfo } from './github/port.js'
import { reconcile, type ThreadAction } from './reconcile.js'
import { renderSummary, renderThreadBody } from './render.js'
import { BUILTIN_RULES, type Rule } from './rules/builtin.js'
import { parseRulesFile } from './rules/repo-file.js'
import { resolveRules } from './rules/resolve.js'
import { countSize, type PrFile } from './size.js'
import { type Finding, type State, decodeState, verdict } from './state.js'
import type { Config, RepoRole } from './types.js'

export const CONTENTS_WRITE_NOTICE =
  'Finding threads are not resolved automatically: grant the workflow `contents: write` to enable it.'
export const THREADS_NOT_UPDATED_NOTICE =
  'Some finding threads could not be updated; they will be retried on the next run.'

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
  let agentFailed = false

  if (state.lastReviewedSha === pull.headSha && !state.forceRerun) {
    log.info(`Head ${pull.headSha.slice(0, 7)} was already reviewed; skipping the review.`)
  } else {
    const modelRules = active.filter((r) => r.id !== 'pr-size' || sizeOverLimit)
    let out: AgentOutput | null = null
    try {
      if (modelRules.length === 0) log.info('No active rule needs the model; skipping the agent.')
      else out = await review(deps, pull, files, size, state, modelRules)
    } catch (e) {
      if (!(e instanceof AgentRunError || e instanceof AgentOutputError)) throw e
      log.warning(`Review agent failed: ${e.message}`)
      state = { ...state, lastError: e.message }
      agentFailed = true
    }
    if (!agentFailed) {
      const result = reconcile(state, out, {
        headSha: pull.headSha,
        rules: active,
        sizeOverLimit,
        size: { lines: size.lines, limit: config.sizeLimit },
        now: deps.now(),
      })
      state = result.state
      await applyActions(deps, pull.headSha, files[0]?.path, state, result.actions, notices)
    }
  }

  state = await mergeBeforeWrite(deps, state, rerunAtStart)

  const summary = renderSummary(state, active, {
    threadUrl: (f) => (f.thread ? gh.threadUrl(n, f.thread.commentId) : undefined),
    notices,
  })
  await gh.upsertSummaryComment(n, summary)

  const result = agentFailed ? (config.onError === 'pass' ? 'pass' : 'fail') : verdict(state, active)
  return { verdict: result, summary }
}

async function loadRules(deps: GateDeps, notices: string[]): Promise<Rule[]> {
  const { config } = deps
  const text = await deps.readFile(join(config.workspace, config.rulesFile))
  const repo = text === null ? { rules: [], warnings: [] } : parseRulesFile(text)
  const resolved = resolveRules(BUILTIN_RULES, repo.rules, config.ruleSettings)
  notices.push(...repo.warnings, ...resolved.warnings)
  return resolved.active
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
  })
  const text = await deps.runAgent(prompt, {
    model: config.model,
    apiKey: config.openrouterApiKey,
    cwd: config.workspace,
    timeoutMs: config.timeoutMinutes * 60_000,
  })
  return parseAgentOutput(text)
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
  state: State,
  actions: ThreadAction[],
  notices: string[],
): Promise<void> {
  const { gh, pr: n } = deps
  const byId = new Map(state.findings.map((f) => [f.id, f]))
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
      if (f.thread) await gh.replyInThread(n, f.thread.commentId, text)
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
 * Commands may write the summary while the gate runs. They are the only writers of overrides,
 * so the comment's current overrides win, and a rerun requested during this run is kept.
 */
async function mergeBeforeWrite(deps: GateDeps, state: State, rerunAtStart: boolean): Promise<State> {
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
  const freshById = new Map(fresh.state.findings.map((f) => [f.id, f]))
  const findings = state.findings.map((f) => {
    const latest = freshById.get(f.id)
    if (latest === undefined) return f
    const merged = { ...f }
    if (latest.override) merged.override = latest.override
    else delete merged.override
    return merged
  })
  const merged: State = { ...state, findings, ruleOverrides: fresh.state.ruleOverrides }
  if (fresh.state.forceRerun === true && !rerunAtStart) merged.forceRerun = true
  return merged
}
