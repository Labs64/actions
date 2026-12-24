import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { describe, expect, it } from 'vitest'
import { readConfig } from '../src/config.js'

interface ActionInput {
  description: string
  required?: boolean
  default?: string
}
const action = parse(readFileSync(new URL('../action.yml', import.meta.url), 'utf8')) as {
  name: string
  branding: { icon: string; color: string }
  inputs: Record<string, ActionInput>
  runs: { using: string; image: string; env: Record<string, string> }
}

const EXPECTED_INPUTS = [
  'openrouter-api-key', 'model', 'github-token', 'rules', 'rules-file',
  'size-limit', 'size-exclude', 'split-min-lines', 'timeout-minutes', 'on-error', 'override-permission', 'path',
]

describe('action.yml', () => {
  it('declares exactly the expected inputs, each with a description', () => {
    expect(Object.keys(action.inputs).sort()).toEqual([...EXPECTED_INPUTS].sort())
    for (const input of Object.values(action.inputs)) expect(input.description).toBeTruthy()
    expect(action.inputs['openrouter-api-key']?.required).toBe(false)
  })

  it('maps every input to PRGATE_<NAME> from the same input', () => {
    for (const name of Object.keys(action.inputs)) {
      const key = `PRGATE_${name.toUpperCase().replaceAll('-', '_')}`
      expect(action.runs.env[key]).toBe(`\${{ inputs.${name} }}`)
    }
    expect(Object.keys(action.runs.env)).toHaveLength(Object.keys(action.inputs).length)
  })

  it('runs a pinned docker image with branding', () => {
    expect(action.runs.using).toBe('docker')
    expect(action.runs.image).toBe('docker://ghcr.io/labs64/pr-gate:1.3.0')
    expect(action.branding).toEqual({ icon: 'shield', color: 'blue' })
  })

  it('uses the github token expression as the token default', () => {
    expect(action.inputs['github-token']?.default).toBe('${{ github.token }}')
  })

  it('has defaults equal to the ones readConfig applies', () => {
    const base = { PRGATE_OPENROUTER_API_KEY: 'k', PRGATE_GITHUB_TOKEN: 't' }
    const fromAction: Record<string, string> = { ...base }
    for (const [name, input] of Object.entries(action.inputs)) {
      if (name === 'github-token' || name === 'openrouter-api-key') continue
      fromAction[`PRGATE_${name.toUpperCase().replaceAll('-', '_')}`] = String(input.default)
    }
    expect(readConfig(fromAction)).toEqual(readConfig(base))
  })
})
