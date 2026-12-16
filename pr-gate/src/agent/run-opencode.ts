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

    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      killTimer = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS)
      killTimer.unref()
      finish(() => reject(new AgentRunError(`OpenCode timed out after ${Math.round(opts.timeoutMs / 1000)} s`)))
    }, opts.timeoutMs)

    child.on('error', (e) => finish(() => reject(new AgentRunError(`OpenCode could not be started: ${e.message}`))))
    child.on('exit', () => clearTimeout(killTimer))
    child.on('close', (code, signal) =>
      finish(() => {
        if (code === 0) return resolve(extractFinalText(stdout))
        const detail =
          extractRunError(stdout) ??
          `${code === null ? `signal ${signal}` : `exit code ${code}`}${stderr.trim() ? `: ${stderr.trim()}` : ''}`
        reject(new AgentRunError(`OpenCode failed: ${detail}`))
      }),
    )
  })
}
