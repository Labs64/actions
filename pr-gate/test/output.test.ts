import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { AgentOutputError, extractFinalText, extractRunError, parseAgentOutput } from '../src/agent/output.js'

const readFixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')

test('final text from recorded run', () => expect(extractFinalText(readFixture('opencode-run.ndjson'))).toContain('"ok"'))
test('final text is empty for a failed run', () => expect(extractFinalText(readFixture('opencode-run-error.ndjson'))).toBe(''))
test('final text is the last text event, skipping bad lines', () =>
  expect(
    extractFinalText(
      ['{"type":"text","part":{"text":"a"}}', 'not json', '', '{"type":"text","part":{"text":"b"}}', '{"type":"step-finish"}'].join('\n'),
    ),
  ).toBe('b'))
test('run error from failed run', () =>
  expect(extractRunError(readFixture('opencode-run-error.ndjson'))).toMatch(/^provider\.quota: Insufficient credits/))
test('no run error in successful run', () => expect(extractRunError(readFixture('opencode-run.ndjson'))).toBeUndefined())
test('run error falls back to what exists', () =>
  expect(extractRunError('{"type":"error","error":{"message":"boom"}}')).toBe('boom'))

test('takes the last json block', () =>
  expect(
    parseAgentOutput(
      'x ```json\n{"previous":[],"findings":[]}\n``` y ```json\n{"previous":[],"findings":[{"rule":"r","title":"t","explanation":"e","anchor":"a.ts"}]}\n```',
    ).findings,
  ).toHaveLength(1))
test('bare json accepted', () => expect(parseAgentOutput('{"previous":[],"findings":[]}')).toEqual({ previous: [], findings: [] }))
test('finding needs location or anchor', () =>
  expect(() => parseAgentOutput('{"previous":[],"findings":[{"rule":"r","title":"t","explanation":"e"}]}')).toThrow(AgentOutputError))
test('finding with location accepted', () =>
  expect(
    parseAgentOutput('{"previous":[],"findings":[{"rule":"r","title":"t","explanation":"e","location":{"path":"a.ts","line":3}}]}').findings[0]?.location,
  ).toEqual({ path: 'a.ts', line: 3 }))
test('location line must be positive integer', () =>
  expect(() =>
    parseAgentOutput('{"previous":[],"findings":[{"rule":"r","title":"t","explanation":"e","location":{"path":"a.ts","line":0}}]}'),
  ).toThrow(AgentOutputError))
test('fixed needs a note', () =>
  expect(() => parseAgentOutput('{"previous":[{"id":"F1","status":"fixed","note":""}],"findings":[]}')).toThrow(AgentOutputError))
test('reopened needs a note', () =>
  expect(() => parseAgentOutput('{"previous":[{"id":"F1","status":"reopened","note":""}],"findings":[]}')).toThrow(AgentOutputError))
test('open may have empty note', () =>
  expect(parseAgentOutput('{"previous":[{"id":"F1","status":"open","note":""}],"findings":[]}').previous).toHaveLength(1))
test('previous and findings are required', () => expect(() => parseAgentOutput('{"findings":[]}')).toThrow(AgentOutputError))
test('unknown keys are stripped', () =>
  expect(parseAgentOutput('{"previous":[],"findings":[],"extra":1}')).toEqual({ previous: [], findings: [] }))
test('split items validated', () =>
  expect(() =>
    parseAgentOutput('{"previous":[],"findings":[{"rule":"r","title":"t","explanation":"e","anchor":"a","split":[{"concern":"c"}]}]}'),
  ).toThrow(AgentOutputError))
test('garbage', () => expect(() => parseAgentOutput('sorry, I cannot')).toThrow(AgentOutputError))
test('error message summarises issues', () =>
  expect(() => parseAgentOutput('{"previous":[],"findings":[{"title":"t"}]}')).toThrow(/findings\.0\.rule/))
test('empty anchor does not satisfy location-or-anchor', () =>
  expect(() => parseAgentOutput('{"previous":[],"findings":[{"rule":"r","title":"t","explanation":"e","anchor":""}]}')).toThrow(AgentOutputError))
test('whitespace anchor rejected', () =>
  expect(() => parseAgentOutput('{"previous":[],"findings":[{"rule":"r","title":"t","explanation":"e","anchor":"  "}]}')).toThrow(AgentOutputError))
test('whitespace-only note on fixed rejected', () =>
  expect(() => parseAgentOutput('{"previous":[{"id":"F1","status":"fixed","note":"  "}],"findings":[]}')).toThrow(AgentOutputError))
test('whitespace-only title rejected', () =>
  expect(() => parseAgentOutput('{"previous":[],"findings":[{"rule":"r","title":"  ","explanation":"e","anchor":"a"}]}')).toThrow(AgentOutputError))
