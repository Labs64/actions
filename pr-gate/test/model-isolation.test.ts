import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runAgent } from '../src/agent/run-opencode.js'

// Runs the real OpenCode with the shipped config against a local stand-in for OpenRouter, and checks that
// every model request names the pinned model. Without `agents.title.disabled`, OpenCode sends the first
// message (the prompt, with the PR content) to a second, cheaper model to name the session.
// The test needs the OpenCode CLI at the version pinned in the Dockerfile. CI sets REQUIRE_OPENCODE=1 so a
// missing or wrong CLI fails there instead of skipping.
const SHIPPED_CONFIG = fileURLToPath(new URL('../opencode/opencode.json', import.meta.url))
const DOCKERFILE = fileURLToPath(new URL('../Dockerfile', import.meta.url))
const MODEL = 'anthropic/claude-haiku-5.5'

function installedVersion(): string | undefined {
  try {
    return execFileSync('opencode', ['--version'], { encoding: 'utf8' }).trim().replace(/^opencode v/, '')
  } catch {
    return undefined
  }
}

async function pinnedVersion(): Promise<string> {
  const dockerfile = await readFile(DOCKERFILE, 'utf8')
  const match = /@opencode\/cli@(\S+)/.exec(dockerfile)
  if (!match) throw new Error('No pinned OpenCode version in the Dockerfile')
  return match[1]!
}

const version = installedVersion()
const required = process.env.REQUIRE_OPENCODE === '1'
const pinned = await pinnedVersion()
const usable = version === pinned
if (required && !usable) {
  throw new Error(`REQUIRE_OPENCODE=1 but opencode is ${version ?? 'missing'}; the Dockerfile pins ${pinned}`)
}

describe.skipIf(!usable)('model isolation', () => {
  let server: Server
  let dir: string
  const requests: { path: string; model: string | undefined }[] = []
  const saved = { ...process.env }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pr-gate-isolation-'))
    server = createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => (body += chunk))
      req.on('end', () => {
        let model: string | undefined
        try {
          model = (JSON.parse(body) as { model?: string }).model
        } catch {
          /* not JSON */
        }
        if (req.method === 'POST') requests.push({ path: req.url ?? '', model })
        if (!req.url?.includes('chat/completions')) {
          res.writeHead(404)
          res.end('{}')
          return
        }
        const chunk = (delta: object, finish: string | null) =>
          `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(chunk({ role: 'assistant', content: 'ok' }, null))
        res.write(chunk({}, 'stop'))
        res.write(
          `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model, choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\n`,
        )
        res.end('data: [DONE]\n\n')
      })
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const port = (server.address() as AddressInfo).port
    await writeFile(join(dir, 'README.md'), '# workspace\n')
    process.env.HOME = join(dir, 'home')
    process.env.OPENCODE_CONFIG = SHIPPED_CONFIG
    process.env.OPENCODE_CONFIG_CONTENT = JSON.stringify({
      provider: { openrouter: { options: { baseURL: `http://127.0.0.1:${port}/v1` } } },
    })
  })

  afterAll(async () => {
    process.env = saved
    await new Promise((done) => server.close(done))
    await rm(dir, { recursive: true, force: true })
  })

  it('sends every request to the pinned model only', async () => {
    await runAgent('Review this change. SECRET-PR-CONTENT', {
      model: `openrouter/${MODEL}`,
      apiKey: 'test-key',
      cwd: dir,
      timeoutMs: 60_000,
    })
    expect(requests.length).toBeGreaterThan(0)
    expect(requests.map((r) => r.model)).toEqual(requests.map(() => MODEL))
  }, 90_000)
})
