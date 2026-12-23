import type { ThreadAction } from './reconcile.js'
import { type ClearedFinding, type Finding, MAX_CLEARED, type ResetRequest, type State } from './state.js'

/** The state a requested reset reviews with: nothing of earlier reviews except the used IDs, rule overrides and the record of cleared findings. */
export function blankForReset(s: State): State {
  const blank: State = { ...s, findings: [] }
  delete blank.lastReviewedSha
  delete blank.overflow
  return blank
}

/**
 * Completes a reset once its review succeeded: records the open findings of `before` as cleared in
 * the reviewed state and closes their threads. Fixed findings are dropped, their threads are closed already.
 */
export function completeReset(
  reviewed: State,
  before: Finding[],
  reset: ResetRequest,
  headSha: string,
): { state: State; cleared: Finding[]; actions: ThreadAction[] } {
  const cleared = before.filter((f) => f.status === 'open')
  const all: ClearedFinding[] = [
    ...(reviewed.cleared ?? []),
    ...cleared.map((f) => ({
      id: f.id,
      rule: f.rule,
      title: f.title,
      ...(f.thread ? { thread: { commentId: f.thread.commentId } } : {}),
      by: reset.by,
      at: reset.at,
      sha: headSha,
    })),
  ]
  const state: State = { ...reviewed }
  delete state.reset
  if (all.length > 0) state.cleared = all.slice(-MAX_CLEARED)
  const omitted = (reviewed.clearedOmitted ?? 0) + Math.max(0, all.length - MAX_CLEARED)
  if (omitted > 0) state.clearedOmitted = omitted
  const text = `Cleared in ${headSha.slice(0, 7)}: @${reset.by} asked for a review without earlier findings (\`/pr-gate reset\`).`
  const actions = cleared.flatMap((f): ThreadAction[] => [
    { kind: 'reply', id: f.id, text },
    { kind: 'resolve', id: f.id },
  ])
  return { state, cleared, actions }
}
