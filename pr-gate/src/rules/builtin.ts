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
      'The PR is too big to review well. You are given the changed-line count (excluding generated and lock files) and the limit. Decide whether the size is real or mostly mechanical (renames, moves, formatting, generated code). Set `mechanical: true` when most of the change is mechanical, and say why. Test data is not real size either: files that tests or evaluations only read as input or expected output, such as fixtures, snapshots, recorded responses and sample projects, also when written by hand. List all of it in `testData`, whatever else you decide, as file paths or as folders ending in "/" when everything the PR changes under the folder is test data. The action subtracts it, and the finding does not block when the rest is within the limit. That is not yours to decide: when the changed-line count is over the limit, always report this rule, also when the size is mechanical or test data. Look at what reads a file; its folder, its name and the PR description do not decide it. Test code with assertions, and code or configuration that is shipped, built or run, is never test data.',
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
