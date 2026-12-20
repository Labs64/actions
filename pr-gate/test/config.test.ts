import { expect, test } from 'vitest'
import { DEFAULT_SIZE_EXCLUDE, readConfig } from '../src/config.js'

const base = { PRGATE_OPENROUTER_API_KEY: 'k', PRGATE_GITHUB_TOKEN: 't', GITHUB_WORKSPACE: '/w' }

test('defaults', () => {
  const c = readConfig(base)
  expect(c.model).toBe('opencode/subq-savant-1.4-free')
  expect(c.rulesFile).toBe('.github/pr-gate-rules.md')
  expect(c.sizeLimit).toBe(400)
  expect(c.timeoutMinutes).toBe(10)
  expect(c.onError).toBe('pass')
  expect(c.overridePermission).toBe('write')
  expect(c.sizeExclude).toEqual(DEFAULT_SIZE_EXCLUDE)
  expect(c.ruleSettings.size).toBe(0)
  expect(c.splitMinLines).toBe(30)
  expect(c.repoDir).toBe('/w')
})
test('the checkout defaults to the default workspace', () => {
  const { GITHUB_WORKSPACE: _, ...env } = base
  expect(readConfig(env).repoDir).toBe('/github/workspace')
})
test('path selects a checkout below the workspace', () => {
  expect(readConfig({ ...base, PRGATE_PATH: '.pr-gate/repo' }).repoDir).toBe('/w/.pr-gate/repo')
  expect(readConfig({ ...base, PRGATE_PATH: 'a/../b/' }).repoDir).toBe('/w/b')
})
test('a path outside the workspace is rejected', () => {
  for (const path of ['..', '../w2', '/etc', 'a/../../x']) {
    expect(() => readConfig({ ...base, PRGATE_PATH: path })).toThrow(`Invalid path: "${path}" (must be inside the workspace)`)
  }
})
test('an openrouter model without a key names input and org secret', () =>
  expect(() => readConfig({ PRGATE_GITHUB_TOKEN: 't', PRGATE_MODEL: 'openrouter/anthropic/claude-sonnet-5.5' })).toThrow(
    /openrouter-api-key.*PR_GATE_OPENROUTER_API_KEY/,
  ))
test('an openrouter model with a key', () => {
  const c = readConfig({ ...base, PRGATE_MODEL: 'openrouter/anthropic/claude-sonnet-5.5' })
  expect(c.model).toBe('openrouter/anthropic/claude-sonnet-5.5')
  expect(c.openrouterApiKey).toBe('k')
})
test('an opencode model needs no key', () => {
  const c = readConfig({ PRGATE_GITHUB_TOKEN: 't', PRGATE_MODEL: 'opencode/big-pickle' })
  expect(c.model).toBe('opencode/big-pickle')
  expect(c.openrouterApiKey).toBeUndefined()
})
test('the default model needs no key', () => expect(readConfig({ PRGATE_GITHUB_TOKEN: 't' }).openrouterApiKey).toBeUndefined())
test('other providers and bare model ids are rejected', () => {
  expect(() => readConfig({ ...base, PRGATE_MODEL: 'anthropic/claude-sonnet-5.5' })).toThrow(
    'Invalid model: "anthropic/claude-sonnet-5.5" (expected opencode/<model> or openrouter/<model>)',
  )
  expect(() => readConfig({ ...base, PRGATE_MODEL: 'big-pickle' })).toThrow(
    'Invalid model: "big-pickle" (expected opencode/<model> or openrouter/<model>)',
  )
  expect(() => readConfig({ ...base, PRGATE_MODEL: 'opencode/' })).toThrow(/Invalid model/)
})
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
test('split-min-lines', () => {
  expect(readConfig({ ...base, PRGATE_SPLIT_MIN_LINES: '50' }).splitMinLines).toBe(50)
  expect(() => readConfig({ ...base, PRGATE_SPLIT_MIN_LINES: '0' })).toThrow('Invalid split-min-lines: "0" (expected a positive integer)')
})
