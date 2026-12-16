import * as core from '@actions/core'
import { getOctokit } from '@actions/github'
import { readFile as readFileFs } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { runAgent } from './agent/run-opencode.js'
import { handleCommand, type CommentPayload } from './commands/handle.js'
import { ConfigError, readConfig } from './config.js'
import { runGate, type Logger } from './gate.js'
import { createOctokitPort } from './github/octokit-port.js'
import type { GitHubPort } from './github/port.js'
import type { Config } from './types.js'

type Env = Record<string, string | undefined>

export interface MainDeps {
  runGate: typeof runGate
  handleCommand: typeof handleCommand
  createPort: (config: Config, env: Env) => GitHubPort
  runAgent: typeof runAgent
  readFile: (p: string) => Promise<string | null>
  log: Logger & { error(msg: string): void }
  writeSummary: (markdown: string) => Promise<void>
  setSecret: (value: string) => void
}

function createPort(config: Config, env: Env): GitHubPort {
  const [owner, repo, ...rest] = (env.GITHUB_REPOSITORY ?? '').split('/')
  if (!owner || !repo || rest.length > 0) {
    throw new ConfigError(`Invalid GITHUB_REPOSITORY: "${env.GITHUB_REPOSITORY ?? ''}"`)
  }
  return createOctokitPort(getOctokit(config.githubToken), { owner, repo, serverUrl: env.GITHUB_SERVER_URL })
}

async function readFile(p: string): Promise<string | null> {
  try {
    return await readFileFs(p, 'utf-8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw e
  }
}

const realDeps: MainDeps = {
  runGate,
  handleCommand,
  createPort,
  runAgent,
  readFile,
  log: { info: core.info, warning: core.warning, error: core.error },
  writeSummary: async (markdown) => {
    await core.summary.addRaw(markdown).write()
  },
  setSecret: core.setSecret,
}

// Payload fields used here; GitHub's event JSON is trusted but loosely typed.
interface EventPayload {
  action?: string
  pull_request?: { number: number }
  issue?: { number: number; pull_request?: unknown }
  comment?: { id: number; body?: string | null; in_reply_to_id?: number | null; user: { login: string; type: string } }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

async function safeWriteSummary(deps: MainDeps, markdown: string): Promise<void> {
  try {
    await deps.writeSummary(markdown)
  } catch (e) {
    deps.log.warning(`Could not write the job summary: ${message(e)}`)
  }
}

async function runCommand(
  config: Config,
  gh: GitHubPort,
  env: Env,
  event: 'issue_comment' | 'pull_request_review_comment',
  payload: EventPayload,
  deps: MainDeps,
): Promise<void> {
  const { log } = deps
  const comment = payload.comment
  if (payload.action !== 'created' || !comment) {
    log.info(`Ignoring ${event} with action "${payload.action}": only created comments are handled.`)
    return
  }
  if (comment.user.type === 'Bot') {
    log.info('Ignoring comment from a bot.')
    return
  }
  const prNumber =
    event === 'issue_comment' ? (payload.issue?.pull_request ? payload.issue.number : undefined) : payload.pull_request?.number
  const commentPayload: CommentPayload = {
    prNumber,
    commentId: comment.id,
    body: comment.body ?? '',
    author: comment.user.login,
    inReplyTo: event === 'pull_request_review_comment' ? (comment.in_reply_to_id ?? undefined) : undefined,
  }
  await deps.handleCommand({
    config,
    gh,
    event,
    payload: commentPayload,
    runId: Number(env.GITHUB_RUN_ID),
    now: () => new Date().toISOString(),
    readFile: deps.readFile,
    log,
  })
}

export async function main(
  env: Env,
  eventName: string,
  payload: unknown,
  deps: MainDeps = realDeps,
): Promise<number> {
  const { log } = deps
  let config: Config
  try {
    config = readConfig(env)
  } catch (e) {
    if (e instanceof ConfigError) {
      log.error(e.message)
      return 1
    }
    throw e
  }
  if (config.openrouterApiKey) deps.setSecret(config.openrouterApiKey)
  deps.setSecret(config.githubToken)

  const event = payload as EventPayload
  try {
    switch (eventName) {
      case 'pull_request': {
        try {
          const pr = event.pull_request?.number
          if (pr === undefined) throw new Error('pull_request event without pull_request payload')
          const gh = deps.createPort(config, env)
          const result = await deps.runGate({
            config,
            gh,
            runAgent: deps.runAgent,
            readFile: deps.readFile,
            pr,
            now: () => new Date().toISOString(),
            log,
          })
          await safeWriteSummary(deps, result.summary)
          if (result.verdict !== 'fail') return 0
          log.error('PR Gate verdict: blocked')
          return 1
        } catch (e) {
          if (e instanceof ConfigError) throw e
          log.error(message(e))
          if (config.onError === 'fail') return 1
          log.warning('PR Gate could not evaluate this pull request; passing because on-error is "pass".')
          await safeWriteSummary(deps, `PR Gate failed: ${message(e)}`)
          return 0
        }
      }
      case 'issue_comment':
      case 'pull_request_review_comment': {
        try {
          await runCommand(config, deps.createPort(config, env), env, eventName, event, deps)
          return 0
        } catch (e) {
          if (e instanceof ConfigError) throw e
          log.error(message(e))
          return 1
        }
      }
      default:
        log.warning(`Unsupported event "${eventName}": PR Gate handles pull_request and comment events only.`)
        return 0
    }
  } catch (e) {
    log.error(message(e))
    return 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const eventName = process.env.GITHUB_EVENT_NAME ?? ''
  const eventPath = process.env.GITHUB_EVENT_PATH
  let payload: unknown = {}
  try {
    if (eventPath) payload = JSON.parse(await readFileFs(eventPath, 'utf-8'))
  } catch (e) {
    core.error(`Cannot read the event payload: ${message(e)}`)
    process.exit(1)
  }
  process.exitCode = await main(process.env, eventName, payload)
}
