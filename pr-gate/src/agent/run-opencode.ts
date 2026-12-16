import { type ChildProcessByStdio, spawn } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import { redactSecrets } from '../redact.js'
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

/**
 * The collected stderr keeps `STDERR_TAIL + key.length` chars, so it may start with a key fragment.
 * Masking with a same-length placeholder keeps the length, so the tail cut always drops that
 * fragment; the placeholder then collapses to `***`.
 */
function stderrTail(collected: string, apiKey: string | undefined): string {
  const masked = apiKey ? collected.replaceAll(apiKey, '\u0000'.repeat(apiKey.length)) : collected
  return masked.slice(-STDERR_TAIL).replace(/\u0000+/g, '***').trim()
}

export function runAgent(
  prompt: string,
  opts: { model: string; apiKey: string | undefined; cwd: string; timeoutMs: number },
): Promise<string> {
  const keyLength = opts.apiKey?.length ?? 0
  // OpenCode or the provider may echo the key in an error; it must not reach logs or the summary.
  const redact = (text: string): string => redactSecrets(text, [opts.apiKey])
  return new Promise((resolve, reject) => {
    let child: ChildProcessByStdio<Writable, Readable, Readable>
    try {
      // The prompt goes on stdin: as an argument it can exceed Linux's 128 KiB per-argument limit.
      // The model id is `<provider>/<model>`, as OpenCode expects; only OpenRouter models get the key.
      const env = agentEnv(process.env)
      if (opts.apiKey && opts.model.startsWith('openrouter/')) env.OPENROUTER_API_KEY = opts.apiKey
      child = spawn('opencode', ['run', '--format', 'json', '--model', opts.model], {
        cwd: opts.cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
    } catch (e) {
      reject(new AgentRunError(redact(`OpenCode could not be started: ${(e as Error).message}`)))
      return
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    let killTimer: NodeJS.Timeout | undefined
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      // Keep enough to redact a key that straddles the tail boundary; see stderrTail.
      stderr = (stderr + chunk).slice(-(STDERR_TAIL + keyLength))
    })

    const finish = (fn: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn()
    }
    const fail = (message: string): void =>
      finish(() => reject(new AgentRunError(redact(message))))

    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      killTimer = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS)
      killTimer.unref()
      fail(`OpenCode timed out after ${duration(opts.timeoutMs)}`)
    }, opts.timeoutMs)

    child.on('error', (e) => fail(`OpenCode could not be started: ${e.message}`))
    // EPIPE when OpenCode exits or fails to start before reading the whole prompt; 'close' reports the outcome.
    child.stdin.on('error', () => {})
    child.stdin.end(prompt)
    child.on('exit', () => clearTimeout(killTimer))
    child.on('close', (code, signal) => {
      if (code === 0) return finish(() => resolve(extractFinalText(stdout)))
      const tail = stderrTail(stderr, opts.apiKey)
      const detail =
        extractRunError(stdout) ??
        `${code === null ? `signal ${signal}` : `exit code ${code}`}${tail ? `: ${tail}` : ''}`
      fail(`OpenCode failed: ${detail}`)
    })
  })
}
