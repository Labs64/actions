import { runAgent } from '../src/agent/run-opencode.js'
import { DEFAULT_SIZE_EXCLUDE } from '../src/config.js'
import { runGate } from '../src/gate.js'
import type { GitHubPort } from '../src/github/port.js'
import { BUILTIN_RULES } from '../src/rules/builtin.js'
import { decodeState, effectiveSeverity, emptyState, encodeState, type Finding } from '../src/state.js'
import { checkout, type EvalCase } from './case.js'

export const SPLIT_MIN_LINES = 30

export interface EvalResult {
  verdict: 'pass' | 'fail' | 'skipped'
  findings: (Finding & { severity: string })[]
}

/** The summary an earlier review of another commit left behind; null for a first review. */
function earlierSummary(c: EvalCase): string | null {
  if (c.previous.length === 0) return null
  const sha = 'b'.repeat(40)
  const findings = c.previous.map((f, i): Finding => ({
    ...f,
    id: `F${i + 1}`,
    history: [],
    ...(f.status === 'fixed' ? { fixedIn: sha } : {}),
  }))
  return encodeState({ ...emptyState(), lastReviewedSha: sha, nextId: findings.length + 1, findings })
}

/** Runs the whole gate on a case with the real agent; only GitHub is replaced. */
export async function runCase(
  c: EvalCase,
  opts: { model: string; apiKey: string | undefined; timeoutMinutes: number; agent?: typeof runAgent },
): Promise<EvalResult> {
  const repo = checkout(c)
  const earlier = earlierSummary(c)
  let summary = ''
  const unexpected = (name: string) => () => {
    throw new Error(`Evaluation called ${name} unexpectedly`)
  }
  const gh: GitHubPort = {
    getPull: async (number) => ({
      number,
      headSha: 'a'.repeat(40),
      headRepo: 'acme/app',
      baseRepo: 'acme/app',
      draft: false,
      author: 'dev',
      title: c.title,
      body: c.body,
      commits: c.commits,
    }),
    listFiles: async () => repo.files,
    findSummaryComment: async () => (earlier === null ? null : { id: 1, body: earlier }),
    upsertSummaryComment: async (_number, body) => {
      summary = body
      return { id: 1, url: '' }
    },
    openThread: async () => null,
    threadUrl: () => '',
    replyInThread: unexpected('replyInThread'),
    setResolved: unexpected('setResolved'),
    threadReplies: unexpected('threadReplies'),
    permission: unexpected('permission'),
    replyToComment: unexpected('replyToComment'),
    rerunLatestGateRun: unexpected('rerunLatestGateRun'),
  }
  try {
    const result = await runGate({
      config: {
        openrouterApiKey: opts.apiKey,
        model: opts.model,
        githubToken: 'unused-by-evals',
        ruleSettings: new Map(),
        rulesFile: '.github/pr-gate-rules.md',
        sizeLimit: c.sizeLimit,
        sizeExclude: DEFAULT_SIZE_EXCLUDE,
        splitMinLines: SPLIT_MIN_LINES,
        timeoutMinutes: opts.timeoutMinutes,
        onError: 'fail',
        overridePermission: 'write',
        repoDir: repo.dir,
      },
      gh,
      runAgent: opts.agent ?? runAgent,
      readFile: async () => null,
      pr: 1,
      now: () => '2026-01-01T00:00:00Z',
      log: { info: () => {}, warning: () => {} },
    })
    const { state } = decodeState(summary)
    // A provider or format error says nothing about the prompt's judgement, so it is reported as itself.
    if (state.lastError !== undefined) throw new Error(`No evaluation, the agent failed: ${state.lastError}`)
    return {
      verdict: result.verdict,
      findings: state.findings.map((f) => ({ ...f, severity: effectiveSeverity(f, BUILTIN_RULES, state) })),
    }
  } finally {
    repo.remove()
  }
}

/** Everything in a result that differs from what the case expects; empty when it matches. */
export function mismatches(c: EvalCase, r: EvalResult): string[] {
  const out: string[] = []
  const describe = (f: EvalResult['findings'][number]): string => {
    const split = (f.split ?? []).map((p) => `${p.concern} [${p.files.join(', ')}]`).join(' | ')
    return `${f.rule} (${f.severity}): ${f.title} - ${f.explanation}${split ? ` Split: ${split}` : ''}`
  }
  const open = r.findings.filter((f) => f.status === 'open')
  const blocking = open.filter((f) => f.severity === 'blocking')
  for (const rule of c.expect.blocking) {
    if (!blocking.some((f) => f.rule === rule)) out.push(`missing blocking ${rule}`)
  }
  for (const f of blocking) if (!c.expect.blocking.includes(f.rule)) out.push(`unexpected ${describe(f)}`)
  for (const f of open) {
    if (f.severity !== 'blocking' && c.expect.absent.includes(f.rule)) out.push(`unexpected ${describe(f)}`)
  }
  for (const [id, status] of Object.entries(c.expect.previous)) {
    const f = r.findings.find((p) => p.id === id)
    if (f?.status !== status) out.push(`${id} is ${f?.status ?? 'gone'}, expected ${status}: ${f?.history.at(-1)?.text ?? 'no change'}`)
  }
  // A blocking split has to separate the parts, or the author gets a useless plan.
  for (const f of blocking) {
    if (f.rule === 'pr-size' || !c.expect.blocking.includes(f.rule) || c.parts === undefined) continue
    const groupsIn = (files: string[]): number => c.parts!.filter((g) => g.some((p) => files.includes(p))).length
    const split = f.split ?? []
    if (split.length < 2 || split.some((p) => groupsIn(p.files) > 1)) out.push(`split does not separate the parts: ${describe(f)}`)
  }
  return out
}
