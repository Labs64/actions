import type { AgentOutput, NewFinding, PreviousVerdict } from './agent/output.js'
import type { Rule } from './rules/builtin.js'
import { type Finding, type HistoryEntry, MAX_OPEN_FINDINGS, type State } from './state.js'

export type ThreadAction =
  | { kind: 'open'; id: string }
  | { kind: 'reply'; id: string; text: string }
  | { kind: 'resolve'; id: string }
  | { kind: 'unresolve'; id: string }
  | { kind: 'move'; id: string; text: string }

export interface ReconcileContext {
  headSha: string
  rules: Rule[]
  sizeOverLimit: boolean
  size: { lines: number; limit: number }
  now: string
  /** Measures split findings against the threshold; without it no split is downgraded. */
  split?: { smallestPart: (split: { files: string[] }[]) => number | undefined; minLines: number }
  /** Changed lines without the named test data; without it no size finding is downgraded for test data. */
  linesWithoutTestData?: (testData: string[]) => number
}

function pathOf(f: Pick<Finding, 'location' | 'anchor'>): string | undefined {
  return f.location?.path ?? f.anchor
}

export function reconcile(
  s: State,
  out: AgentOutput | null,
  ctx: ReconcileContext,
): { state: State; actions: ThreadAction[] } {
  const sha7 = ctx.headSha.slice(0, 7)
  const actions: ThreadAction[] = []
  const entry = (kind: HistoryEntry['kind'], text: string): HistoryEntry => ({
    at: ctx.now,
    sha: ctx.headSha,
    kind,
    text,
  })

  const findings: Finding[] = s.findings.map((f) => ({ ...f, history: [...f.history] }))
  const byId = new Map(findings.map((f) => [f.id, f]))

  // A finding override lasts until it is revoked or the finding is fixed.
  const markFixed = (f: Finding, text: string): void => {
    f.status = 'fixed'
    f.fixedIn = ctx.headSha
    const cleared = f.override !== undefined
    delete f.override
    f.history.push(entry('fixed', cleared ? `${text} Override cleared.` : text))
    actions.push({ kind: 'reply', id: f.id, text }, { kind: 'resolve', id: f.id })
  }

  const applyVerdict = (f: Finding, v: PreviousVerdict): void => {
    if (f.rule === 'pr-size' && v.status !== 'fixed' && v.testData !== undefined) f.testData = [...v.testData]
    if (v.status === 'reopened') {
      if (f.status !== 'fixed') return
      f.status = 'open'
      delete f.fixedIn
      f.history.push(entry('reopened', `Reopened in ${sha7}: ${v.note}`))
      actions.push({ kind: 'unresolve', id: f.id }, { kind: 'reply', id: f.id, text: `Reopened in ${sha7}: ${v.note}` })
      return
    }
    if (f.status !== 'open' || v.status === 'open') return
    if (v.status === 'fixed') {
      markFixed(f, `Fixed in ${sha7}: ${v.note}`)
      return
    }
    const oldPath = pathOf(f)
    if (v.explanation !== undefined) f.explanation = v.explanation
    if (v.location !== undefined) f.location = { ...v.location }
    if (v.anchor !== undefined) f.anchor = v.anchor
    const text = `Updated in ${sha7}: ${v.note}`
    f.history.push(entry('updated', text))
    const newPath = pathOf(f)
    if (newPath !== undefined && newPath !== oldPath) {
      const moved = `Moved to ${newPath}`
      f.history.push(entry('moved', moved))
      actions.push({ kind: 'move', id: f.id, text: moved })
    } else {
      actions.push({ kind: 'reply', id: f.id, text })
    }
  }

  // The size auto-fix wins over any agent verdict for the same finding.
  const autoFixed = new Set<string>()
  if (!ctx.sizeOverLimit) {
    for (const f of findings) {
      if (f.rule !== 'pr-size' || f.status !== 'open') continue
      markFixed(f, `Fixed in ${sha7}: now ${ctx.size.lines} changed lines, under the limit of ${ctx.size.limit}.`)
      autoFixed.add(f.id)
    }
  }

  // A pull request has one size, so only one size finding is open. A repeated one can end
  // "mechanical", but not set it. Its test data is taken over, because the action measures it.
  const absorbSize = (into: Finding, from: Pick<Finding, 'title' | 'explanation' | 'mechanical' | 'testData'>): void => {
    if (from.testData !== undefined) into.testData = [...from.testData]
    if (into.mechanical !== true || from.mechanical === true) return
    delete into.mechanical
    into.title = from.title
    into.explanation = from.explanation
    const text = `Updated in ${sha7}: the size is no longer mechanical.`
    into.history.push(entry('updated', text))
    // A finding opened in this run has no thread yet; its comment is written from the final text.
    if (byId.has(into.id)) actions.push({ kind: 'reply', id: into.id, text })
  }
  const openSizes = (): Finding[] => findings.filter((f) => f.rule === 'pr-size' && f.status === 'open')
  const mergeSizes = (): void => {
    if (!ctx.rules.some((r) => r.id === 'pr-size')) return
    const open = openSizes()
    // An overridden one stays, because the override accepted this pull request's size.
    const kept = open.find((f) => f.override !== undefined) ?? open[0]
    for (const f of open) {
      if (kept === undefined || f === kept) continue
      absorbSize(kept, f)
      markFixed(f, `Merged into ${kept.id}: a pull request has one size.`)
    }
  }

  let nextId = s.nextId
  let overflow = 0
  if (out !== null) {
    const seen = new Set<string>()
    for (const v of out.previous) {
      // Only the first verdict per id counts, so later ones cannot chain on its result.
      if (seen.has(v.id)) continue
      seen.add(v.id)
      const f = byId.get(v.id)
      if (f === undefined || autoFixed.has(f.id)) continue
      applyVerdict(f, v)
    }
  }
  mergeSizes()

  if (out !== null) {
    const activeRules = new Set(ctx.rules.map((r) => r.id))
    const keep = (n: NewFinding): boolean => {
      if (!activeRules.has(n.rule)) return false
      if (n.rule === 'pr-size' && !ctx.sizeOverLimit) return false
      return true
    }
    let open = findings.filter((f) => f.status === 'open' && activeRules.has(f.rule)).length
    for (const n of out.findings.filter(keep)) {
      const size = n.rule === 'pr-size' ? openSizes()[0] : undefined
      if (size !== undefined) {
        absorbSize(size, n)
        continue
      }
      if (open >= MAX_OPEN_FINDINGS) {
        overflow++
        continue
      }
      open++
      const f: Finding = {
        id: `F${nextId++}`,
        rule: n.rule,
        title: n.title,
        explanation: n.explanation,
        status: 'open',
        history: [entry('opened', n.title)],
      }
      if (n.mechanical !== undefined) f.mechanical = n.mechanical
      if (n.location !== undefined) f.location = { ...n.location }
      if (n.anchor !== undefined) f.anchor = n.anchor
      if (n.split !== undefined) f.split = n.split.map((p) => ({ concern: p.concern, files: [...p.files] }))
      if (n.rule === 'pr-size' && n.testData !== undefined) f.testData = [...n.testData]
      findings.push(f)
      actions.push({ kind: 'open', id: f.id })
    }
  }

  // Re-measured on every review, so a part that grows past the threshold blocks again.
  if (ctx.split !== undefined) {
    for (const f of findings) {
      if (f.status !== 'open' || f.rule !== 'single-concern') continue
      // Without its split, which a shortened summary drops, a finding keeps the last measured size.
      if (f.split === undefined) continue
      const lines = ctx.split.smallestPart(f.split)
      if (lines !== undefined && lines < ctx.split.minLines) f.smallSplit = lines
      else delete f.smallSplit
    }
  }

  if (ctx.linesWithoutTestData !== undefined) {
    for (const f of findings) {
      if (f.status !== 'open' || f.rule !== 'pr-size') continue
      const lines = f.testData === undefined ? undefined : ctx.linesWithoutTestData(f.testData)
      if (lines !== undefined && lines <= ctx.size.limit) f.sizeWithoutTestData = lines
      else delete f.sizeWithoutTestData
    }
  }

  const state: State = { ...s, findings, nextId, lastReviewedSha: ctx.headSha }
  delete state.forceRerun
  delete state.lastError
  if (overflow > 0) state.overflow = overflow
  else delete state.overflow
  return { state, actions }
}
