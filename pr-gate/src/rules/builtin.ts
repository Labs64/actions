import type { Severity } from '../types.js'

export interface Rule {
  id: string
  description: string
  severity: Severity
  source: 'builtin' | 'repo'
}

export const BUILTIN_RULES: Rule[] = [
  {
    id: 'pr-size',
    severity: 'blocking',
    source: 'builtin',
    description:
      'The PR is too big to review well. You are given the changed-line count (excluding generated and lock files) and the limit. Decide whether the size is real or mostly mechanical (renames, moves, formatting, generated code). Set `mechanical: true` when most of the change is mechanical, and say why.',
  },
  {
    id: 'single-concern',
    severity: 'blocking',
    source: 'builtin',
    description:
      'The PR solves more than one problem or adds more than one feature, and splitting it would give PRs that each make sense on their own. Identify the problems from the changes: what each change fixes or adds. The PR description may explain intent, but a broad label covering several changes ("hardening", "cleanup", "robustness", "support for X") does not make them one goal. A change that another change needs belongs to the same concern. The same kind of change made in several places is also one concern, however many files, modules or languages it touches: one mistake corrected wherever it occurs, one API or dependency replaced at all its uses, one check or convention applied across the codebase. Before you report, describe for each part the mistake it corrects, or the change it makes, without naming the component, the resource or the effect. If the descriptions match, the parts are one concern and you do not report them, as with a missing permission check in an HTTP handler, a queue consumer and a command-line tool. That each place has its own component, effect, code and tests, or could be merged alone, is no reason to split. If the descriptions differ, the parts are separate problems, even in the same category or area, as with two pricing bugs, one a wrong rounding and one an outdated tax rate. Only report this when the split is clear: the parts solve different problems, and each would be complete and correct if merged alone. If in doubt, do not report it. Parts may change the same files. If code, tests or documentation in one part depend on the other, the split is not clear. A small change that the main change needs is not a separate concern, and a split whose smallest part is under the split threshold is not reported. Name each concern and list its files in `split`; a file changed by several parts is listed under each.',
  },
  {
    id: 'no-mixed-cleanup',
    severity: 'blocking',
    source: 'builtin',
    description:
      'The PR mixes cleanup or refactoring with a functional change. Separate the cleanup files or hunks from the functional ones in `split`; a file with both is listed under each. Cleanup under the split threshold is not reported. When this applies, do not also report `single-concern` for the same split.',
  },
]
