import { expect, test } from 'vitest'
import { meetsPermission, parseCommand } from '../src/commands/parse.js'

test('parses override with finding target and reason', () => {
  expect(parseCommand('/pr-gate override F3: rename is part of the fix')).toEqual({
    kind: 'override',
    target: { type: 'finding', id: 'F3' },
    reason: 'rename is part of the fix',
  })
})

test('parses override with rule target and no reason', () => {
  expect(parseCommand('/pr-gate override no-mixed-cleanup')).toEqual({
    kind: 'override',
    target: { type: 'rule', id: 'no-mixed-cleanup' },
    reason: '',
  })
})

test('parses override with reason and no target', () => {
  expect(parseCommand('/pr-gate override: ok')).toEqual({ kind: 'override', reason: 'ok' })
})

test('parses revoke with finding target', () => {
  expect(parseCommand('/pr-gate revoke F3')).toEqual({ kind: 'revoke', target: { type: 'finding', id: 'F3' } })
})

test('parses rerun', () => {
  expect(parseCommand('/pr-gate rerun')).toEqual({ kind: 'rerun' })
})

test('parses reset, without arguments only', () => {
  expect(parseCommand('/pr-gate reset')).toEqual({ kind: 'reset' })
  expect(parseCommand('/pr-gate reset F1')).toMatchObject({ kind: 'invalid' })
})

test('unknown subcommand is invalid and lists valid commands', () => {
  const result = parseCommand('/pr-gate frobnicate')
  expect(result).toMatchObject({ kind: 'invalid' })
  expect(result).toHaveProperty('message')
  expect((result as { message: string }).message).toMatch(/override.*revoke.*rerun.*reset/)
})

test('bare /pr-gate is invalid', () => {
  expect(parseCommand('/pr-gate')).toMatchObject({ kind: 'invalid' })
})

test('command must be at the start of the comment', () => {
  expect(parseCommand('hello /pr-gate rerun')).toBeNull()
})

test('a longer word that starts with /pr-gate is not a command', () => {
  expect(parseCommand('/pr-gatex')).toBeNull()
})

test('only the first line is parsed, leading whitespace is ignored', () => {
  expect(parseCommand('  /pr-gate rerun\nthanks')).toEqual({ kind: 'rerun' })
})

test('CRLF line endings are handled', () => {
  expect(parseCommand('/pr-gate rerun\r\nthanks')).toEqual({ kind: 'rerun' })
})

test('rerun with trailing text is invalid', () => {
  expect(parseCommand('/pr-gate rerun now')).toMatchObject({ kind: 'invalid' })
})

test('revoke with no target is allowed', () => {
  expect(parseCommand('/pr-gate revoke')).toEqual({ kind: 'revoke' })
})

test('revoke with trailing text after the target is invalid', () => {
  expect(parseCommand('/pr-gate revoke F3 please')).toMatchObject({ kind: 'invalid' })
})

test('override with a malformed target is invalid', () => {
  expect(parseCommand('/pr-gate override F0: reason')).toMatchObject({ kind: 'invalid' })
  expect(parseCommand('/pr-gate override Bad_Rule: reason')).toMatchObject({ kind: 'invalid' })
})

test('subcommands are case-sensitive', () => {
  expect(parseCommand('/pr-gate RERUN')).toMatchObject({ kind: 'invalid' })
})

test('meetsPermission follows the role order', () => {
  expect(meetsPermission('maintain', 'write')).toBe(true)
  expect(meetsPermission('triage', 'write')).toBe(false)
  expect(meetsPermission('admin', 'admin')).toBe(true)
  expect(meetsPermission('write', 'maintain')).toBe(false)
})

test('a lone CR ends the first line', () => {
  expect(parseCommand('/pr-gate override F1: ok\rinjected')).toEqual({
    kind: 'override',
    target: { type: 'finding', id: 'F1' },
    reason: 'ok',
  })
})

test('Unicode line separators end the first line', () => {
  for (const sep of [' ', ' ', '\u0085', '\u000b', '\u000c']) {
    expect(parseCommand(`/pr-gate override F1: ok${sep}injected`)).toEqual({
      kind: 'override',
      target: { type: 'finding', id: 'F1' },
      reason: 'ok',
    })
  }
})

test('override reason is capped at 200 characters', () => {
  const long = 'a'.repeat(250)
  expect(parseCommand(`/pr-gate override F1: ${long}`)).toEqual({
    kind: 'override',
    target: { type: 'finding', id: 'F1' },
    reason: 'a'.repeat(200),
  })
})

test('override reason at exactly 200 characters is kept whole', () => {
  const exact = 'b'.repeat(200)
  expect(parseCommand(`/pr-gate override: ${exact}`)).toEqual({ kind: 'override', reason: exact })
})
