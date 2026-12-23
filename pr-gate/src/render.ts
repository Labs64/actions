import type { Rule } from './rules/builtin.js'
import {
  type ClearedFinding,
  type Finding,
  MAX_OPEN_FINDINGS,
  type Override,
  type State,
  effectiveSeverity,
  encodeState,
  highestId,
  SHORT_EXPLANATION,
  ruleOverride,
  unresolvedCount,
  verdict,
} from './state.js'
import { truncate } from './text.js'

export const FILE_LEVEL_NOTE = 'Applies to the whole PR; anchored here because GitHub requires a file.'

// Text from the PR, the agent or users must never open or close an HTML comment,
// or it could forge the pr-gate:state / pr-gate:summary markers.
export function neutralizeComments(text: string): string {
  return text.replaceAll('<!--', '&lt;!--').replaceAll('-->', '--&gt;')
}

// A zero-width space after "@" stops GitHub from notifying people named in untrusted text.
export function defangMentions(text: string): string {
  return text.replace(/@(?=[A-Za-z0-9])/g, '@\u200b')
}

export function neutralize(text: string): string {
  return defangMentions(neutralizeComments(text))
}

function oneLine(text: string): string {
  return neutralize(text).replace(/\s+/g, ' ').trim()
}

function indent(text: string, prefix: string): string {
  return neutralize(text)
    .split('\n')
    .map((l) => (l.length > 0 ? prefix + l : l))
    .join('\n')
}

function splitList(f: Finding, prefix: string): string[] {
  return (f.split ?? []).map((p) => `${prefix}- ${oneLine(p.concern)}: ${p.files.map(oneLine).join(', ')}`)
}

function overrideFor(f: Finding, s: State): Override | undefined {
  return f.override ?? ruleOverride(s, f.rule)
}

function findingLine(f: Finding, s: State, url: string | undefined, kind: 'blocking' | 'advisory' | 'fixed'): string {
  let text = `**${f.id}** \`${oneLine(f.rule)}\` — ${oneLine(f.title)}`
  if (url) text += ` ([thread](${url}))`
  if (kind === 'fixed') return `- ~~${text}~~ — fixed in ${(f.fixedIn ?? '').slice(0, 7)}`
  const o = overrideFor(f, s)
  if (o) text += ` — overridden by @${neutralizeComments(o.by).replace(/\s+/g, ' ').trim()}: ${oneLine(o.reason)}`
  return `- ${text}`
}

function findingBlock(f: Finding, s: State, url: string | undefined, kind: 'blocking' | 'advisory' | 'fixed'): string[] {
  const lines = [findingLine(f, s, url, kind)]
  if (kind !== 'fixed') {
    if (f.explanation !== '') lines.push(indent(f.explanation, '  '))
    lines.push(...splitList(f, '  '))
    if (f.rule === 'pr-size' && f.testData?.length) lines.push(`  Test data, not counted: ${f.testData.map(oneLine).join(', ')}`)
    if (kind === 'advisory' && f.rule === 'pr-size' && f.sizeWithoutTestData !== undefined) {
      lines.push(`  Advisory only: ${f.sizeWithoutTestData} changed lines without test data, within \`size-limit\`.`)
    }
    if (kind === 'advisory' && f.rule === 'single-concern' && f.smallSplit !== undefined) {
      lines.push(`  Advisory only: the smallest part changes ${f.smallSplit} lines, under \`split-min-lines\`.`)
    }
  }
  return lines
}

export const SHORTENED_NOTICE = "Finding details were shortened to fit GitHub's comment size limit."
const SOFT_LIMIT = 60_000
/** GitHub rejects comment bodies longer than this. */
const HARD_LIMIT = 65_536

type SummaryContext = {
  threadUrl: (f: Pick<ClearedFinding, 'id' | 'thread'>) => string | undefined
  notices: string[]
  /** The agent failed in this run, so the findings were not re-evaluated. */
  agentFailed?: boolean
}

/**
 * Renders the summary comment, shortening finding details in the rendered list and the saved state
 * when it would not fit: first explanations are cut to 300 characters, then explanations, split
 * and test data lists and history are dropped, then the list of cleared findings, and last only the verdict and counts are rendered.
 */
export function renderSummary(s: State, rules: Rule[], ctx: SummaryContext): string {
  const full = renderFull(s, rules, ctx)
  if (full.length <= SOFT_LIMIT) return full
  const shortCtx = { ...ctx, notices: [...ctx.notices, SHORTENED_NOTICE] }
  const shortened = renderFull(
    { ...s, findings: s.findings.map((f) => ({ ...f, explanation: truncate(f.explanation, SHORT_EXPLANATION) })) },
    rules,
    shortCtx,
  )
  if (shortened.length <= SOFT_LIMIT) return shortened
  const bareState = { ...s, findings: s.findings.map(bareFinding) }
  const bare = renderFull(bareState, rules, shortCtx)
  if (bare.length <= HARD_LIMIT) return bare
  if (s.cleared !== undefined) {
    const uncleared = renderFull(withoutClearedList(bareState), rules, shortCtx)
    if (uncleared.length <= HARD_LIMIT) return uncleared
  }
  // Fits for up to 10 open findings at the input caps, the most reconcile adds. More open findings,
  // possible only through many reopens, could still exceed the limit and throw here.
  const minimal = renderMinimal(withoutClearedList(bareState), rules, ctx)
  if (minimal.length > HARD_LIMIT) {
    throw new Error(`The PR Gate summary is too large to post (${minimal.length} characters, limit ${HARD_LIMIT}).`)
  }
  return minimal
}

function bareFinding(f: Finding): Finding {
  const b = { ...f, explanation: '', history: [] }
  delete b.split
  delete b.testData
  return b
}

