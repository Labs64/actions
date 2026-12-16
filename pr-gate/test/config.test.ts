import { expect, test } from 'vitest'
import { DEFAULT_SIZE_EXCLUDE, readConfig } from '../src/config.js'

const base = { PRGATE_OPENROUTER_API_KEY: 'k', PRGATE_GITHUB_TOKEN: 't', GITHUB_WORKSPACE: '/w' }

test('defaults', () => {
  const c = readConfig(base)
  expect(c.model).toBe('anthropic/claude-sonnet-5.5')
  expect(c.rulesFile).toBe('.github/pr-gate-rules.md')
  expect(c.sizeLimit).toBe(400)
  expect(c.timeoutMinutes).toBe(10)
  expect(c.onError).toBe('pass')
  expect(c.overridePermission).toBe('write')
  expect(c.sizeExclude).toEqual(DEFAULT_SIZE_EXCLUDE)
  expect(c.ruleSettings.size).toBe(0)
  expect(c.workspace).toBe('/w')
})
test('workspace defaults', () => {
  const { GITHUB_WORKSPACE: _, ...env } = base
  expect(readConfig(env).workspace).toBe('/github/workspace')
})
test('missing api key names input and org secret', () =>
  expect(() => readConfig({ PRGATE_GITHUB_TOKEN: 't' })).toThrow(/openrouter-api-key.*PR_GATE_OPENROUTER_API_KEY/))
test('missing github token names input', () =>
  expect(() => readConfig({ PRGATE_OPENROUTER_API_KEY: 'k' })).toThrow(/github-token/))
test('rules lines', () => {
  const c = readConfig({ ...base, PRGATE_RULES: 'no-mixed-cleanup: advisory\n pr-size : off \n\n' })
  expect([...c.ruleSettings]).toEqual([['no-mixed-cleanup', 'advisory'], ['pr-size', 'off']])
})
test('bad rule setting', () => expect(() => readConfig({ ...base, PRGATE_RULES: 'pr-size: maybe' })).toThrow(/rules.*pr-size/))
test('bad numbers and enums', () => {
  expect(() => readConfig({ ...base, PRGATE_SIZE_LIMIT: '0' })).toThrow(/size-limit/)
  expect(() => readConfig({ ...base, PRGATE_ON_ERROR: 'ignore' })).toThrow(/on-error/)
  expect(() => readConfig({ ...base, PRGATE_OVERRIDE_PERMISSION: 'read' })).toThrow(/override-permission/)
})
test('size-exclude replaces defaults', () =>
  expect(readConfig({ ...base, PRGATE_SIZE_EXCLUDE: 'a/**\n\nb/**' }).sizeExclude).toEqual(['a/**', 'b/**']))
test('timeout-minutes is capped at 360', () => {
  expect(readConfig({ ...base, PRGATE_TIMEOUT_MINUTES: '360' }).timeoutMinutes).toBe(360)
  expect(() => readConfig({ ...base, PRGATE_TIMEOUT_MINUTES: '361' })).toThrow(/timeout-minutes.*360/)
})
