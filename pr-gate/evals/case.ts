import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'yaml'
import { z } from 'zod'
import type { PrFile } from '../src/size.js'

const CASES_DIR = fileURLToPath(new URL('./cases/', import.meta.url))

const PreviousSchema = z.strictObject({
  rule: z.string(),
  title: z.string(),
  explanation: z.string(),
  anchor: z.string(),
  split: z.array(z.strictObject({ concern: z.string(), files: z.array(z.string()) })).optional(),
  status: z.enum(['open', 'fixed']),
})

const CaseSchema = z.strictObject({
  /** What the case guards; for people, never shown to the model. */
  why: z.string().min(1),
  /** Reuse the `base` and `head` trees of another case. */
  tree: z.string().optional(),
  title: z.string().min(1),
  body: z.string().default(''),
  commits: z.array(z.string()).min(1),
  sizeLimit: z.number().int().positive().default(400),
  /** The split a reviewer could propose, right or wrong: groups of changed files. */
  parts: z.array(z.array(z.string()).min(1)).min(2).optional(),
  /** The smallest of `parts` is under the split threshold on purpose. */
  belowThreshold: z.boolean().default(false),
  /** Findings of earlier reviews, `F1`, `F2` and so on, which make this a follow-up run. */
  previous: z.array(PreviousSchema).default([]),
  expect: z.strictObject({
    /** Exactly these rules have a blocking finding. */
    blocking: z.array(z.string()),
    /** These rules have no finding at all, not even an advisory one. */
    absent: z.array(z.string()).default([]),
    /** Status of a previous finding after the run, by ID. */
    previous: z.record(z.string(), z.enum(['open', 'fixed'])).default({}),
  }),
})

export type EvalCase = z.infer<typeof CaseSchema> & { name: string }

export function loadCases(): EvalCase[] {
  return readdirSync(CASES_DIR)
    .sort()
    .map((name) => ({ name, ...CaseSchema.parse(parse(readFileSync(join(CASES_DIR, name, 'case.yml'), 'utf8'))) }))
}

export interface Checkout {
  dir: string
  files: PrFile[]
  remove(): void
}

/**
 * Builds the pull request in a temporary repository: `base`, then `head` copied over it. The folder
 * name and content give the model no hint about the case, and its own `.git` keeps the agent inside.
 */
export function checkout(c: EvalCase): Checkout {
  const dir = mkdtempSync(join(tmpdir(), 'repo-'))
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
  const tree = join(CASES_DIR, c.tree ?? c.name)
  git('init', '-q')
  if (existsSync(join(tree, 'base'))) cpSync(join(tree, 'base'), dir, { recursive: true })
  git('add', '-A', '-f')
  const base = git('write-tree').trim()
  cpSync(join(tree, 'head'), dir, { recursive: true })
  git('add', '-A', '-f')

  const files = git('diff', '--cached', '--no-renames', '--numstat', base)
    .trim()
    .split('\n')
    .filter((l) => l !== '')
    .map((line): PrFile => {
      const [additions, deletions, path] = line.split('\t') as [string, string, string]
      const diff = git('diff', '--cached', '--no-renames', '--no-color', '--no-ext-diff', base, '--', path)
      // GitHub's `patch` starts at the first hunk.
      return { path, additions: Number(additions), deletions: Number(deletions), patch: diff.slice(diff.indexOf('@@')).trimEnd() }
    })
  return { dir, files, remove: () => rmSync(dir, { recursive: true, force: true }) }
}
