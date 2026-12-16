import type { getOctokit } from '@actions/github'
import type { PrFile } from '../size.js'
import type { RepoRole } from '../types.js'
import type { GitHubPort, PullInfo, ThreadRef } from './port.js'

type Octokit = ReturnType<typeof getOctokit>

export interface OctokitPortOptions {
  owner: string
  repo: string
  botLogin?: string
  serverUrl?: string
}

const SUMMARY_MARKER = '<!-- pr-gate:summary -->'
const COMPARE_FILE_CAP = 300
const ROLES: readonly RepoRole[] = ['none', 'read', 'triage', 'write', 'maintain', 'admin']

const THREADS_QUERY = `query($owner: String!, $repo: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { id comments(first: 1) { nodes { databaseId } } }
      }
    }
  }
}`

const RESOLVE_MUTATION = `mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { id } } }`
const UNRESOLVE_MUTATION = `mutation($id: ID!) { unresolveReviewThread(input: { threadId: $id }) { thread { id } } }`

interface ThreadsPage {
  repository: {
    pullRequest: {
      reviewThreads: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null }
        nodes: { id: string; comments: { nodes: { databaseId: number | null }[] } }[]
      }
    } | null
  }
}

function statusOf(err: unknown): number | undefined {
  return typeof err === 'object' && err !== null ? (err as { status?: number }).status : undefined
}

function hasForbidden(value: unknown): boolean {
  const errors = typeof value === 'object' && value !== null ? (value as { errors?: unknown }).errors : undefined
  return Array.isArray(errors) && errors.some((e) => (e as { type?: string } | null)?.type === 'FORBIDDEN')
}

interface ApiFile {
  filename: string
  additions: number
  deletions: number
  patch?: string
  previous_filename?: string
}

function toPrFile(f: ApiFile): PrFile {
  return { path: f.filename, additions: f.additions, deletions: f.deletions, patch: f.patch, previousPath: f.previous_filename }
}

