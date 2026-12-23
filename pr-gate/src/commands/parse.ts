import type { RepoRole } from '../types.js'

export type Target = { type: 'finding'; id: string } | { type: 'rule'; id: string }

export type Command =
  | { kind: 'override'; target?: Target; reason: string }
  | { kind: 'revoke'; target?: Target }
  | { kind: 'rerun' }
  | { kind: 'reset' }

export type ParseResult = Command | { kind: 'invalid'; message: string }

const PREFIX = '/pr-gate'
const FINDING_ID = /^F[1-9]\d*$/
const RULE_ID = /^[a-z0-9][a-z0-9-]*$/
const INVALID_MESSAGE =
  'Unknown /pr-gate command. Valid commands: `/pr-gate override [<rule|F<n>>] [: reason]`, `/pr-gate revoke [<rule|F<n>>]`, `/pr-gate rerun`, `/pr-gate reset`.'

const LINE_BREAK = /\r\n|[\r\n\u0085\u000b\u000c\u2028\u2029]/
const REASON_MAX_CHARS = 200

const ROLE_ORDER: RepoRole[] = ['none', 'read', 'triage', 'write', 'maintain', 'admin']

// Returns null when the comment is not a command. Only the first line is inspected.
export function parseCommand(body: string): ParseResult | null {
  const line = (body.split(LINE_BREAK)[0] ?? '').trim()
  if (line !== PREFIX && !line.startsWith(`${PREFIX} `) && !line.startsWith(`${PREFIX}\t`)) return null

  const rest = line.slice(PREFIX.length).trim()
  const match = /^([^\s:]*)\s*([\s\S]*)$/.exec(rest)
  const subcommand = match?.[1] ?? ''
  const args = match?.[2] ?? ''

  switch (subcommand) {
    case 'override':
      return parseOverride(args)
    case 'revoke':
      return parseRevoke(args)
    case 'rerun':
      return args === '' ? { kind: 'rerun' } : invalid()
    case 'reset':
      return args === '' ? { kind: 'reset' } : invalid()
    default:
      return invalid()
  }
}

function parseOverride(args: string): ParseResult {
  const colon = args.indexOf(':')
  const reason = colon === -1 ? '' : [...args.slice(colon + 1).trim()].slice(0, REASON_MAX_CHARS).join('')
  const targetText = (colon === -1 ? args : args.slice(0, colon)).trim()
  if (targetText === '') return { kind: 'override', reason }
  const target = parseTarget(targetText)
  if (target === null) return invalid()
  return { kind: 'override', target, reason }
}

function parseRevoke(args: string): ParseResult {
  if (args === '') return { kind: 'revoke' }
  const target = parseTarget(args)
  if (target === null) return invalid()
  return { kind: 'revoke', target }
}

function parseTarget(text: string): Target | null {
  if (FINDING_ID.test(text)) return { type: 'finding', id: text }
  if (RULE_ID.test(text)) return { type: 'rule', id: text }
  return null
}

function invalid(): { kind: 'invalid'; message: string } {
  return { kind: 'invalid', message: INVALID_MESSAGE }
}

export function meetsPermission(role: RepoRole, min: 'write' | 'maintain' | 'admin'): boolean {
  return ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(min)
}
