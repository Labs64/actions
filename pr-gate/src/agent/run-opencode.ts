import { spawn } from 'node:child_process'
import { extractFinalText, extractRunError } from './output.js'

export class AgentRunError extends Error {
  override name = 'AgentRunError'
}

const KILL_GRACE_MS = 5_000
const STDERR_TAIL = 500

/** The agent sees only what OpenCode needs: never GitHub, Actions or pr-gate variables. */
export function agentEnv(env: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) continue
    if (name === 'PATH' || name === 'HOME' || name.startsWith('OPENCODE_')) out[name] = value
  }
  out.OPENCODE_DISABLE_PROJECT_CONFIG = '1'
  return out
}

function duration(ms: number): string {
  return ms >= 60_000 ? `${Number((ms / 60_000).toFixed(2))} min` : `${Number((ms / 1000).toFixed(2))} s`
}

export function runAgent(
  prompt: string,
  opts: { model: string; apiKey: string; cwd: string; timeoutMs: number },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('opencode', ['run', '--format', 'json', '--model', `openrouter/${opts.model}`, prompt], {
      cwd: opts.cwd,
      env: { ...agentEnv(process.env), OPENROUTER_API_KEY: opts.apiKey },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let settled = false
    let killTimer: NodeJS.Timeout | undefined
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-STDERR_TAIL)
    })

    const finish = (fn: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn()
    }
    // OpenCode or the provider may echo the key in an error; it must not reach logs or the summary.
    const fail = (message: string): void =>
      finish(() => reject(new AgentRunError(opts.apiKey ? message.replaceAll(opts.apiKey, '***') : message)))

    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      killTimer = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS)
      killTimer.unref()
      fail(`OpenCode timed out after ${duration(opts.timeoutMs)}`)
    }, opts.timeoutMs)

    child.on('error', (e) => fail(`OpenCode could not be started: ${e.message}`))
    child.on('exit', () => clearTimeout(killTimer))
    child.on('close', (code, signal) => {
      if (code === 0) return finish(() => resolve(extractFinalText(stdout)))
      const detail =
        extractRunError(stdout) ??
        `${code === null ? `signal ${signal}` : `exit code ${code}`}${stderr.trim() ? `: ${stderr.trim()}` : ''}`
      fail(`OpenCode failed: ${detail}`)
    })
  })
}