function clearedCount(s: State): number {
  return (s.cleared?.length ?? 0) + (s.clearedOmitted ?? 0)
}

/** Keeps only the number of cleared findings. */
function withoutClearedList(s: State): State {
  const { cleared: _, ...rest } = s
  const count = clearedCount(s)
  return count > 0 ? { ...rest, clearedOmitted: count } : rest
}

function clearedSection(s: State, ctx: SummaryContext): string[] {
  if (clearedCount(s) === 0) return []
  const lines = ['### Cleared', '', 'Removed by `/pr-gate reset` without being fixed or overridden:', '']
  for (const c of s.cleared ?? []) {
    const url = ctx.threadUrl(c)
    lines.push(
      `- **${c.id}** \`${oneLine(c.rule)}\` — ${oneLine(c.title)}${url ? ` ([thread](${url}))` : ''} — cleared by @${oneLine(c.by)} at ${c.sha.slice(0, 7)}`,
    )
  }
  if (s.clearedOmitted !== undefined) lines.push(`- ${s.clearedOmitted} older cleared ${s.clearedOmitted === 1 ? 'finding is' : 'findings are'} not listed.`)
  return [...lines, '']
}

/** Names the last used ID when the text does not show it, so a rebuild from the text never reuses an ID. */
function usedIds(s: State, text: string): string[] {
  const last = s.nextId - 1
  return highestId(text) < last ? [`Finding IDs up to F${last} are in use.`, ''] : []
}

const MINIMAL_NOTICE_MAX = 1000
export const MINIMAL_NOTICE = "The full summary did not fit GitHub's comment size limit; see the finding threads."

/**
 * The last resort: the verdict and counts only. The saved state drops fixed findings entirely;
 * nextId stays, so finding IDs are never reused.
 */
function renderMinimal(s: State, rules: Rule[], ctx: SummaryContext): string {
  const { blocking, advisory, fixed } = groups(s, rules)
  const notices = [
    MINIMAL_NOTICE,
    ...ctx.notices,
    ...(s.lastError !== undefined ? [s.lastError] : []),
    ...overflowNotice(s, rules),
  ]
  const clearedText = clearedCount(s) > 0 ? `, ${clearedCount(s)} cleared` : ''
  const out = [
    ...header(s, rules, ctx),
    `${blocking.length} blocking, ${advisory.length} advisory, ${fixed.length} fixed${clearedText}`,
    '',
    '### Gate notices',
    '',
    // Notices carry repository and agent text; capped so the minimal summary stays bounded.
    ...notices.map((n) => `- ${truncate(oneLine(n), MINIMAL_NOTICE_MAX)}`),
    '',
  ]
  out.push(...usedIds(s, out.join('\n')), encodeState({ ...s, findings: s.findings.filter((f) => f.status !== 'fixed') }))
  return out.join('\n')
}

function overflowNotice(s: State, rules: Rule[]): string[] {
  const unresolved = unresolvedCount(s, rules)
  if (unresolved <= MAX_OPEN_FINDINGS) return []
  return [
    `More than ${MAX_OPEN_FINDINGS} unresolved findings (${unresolved} reported). ` +
      'This pull request is a no-go as it stands: split it or rework it.',
  ]
}

function groups(s: State, rules: Rule[]): { blocking: Finding[]; advisory: Finding[]; fixed: Finding[] } {
  const blocking: Finding[] = []
  const advisory: Finding[] = []
  const fixed: Finding[] = []
  for (const f of s.findings) {
    if (f.status === 'fixed') {
      fixed.push(f)
      continue
    }
    const sev = effectiveSeverity(f, rules, s)
    if (sev === 'blocking') blocking.push(f)
    else if (sev === 'advisory' || sev === 'overridden') advisory.push(f)
  }
  return { blocking, advisory, fixed }
}

function header(s: State, rules: Rule[], ctx: SummaryContext): string[] {
  return [
    '<!-- pr-gate:summary -->',
    '## PR Gate',
    '',
    ctx.agentFailed
      ? '**Verdict: not evaluated (agent error)**'
      : verdict(s, rules) === 'fail'
        ? '**Verdict: blocked**'
        : '**Verdict: passed**',
    '',
  ]
}

function renderFull(s: State, rules: Rule[], ctx: SummaryContext): string {
  const { blocking, advisory, fixed } = groups(s, rules)
  const out = header(s, rules, ctx)
  const section = (title: string, list: Finding[], kind: 'blocking' | 'advisory' | 'fixed'): void => {
    if (list.length === 0) return
    out.push(`### ${title}`, '')
    for (const f of list) out.push(...findingBlock(f, s, ctx.threadUrl(f), kind))
    out.push('')
  }
  section('Blocking', blocking, 'blocking')
  section('Advisory', advisory, 'advisory')
  section('Fixed', fixed, 'fixed')
  if (blocking.length + advisory.length + fixed.length === 0) out.push('No findings.', '')
  out.push(...clearedSection(s, ctx))

  const notices = [...ctx.notices, ...(s.lastError !== undefined ? [s.lastError] : []), ...overflowNotice(s, rules)]
  if (notices.length > 0) {
    out.push('### Gate notices', '')
    for (const n of notices) out.push(`- ${oneLine(n)}`)
    out.push('')
  }
  out.push(...usedIds(s, out.join('\n')), encodeState(s))
  return out.join('\n')
}

export function renderThreadBody(f: Finding, level: 'line' | 'file'): string {
  const lines: string[] = []
  if (level === 'file') lines.push(FILE_LEVEL_NOTE, '')
  lines.push(`**${f.id}** \`${oneLine(f.rule)}\` — ${oneLine(f.title)}`, '', neutralize(f.explanation))
  const list = splitList(f, '')
  if (list.length > 0) lines.push('', ...list)
  return lines.join('\n')
}
