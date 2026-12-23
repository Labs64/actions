import type { Logger } from '../gate.js'
import type { GitHubPort } from '../github/port.js'
import { neutralize, renderSummary } from '../render.js'
import { currentRuleId } from '../rules/alias.js'
import { loadRules } from '../rules/load.js'
import { decodeState, type Finding, ruleOverride, type State } from '../state.js'
import type { Config } from '../types.js'
import { meetsPermission, parseCommand, type Command, type Target } from './parse.js'

export interface CommentPayload {
  prNumber?: number
  commentId: number
  body: string
  author: string
  inReplyTo?: number
}

export interface CommandDeps {
  config: Config
  gh: GitHubPort
  event: 'issue_comment' | 'pull_request_review_comment'
  payload: CommentPayload
  runId: number
  now: () => string
  readFile: (p: string) => Promise<string | null>
  log: Logger
}

type ReviewCommand = Extract<Command, { kind: 'rerun' | 'reset' }>
type Valid = Exclude<Command, ReviewCommand>

/** Commands that ask for a new review; they take no target. */
function asksForReview(command: Command): command is ReviewCommand {
  return command.kind === 'rerun' || command.kind === 'reset'
}

export async function handleCommand(deps: CommandDeps): Promise<void> {
  const { config, gh, payload, log } = deps
  const n = payload.prNumber
  if (n === undefined) return
  const command = parseCommand(payload.body)
  if (command === null) return

  const pull = await gh.getPull(n)
  if (pull.headRepo !== pull.baseRepo) {
    log.info('Ignoring command: pull request from a fork.')
    return
  }
  const say = (text: string): Promise<void> => gh.replyToComment(deps.event, n, payload.commentId, text)
  const by = payload.author

  if (command.kind === 'invalid') return say(command.message)
  // The author may ask for a new review, but not decide about a finding.
  if (by === pull.author && !asksForReview(command)) {
    return say(`@${by}, the pull request author cannot use /pr-gate ${command.kind}.`)
  }
  if (!meetsPermission(await gh.permission(by), config.overridePermission)) {
    return say(`@${by}, /pr-gate commands need \`${config.overridePermission}\` permission or higher on this repository.`)
  }

  const notices: string[] = []
  const active = await loadRules(deps, notices)
  const activeIds = new Set(active.map((r) => r.id))

  const initial = await readState(deps, n)
  let target: Target | undefined
  if (!asksForReview(command)) {
    const resolved = resolveTarget(command, payload, initial)
    if (typeof resolved === 'string') return say(resolved)
    target = resolved
  }

  const check = (state: State): string | null =>
    asksForReview(command) ? null : validate(command, target!, state, activeIds)
  const rejected = check(initial)
  if (rejected !== null) return say(rejected)

  // Another run may have written the summary meanwhile: apply the change to what is there now.
  const fresh = await readState(deps, n)
  const again = check(fresh)
  if (again !== null) return say(again)

  const at = deps.now()
  const state = structuredClone(fresh)
  let finding: Finding | undefined
  let confirmation: string
  if (command.kind === 'rerun') {
    state.forceRerun = true
    confirmation = 'Re-run requested.'
  } else if (command.kind === 'reset') {
    state.reset = { by, at }
    confirmation = 'Reset requested: the open findings are cleared once a new review succeeds.'
  } else if (target!.type === 'finding') {
    finding = state.findings.find((f) => f.id === target!.id)!
    if (command.kind === 'override') {
      finding.override = { by, reason: command.reason, at }
      finding.history.push({ at, sha: pull.headSha, kind: 'overridden', text: command.reason, by })
      confirmation = `Override recorded for ${finding.id}.`
    } else {
      delete finding.override
      finding.history.push({ at, sha: pull.headSha, kind: 'revoked', text: 'Override revoked', by })
      confirmation = `Override revoked for ${finding.id}.`
    }
  } else if (command.kind === 'override') {
    state.ruleOverrides[target!.id] = { by, reason: command.reason, at }
    confirmation = `Override recorded for rule \`${target!.id}\`.`
  } else {
    delete state.ruleOverrides[target!.id]
    confirmation = `Override revoked for rule \`${target!.id}\`.`
  }

  const summary = renderSummary(state, active, {
    threadUrl: (f) => (f.thread ? gh.threadUrl(n, f.thread.commentId) : undefined),
    notices,
  })
  await gh.upsertSummaryComment(n, summary)

  if (finding?.thread && !asksForReview(command)) {
    const reason = command.kind === 'override' ? neutralize(command.reason) : ''
    const text =
      command.kind === 'revoke'
        ? `Override revoked by @${by}`
        : reason === ''
          ? `Overridden by @${by}`
          : `Overridden by @${by}: ${reason}`
    // The override is saved; a failed thread reply must not stop the re-run and the confirmation.
    try {
      await gh.replyInThread(n, finding.thread.commentId, text)
    } catch (e) {
      log.warning(`Could not reply in the thread of ${finding.id}: ${(e as Error).message}`)
    }
  }

  const outcome = await gh.rerunLatestGateRun(deps.runId, pull.headSha)
  // A running gate keeps the request but re-reviews only on its next run, which nothing triggers.
  if (asksForReview(command) && outcome === 'in-progress') {
    return say(`A gate run is in progress; comment /pr-gate ${command.kind} again after it finishes.`)
  }
  await say(`${confirmation}${rerunNote(outcome)}`)
}

async function readState(deps: CommandDeps, n: number): Promise<State> {
  const decoded = decodeState((await deps.gh.findSummaryComment(n))?.body ?? null)
  if (decoded.warning) deps.log.warning(decoded.warning)
  return decoded.state
}

function resolveTarget(command: Valid, payload: CommentPayload, state: State): Target | string {
  if (command.target) {
    const { type, id } = command.target
    return type === 'rule' ? { type, id: currentRuleId(id) } : command.target
  }
  if (payload.inReplyTo !== undefined) {
    const f = state.findings.find((x) => x.thread?.commentId === payload.inReplyTo)
    return f ? { type: 'finding', id: f.id } : 'This thread is not a pr-gate finding; name a target.'
  }
  return `Name a target: /pr-gate ${command.kind} F<n> or /pr-gate ${command.kind} <rule>.`
}

function validate(command: Valid, target: Target, state: State, activeIds: Set<string>): string | null {
  if (target.type === 'finding') {
    const f = state.findings.find((x) => x.id === target.id)
    if (!f) return `Unknown finding ${target.id}.`
    if (command.kind === 'override' && f.status !== 'open') return `${target.id} is not open.`
    if (command.kind === 'revoke' && !f.override) return `Nothing to revoke for ${target.id}.`
    return null
  }
  if (!activeIds.has(target.id)) return `Unknown or disabled rule \`${target.id}\`.`
  if (command.kind === 'revoke' && !ruleOverride(state, target.id)) return `Nothing to revoke for ${target.id}.`
  return null
}

function rerunNote(outcome: 'rerun' | 'in-progress' | 'none'): string {
  switch (outcome) {
    case 'rerun':
      return ' The gate is re-running.'
    case 'in-progress':
      return ' A gate run is in progress; it will pick this up when it saves its results.'
    case 'none':
      return ' It applies on the next gate run.'
  }
}