export function createOctokitPort(octokit: Octokit, opts: OctokitPortOptions): GitHubPort {
  const { owner, repo } = opts
  const botLogin = opts.botLogin ?? 'github-actions[bot]'
  const serverUrl = opts.serverUrl ?? 'https://github.com'
  const { rest } = octokit

  async function findThreadNodeId(number: number, commentId: number): Promise<string | null> {
    let after: string | null = null
    for (;;) {
      const data: ThreadsPage = await octokit.graphql<ThreadsPage>(THREADS_QUERY, { owner, repo, number, after })
      const threads = data.repository.pullRequest?.reviewThreads
      if (!threads) return null
      const hit = threads.nodes.find((t) => t.comments.nodes[0]?.databaseId === commentId)
      if (hit) return hit.id
      if (!threads.pageInfo.hasNextPage) return null
      after = threads.pageInfo.endCursor
    }
  }

  async function findSummary(number: number): Promise<{ id: number; body: string } | null> {
    const comments = await octokit.paginate(rest.issues.listComments, { owner, repo, issue_number: number, per_page: 100 })
    // The gate creates its summary once; if several exist, the oldest is the real one.
    const mine = comments
      .filter((c) => c.user?.login === botLogin && (c.body ?? '').startsWith(SUMMARY_MARKER))
      .sort((a, b) => a.id - b.id)
    return mine[0] ? { id: mine[0].id, body: mine[0].body ?? '' } : null
  }

  return {
    async getPull(number): Promise<PullInfo> {
      const { data } = await rest.pulls.get({ owner, repo, pull_number: number })
      const commits = await octokit.paginate(rest.pulls.listCommits, { owner, repo, pull_number: number, per_page: 100 })
      return {
        number: data.number,
        headSha: data.head.sha,
        headRepo: data.head.repo?.full_name ?? '',
        baseRepo: data.base.repo.full_name,
        draft: data.draft ?? false,
        author: data.user.login,
        title: data.title,
        body: data.body ?? '',
        commits: commits.map((c) => c.commit.message),
      }
    },

    async listFiles(number) {
      const files = await octokit.paginate(rest.pulls.listFiles, { owner, repo, pull_number: number, per_page: 100 })
      return files.map(toPrFile)
    },

    async compare(base, head) {
      let data
      try {
        ;({ data } = await rest.repos.compareCommitsWithBasehead({ owner, repo, basehead: `${base}...${head}`, per_page: 100 }))
      } catch (err) {
        if (statusOf(err) === 404) return 'rewritten'
        throw err
      }
      if (data.status === 'diverged' || data.status === 'behind') return 'rewritten'
      const files = data.files ?? []
      // GitHub caps compare at 300 files; a capped list is incomplete.
      if (files.length >= COMPARE_FILE_CAP) return 'rewritten'
      return files.map(toPrFile)
    },

    async findSummaryComment(number) {
      return findSummary(number)
    },

    async upsertSummaryComment(number, body) {
      const existing = await findSummary(number)
      const { data } = existing
        ? await rest.issues.updateComment({ owner, repo, comment_id: existing.id, body })
        : await rest.issues.createComment({ owner, repo, issue_number: number, body })
      return { id: data.id, url: data.html_url }
    },

    async openThread(number, sha, body, target, fallbackPath) {
      const attempts: { path: string; line?: number }[] = []
      if (target.line !== undefined) attempts.push({ path: target.path, line: target.line })
      attempts.push({ path: target.path })
      if (fallbackPath !== undefined && fallbackPath !== target.path) attempts.push({ path: fallbackPath })

      for (const attempt of attempts) {
        const place =
          attempt.line !== undefined
            ? { path: attempt.path, line: attempt.line, side: 'RIGHT' as const }
            : { path: attempt.path, subject_type: 'file' as const }
        let commentId: number
        try {
          const { data } = await rest.pulls.createReviewComment({
            owner, repo, pull_number: number, commit_id: sha, body, ...place,
          })
          commentId = data.id
        } catch (err) {
          if (statusOf(err) === 422) continue
          throw err
        }
        // The comment exists now; keep it even if the node id lookup fails.
        const nodeId = await findThreadNodeId(number, commentId)
        const ref: ThreadRef = { commentId, nodeId, path: attempt.path, level: attempt.line !== undefined ? 'line' : 'file' }
        return ref
      }
      return null
    },

    async replyInThread(number, rootCommentId, body) {
      await rest.pulls.createReplyForReviewComment({ owner, repo, pull_number: number, comment_id: rootCommentId, body })
    },

    async setResolved(threadNodeId, resolved) {
      try {
        const res = await octokit.graphql(resolved ? RESOLVE_MUTATION : UNRESOLVE_MUTATION, { id: threadNodeId })
        return hasForbidden(res) ? 'forbidden' : 'ok'
      } catch (err) {
        if (hasForbidden(err)) return 'forbidden'
        throw err
      }
    },

    async threadReplies(number, rootCommentIds) {
      const roots = new Set(rootCommentIds)
      const result = new Map<number, { author: string; body: string; at: string }[]>(rootCommentIds.map((id) => [id, []]))
      const comments = await octokit.paginate(rest.pulls.listReviewComments, { owner, repo, pull_number: number, per_page: 100 })
      for (const c of comments) {
        const root = c.in_reply_to_id
        if (root === undefined || root === null || !roots.has(root) || c.id === root) continue
        const author = c.user?.login ?? ''
        if (author === botLogin) continue
        result.get(root)!.push({ author, body: c.body, at: c.created_at })
      }
      return result
    },

    threadUrl(number, commentId) {
      return `${serverUrl}/${owner}/${repo}/pull/${number}#discussion_r${commentId}`
    },

    async permission(login) {
      try {
        const { data } = await rest.repos.getCollaboratorPermissionLevel({ owner, repo, username: login })
        const role = data.role_name ?? data.permission
        return (ROLES as readonly string[]).includes(role) ? (role as RepoRole) : 'none'
      } catch (err) {
        if (statusOf(err) === 404) return 'none'
        throw err
      }
    },

    async replyToComment(event, number, commentId, body) {
      if (event === 'issue_comment') {
        await rest.issues.createComment({ owner, repo, issue_number: number, body })
      } else {
        await rest.pulls.createReplyForReviewComment({ owner, repo, pull_number: number, comment_id: commentId, body })
      }
    },

    async rerunLatestGateRun(currentRunId, headSha) {
      const { data: current } = await rest.actions.getWorkflowRun({ owner, repo, run_id: currentRunId })
      const { data } = await rest.actions.listWorkflowRuns({
        owner, repo, workflow_id: current.workflow_id, head_sha: headSha, event: 'pull_request', per_page: 20,
      })
      const latest = data.workflow_runs
        .filter((r) => r.id !== currentRunId)
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]
      if (!latest) return 'none'
      if (latest.status !== 'completed') return 'in-progress'
      await rest.actions.reRunWorkflow({ owner, repo, run_id: latest.id })
      return 'rerun'
    },
  }
}
