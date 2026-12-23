import { z } from 'zod'
import { currentRuleId } from './rules/alias.js'
import type { Rule } from './rules/builtin.js'
import { truncate } from './text.js'
import type { Severity } from './types.js'

const OverrideSchema = z.object({ by: z.string(), reason: z.string(), at: z.string() })

const HistoryEntrySchema = z.object({
  at: z.string(),
  sha: z.string().optional(),
  kind: z.enum(['opened', 'updated', 'fixed', 'reopened', 'moved', 'overridden', 'revoked']),
  text: z.string(),
  by: z.string().optional(),
})

const FindingSchema = z.object({
  id: z.string(),
  rule: z.string(),
  title: z.string(),
  explanation: z.string(),
  mechanical: z.boolean().optional(),
  /** Changed lines of the smallest split part, set while that is under `split-min-lines`. */
  smallSplit: z.number().int().nonnegative().optional(),
  /** Files, or folders ending in "/", that the agent named as test data of a `pr-size` finding. */
  testData: z.array(z.string()).optional(),
  /** Changed lines without `testData`, set while they are within `size-limit`. */
  sizeWithoutTestData: z.number().int().nonnegative().optional(),
  location: z.object({ path: z.string(), line: z.number() }).optional(),
  anchor: z.string().optional(),
  split: z.array(z.object({ concern: z.string(), files: z.array(z.string()) })).optional(),
  status: z.enum(['open', 'fixed']),
  fixedIn: z.string().optional(),
  override: OverrideSchema.optional(),
  thread: z
    .object({
      commentId: z.number(),
      nodeId: z.string().nullable(),
      path: z.string(),
      level: z.enum(['line', 'file']),
    })
    .optional(),
  history: z.array(HistoryEntrySchema),
})

const ResetSchema = z.object({ by: z.string(), at: z.string() })

/** An open finding that a reset removed; kept so the summary shows what was cleared. */
const ClearedSchema = z.object({
  id: z.string(),
  rule: z.string(),
  title: z.string(),
  thread: z.object({ commentId: z.number() }).optional(),
  by: z.string(),
  at: z.string(),
  sha: z.string(),
})

const StateSchema = z.object({
  version: z.literal(1),
  lastReviewedSha: z.string().optional(),
  nextId: z.number().int().positive(),
  findings: z.array(FindingSchema),
  ruleOverrides: z.record(z.string(), OverrideSchema),
  forceRerun: z.boolean().optional(),
  /** A requested reset; stays until a review without the earlier findings succeeds. */
  reset: ResetSchema.optional(),
  /** The latest `MAX_CLEARED` cleared findings, oldest first. */
  cleared: z.array(ClearedSchema).optional(),
  /** Cleared findings no longer in `cleared`. */
  clearedOmitted: z.number().int().nonnegative().optional(),
  lastError: z.string().optional(),
  /** New findings not stored because the open-findings limit was reached. */
  overflow: z.number().int().nonnegative().optional(),
})

export type Location = z.infer<typeof FindingSchema>['location'] & {}
export type Override = z.infer<typeof OverrideSchema>
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>
export type Finding = z.infer<typeof FindingSchema>
export type ResetRequest = z.infer<typeof ResetSchema>
export type ClearedFinding = z.infer<typeof ClearedSchema>
export type State = z.infer<typeof StateSchema>

const MARKER_RE = /<!-- pr-gate:state (\S+) -->/g

/** At most this many findings are open at once; more makes the pull request a no-go. */
export const MAX_OPEN_FINDINGS = 10
/** At most this many cleared findings are listed; older ones are only counted. */
export const MAX_CLEARED = 20

export function emptyState(): State {
  return { version: 1, nextId: 1, findings: [], ruleOverrides: {} }
}

/** History is never rendered; only the latest entries are kept, so the state stays small. */
const MAX_HISTORY = 5
const MAX_FIXED_HISTORY = 2
/** Explanations shortened to fit the summary are cut to this many characters. */
export const SHORT_EXPLANATION = 300

