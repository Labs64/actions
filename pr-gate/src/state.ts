import { z } from 'zod'
import type { Rule } from './rules/builtin.js'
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
  location: z.object({ path: z.string(), line: z.number() }).optional(),
  anchor: z.string().optional(),
  split: z.array(z.object({ concern: z.string(), files: z.array(z.string()) })).optional(),
  status: z.enum(['open', 'fixed']),
  fixedIn: z.string().optional(),
  override: OverrideSchema.optional(),
  thread: z
    .object({
      commentId: z.number(),
      nodeId: z.string(),
      path: z.string(),
      level: z.enum(['line', 'file']),
    })
    .optional(),
  history: z.array(HistoryEntrySchema),
})

const StateSchema = z.object({
  version: z.literal(1),
  lastReviewedSha: z.string().optional(),
  nextId: z.number().int().positive(),
  findings: z.array(FindingSchema),
  ruleOverrides: z.record(z.string(), OverrideSchema),
  forceRerun: z.boolean().optional(),
  lastError: z.string().optional(),
})

export type Location = z.infer<typeof FindingSchema>['location'] & {}
export type Override = z.infer<typeof OverrideSchema>
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>
export type Finding = z.infer<typeof FindingSchema>
export type State = z.infer<typeof StateSchema>

const MARKER_RE = /<!-- pr-gate:state (\S+) -->/

export function emptyState(): State {
  return { version: 1, nextId: 1, findings: [], ruleOverrides: {} }
}

export function encodeState(s: State): string {
  return `<!-- pr-gate:state ${Buffer.from(JSON.stringify(s), 'utf8').toString('base64')} -->`
}

export function decodeState(commentBody: string | null): { state: State; warning?: string } {
  const match = commentBody === null ? null : MARKER_RE.exec(commentBody)
  if (commentBody === null || match === null) return { state: emptyState() }
  try {
    const json: unknown = JSON.parse(Buffer.from(match[1]!, 'base64').toString('utf8'))
    return { state: StateSchema.parse(json) }
  } catch {
    let max = 0
    for (const m of commentBody.matchAll(/\bF(\d+)\b/g)) max = Math.max(max, Number(m[1]))
    return {
      state: { ...emptyState(), nextId: max + 1 },
      warning: 'The saved PR gate state was unreadable, so findings were rebuilt from scratch.',
    }
  }
}

export function effectiveSeverity(f: Finding, rules: Rule[], s: State): Severity | 'overridden' | 'inactive' {
  const rule = rules.find((r) => r.id === f.rule)
  if (!rule) return 'inactive'
  if (f.override || s.ruleOverrides[f.rule]) return 'overridden'
  if (f.mechanical === true && f.rule === 'pr-size') return 'advisory'
  return rule.severity
}

export function verdict(s: State, rules: Rule[]): 'pass' | 'fail' {
  return s.findings.some((f) => f.status === 'open' && effectiveSeverity(f, rules, s) === 'blocking')
    ? 'fail'
    : 'pass'
}
