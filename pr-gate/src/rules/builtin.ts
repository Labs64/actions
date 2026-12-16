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
      'The PR covers more than one concern and can clearly be split into two or more PRs. Only report this when the split is clear. Name each concern and list the files belonging to it in `split`.',
  },
  {
    id: 'no-mixed-cleanup',
    severity: 'blocking',
    source: 'builtin',
    description:
      'The PR mixes cleanup or refactoring with a functional change. Separate the cleanup files or hunks from the functional ones in `split`. When this applies, do not also report `single-concern` for the same split.',
  },
]
