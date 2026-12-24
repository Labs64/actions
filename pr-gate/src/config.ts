import { resolve, sep } from 'node:path'
import type { Config, RuleSetting } from './types.js'

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

export const DEFAULT_SIZE_EXCLUDE = [
  '**/package-lock.json',
  '**/yarn.lock',
  '**/pnpm-lock.yaml',
  '**/composer.lock',
  '**/Gemfile.lock',
  '**/Cargo.lock',
  '**/poetry.lock',
  '**/go.sum',
  '**/generated/**',
  'vendor/**',
  'dist/**',
]

type Env = Record<string, string | undefined>

function input(env: Env, name: string): string | undefined {
  const value = env[`PRGATE_${name.toUpperCase().replaceAll('-', '_')}`]
  return value === undefined || value === '' ? undefined : value
}

function lines(value: string): string[] {
  return value.split('\n').map((l) => l.trim()).filter((l) => l !== '')
}

function oneOf<T extends string>(env: Env, name: string, allowed: readonly T[], fallback: T): T {
  const value = input(env, name)
  if (value === undefined) return fallback
  if (!(allowed as readonly string[]).includes(value)) {
    throw new ConfigError(`Invalid ${name}: "${value}" (expected one of ${allowed.join(', ')})`)
  }
  return value as T
}

function positiveInt(env: Env, name: string, fallback: number, max?: number): number {
  const value = input(env, name)
  if (value === undefined) return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1) {
    throw new ConfigError(`Invalid ${name}: "${value}" (expected a positive integer)`)
  }
  if (max !== undefined && n > max) {
    throw new ConfigError(`Invalid ${name}: "${value}" (at most ${max})`)
  }
  return n
}

function parseRules(value: string | undefined): Map<string, RuleSetting> {
  const settings = new Map<string, RuleSetting>()
  for (const line of lines(value ?? '')) {
    const [id, setting = '', ...rest] = line.split(':').map((p) => p.trim())
    if (!id || rest.length > 0 || !['blocking', 'advisory', 'off'].includes(setting)) {
      throw new ConfigError(`Invalid rules line for "${id}": "${line}" (expected <rule>: blocking|advisory|off)`)
    }
    settings.set(id, setting as RuleSetting)
  }
  return settings
}

export const DEFAULT_MODEL = 'opencode/deepseek-v4.1-flash-free'

/** `opencode/` models are free and need no key; `openrouter/` models need the OpenRouter key. */
function model(env: Env): string {
  const value = input(env, 'model') ?? DEFAULT_MODEL
  if (!/^(opencode|openrouter)\/\S+$/.test(value)) {
    throw new ConfigError(`Invalid model: "${value}" (expected opencode/<model> or openrouter/<model>)`)
  }
  return value
}

/** Like actions/checkout, a `path` that leaves the workspace is refused. */
function repoDir(env: Env): string {
  const workspace = resolve(env.GITHUB_WORKSPACE || '/github/workspace')
  const path = input(env, 'path') ?? ''
  const dir = resolve(workspace, path)
  if (dir !== workspace && !dir.startsWith(workspace + sep)) {
    throw new ConfigError(`Invalid path: "${path}" (must be inside the workspace)`)
  }
  return dir
}

export function readConfig(env: Env): Config {
  const modelId = model(env)
  const openrouterApiKey = input(env, 'openrouter-api-key')
  if (modelId.startsWith('openrouter/') && !openrouterApiKey) {
    throw new ConfigError(
      'Missing openrouter-api-key: set the org secret PR_GATE_OPENROUTER_API_KEY and pass it to the action',
    )
  }
  const githubToken = input(env, 'github-token')
  if (!githubToken) throw new ConfigError('Missing github-token')

  const sizeExclude = input(env, 'size-exclude')
  return {
    openrouterApiKey,
    model: modelId,
    githubToken,
    ruleSettings: parseRules(input(env, 'rules')),
    rulesFile: input(env, 'rules-file') ?? '.github/pr-gate-rules.md',
    sizeLimit: positiveInt(env, 'size-limit', 400),
    sizeExclude: sizeExclude === undefined ? [...DEFAULT_SIZE_EXCLUDE] : lines(sizeExclude),
    splitMinLines: positiveInt(env, 'split-min-lines', 30),
    timeoutMinutes: positiveInt(env, 'timeout-minutes', 10, 360),
    onError: oneOf(env, 'on-error', ['pass', 'fail'], 'pass'),
    overridePermission: oneOf(env, 'override-permission', ['write', 'maintain', 'admin'], 'write'),
    repoDir: repoDir(env),
  }
}