/** A fixed finding keeps only what the summary, its thread and a reopen need. */
function leanFixed(f: Finding): Finding {
  const lean: Finding = {
    id: f.id,
    rule: f.rule,
    title: f.title,
    explanation: truncate(f.explanation, SHORT_EXPLANATION),
    status: f.status,
    history: f.history.slice(-MAX_FIXED_HISTORY),
  }
  if (f.mechanical !== undefined) lean.mechanical = f.mechanical
  if (f.smallSplit !== undefined) lean.smallSplit = f.smallSplit
  // Needed to measure the split and the size again on a reopen.
  if (f.split !== undefined) lean.split = f.split
  if (f.testData !== undefined) lean.testData = f.testData
  if (f.sizeWithoutTestData !== undefined) lean.sizeWithoutTestData = f.sizeWithoutTestData
  if (f.fixedIn !== undefined) lean.fixedIn = f.fixedIn
  if (f.location !== undefined) lean.location = f.location
  if (f.anchor !== undefined) lean.anchor = f.anchor
  if (f.thread !== undefined) lean.thread = f.thread
  return lean
}

export function encodeState(s: State): string {
  const kept: State = {
    ...s,
    findings: s.findings.map((f) =>
      f.status === 'fixed' ? leanFixed(f) : { ...f, history: f.history.slice(-MAX_HISTORY) },
    ),
  }
  return `<!-- pr-gate:state ${Buffer.from(JSON.stringify(kept), 'utf8').toString('base64')} -->`
}

/** The highest finding ID visible in a text, 0 without one; all that is left of the used IDs when the state is unreadable. */
export function highestId(text: string): number {
  let max = 0
  for (const m of text.matchAll(/\bF(\d+)\b/g)) max = Math.max(max, Number(m[1]))
  return max
}

function rebuilt(body: string, found: boolean, warning: string): { state: State; warning?: string } {
  const max = highestId(body.replace(MARKER_RE, ''))
  const state = { ...emptyState(), nextId: max + 1 }
  return found || max > 0 ? { state, warning } : { state }
}

/** Moves findings and rule overrides saved under a former rule ID to the current one. */
function withCurrentRuleIds(s: State): State {
  const ruleOverrides: State['ruleOverrides'] = {}
  for (const [id, override] of Object.entries(s.ruleOverrides)) {
    const current = currentRuleId(id)
    // An override saved under the current ID wins.
    if (current === id || !Object.hasOwn(s.ruleOverrides, current)) ruleOverrides[current] = override
  }
  return { ...s, findings: s.findings.map((f) => ({ ...f, rule: currentRuleId(f.rule) })), ruleOverrides }
}

export function decodeState(commentBody: string | null): { state: State; warning?: string } {
  if (commentBody === null) return { state: emptyState() }
  // Use the last marker: text echoed from the PR could carry a forged one above the real one.
  const matches = [...commentBody.matchAll(MARKER_RE)]
  const last = matches[matches.length - 1]
  if (last === undefined) {
    return rebuilt(
      commentBody,
      false,
      'The saved PR gate state marker is missing, so findings were rebuilt from scratch.',
    )
  }
  try {
    const json: unknown = JSON.parse(Buffer.from(last[1]!, 'base64').toString('utf8'))
    return { state: withCurrentRuleIds(StateSchema.parse(json)) }
  } catch {
    return rebuilt(
      commentBody,
      true,
      'The saved PR gate state was unreadable, so findings were rebuilt from scratch.',
    )
  }
}

/** The override for a rule; an own-property lookup, so a rule named `constructor` is not overridden. */
export function ruleOverride(s: State, ruleId: string): Override | undefined {
  return Object.hasOwn(s.ruleOverrides, ruleId) ? s.ruleOverrides[ruleId] : undefined
}

export function effectiveSeverity(f: Finding, rules: Rule[], s: State): Severity | 'overridden' | 'inactive' {
  const rule = rules.find((r) => r.id === f.rule)
  if (!rule) return 'inactive'
  if (f.override || ruleOverride(s, f.rule)) return 'overridden'
  if (f.rule === 'pr-size' && (f.mechanical === true || f.sizeWithoutTestData !== undefined)) return 'advisory'
  if (f.rule === 'single-concern' && f.smallSplit !== undefined) return 'advisory'
  return rule.severity
}

/** Open findings of active rules plus those not stored because of the limit. */
export function unresolvedCount(s: State, rules: Rule[]): number {
  const active = new Set(rules.map((r) => r.id))
  return s.findings.filter((f) => f.status === 'open' && active.has(f.rule)).length + (s.overflow ?? 0)
}

export function verdict(s: State, rules: Rule[]): 'pass' | 'fail' {
  // Too many unresolved findings is a no-go that no override lifts.
  if (unresolvedCount(s, rules) > MAX_OPEN_FINDINGS) return 'fail'
  return s.findings.some((f) => f.status === 'open' && effectiveSeverity(f, rules, s) === 'blocking')
    ? 'fail'
    : 'pass'
}
