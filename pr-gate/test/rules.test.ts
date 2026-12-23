import { expect, test } from 'vitest'
import { BUILTIN_RULES } from '../src/rules/builtin.js'
import { parseRulesFile } from '../src/rules/repo-file.js'
import { resolveRules } from '../src/rules/resolve.js'

test('builtin ids and severities', () =>
  expect(BUILTIN_RULES.map(r => [r.id, r.severity])).toEqual([['pr-size','blocking'],['single-concern','blocking']]))
test('parse rules file', () => {
  const { rules, warnings } = parseRulesFile('intro\n## a-rule (blocking)\nLine 1\nLine 2\n\n## b-rule (advisory)\nText\n## bad heading\nx')
  expect(rules).toEqual([
    { id: 'a-rule', severity: 'blocking', description: 'Line 1\nLine 2', source: 'repo' },
    { id: 'b-rule', severity: 'advisory', description: 'Text', source: 'repo' },
  ])
  expect(warnings[0]).toMatch(/bad heading/)
})
test('empty rule body is a warning', () => expect(parseRulesFile('## x (blocking)\n').warnings[0]).toMatch(/x/))
test('duplicate id keeps the first and warns', () => {
  const { rules, warnings } = parseRulesFile('## a (blocking)\none\n## a (advisory)\ntwo')
  expect(rules.map(r => [r.id, r.description])).toEqual([['a', 'one']])
  expect(warnings[0]).toContain('"a"')
})
test('repo rule shadowing builtin is rejected', () => {
  const r = resolveRules(BUILTIN_RULES, [{ id: 'pr-size', severity: 'advisory', description: 'd', source: 'repo' }], new Map())
  expect(r.active.find(x => x.id === 'pr-size')!.source).toBe('builtin')
  expect(r.warnings[0]).toMatch(/pr-size/)
})
test('settings apply to builtin and repo rules', () => {
  const r = resolveRules(BUILTIN_RULES, [{ id: 'x', severity: 'blocking', description: 'd', source: 'repo' }],
    new Map([['pr-size', 'off'], ['x', 'advisory']]))
  expect(r.active.map(a => [a.id, a.severity])).toEqual([['single-concern','blocking'],['x','advisory']])
})
test('a setting for the former ID no-mixed-cleanup is ignored with a warning', () => {
  const r = resolveRules(BUILTIN_RULES, [], new Map([['no-mixed-cleanup', 'off']]))
  expect(r.active).toEqual(BUILTIN_RULES)
  expect(r.warnings).toEqual(['Setting for unknown rule "no-mixed-cleanup" was ignored.'])
})
test('repo rule with a former built-in ID is rejected', () => {
  const r = resolveRules(BUILTIN_RULES, [{ id: 'no-mixed-cleanup', severity: 'advisory', description: 'd', source: 'repo' }], new Map())
  expect(r.active).toEqual(BUILTIN_RULES)
  expect(r.warnings).toEqual(['Repository rule "no-mixed-cleanup" has a former ID of the built-in rule "single-concern" and was ignored.'])
})
test('unknown setting id warns', () =>
  expect(resolveRules(BUILTIN_RULES, [], new Map([['nope', 'off']])).warnings[0]).toMatch(/nope/))
test('heading inside a fenced code block stays in the body', () => {
  const md = '## a (blocking)\nUse:\n```md\n## example\n```\nDone'
  const { rules, warnings } = parseRulesFile(md)
  expect(warnings).toEqual([])
  expect(rules).toEqual([{ id: 'a', severity: 'blocking', description: 'Use:\n```md\n## example\n```\nDone', source: 'repo' }])
})
test('unclosed fence warns and swallows later headings', () => {
  const { rules, warnings } = parseRulesFile('## x (blocking)\n```\ncode\n## y (blocking)\nmore')
  expect(rules.map(r => r.id)).toEqual(['x'])
  expect(warnings).toHaveLength(1)
  expect(warnings[0]).toContain('Unclosed code fence in rule "x"')
})
test('a ``` fence is not closed by a ~~~ line', () => {
  const { rules, warnings } = parseRulesFile('## x (blocking)\n```\n~~~\n## y (blocking)\n```\n## z (advisory)\nt')
  expect(warnings).toEqual([])
  expect(rules.map(r => r.id)).toEqual(['x', 'z'])
  expect(rules[0]!.description).toBe('```\n~~~\n## y (blocking)\n```')
})
