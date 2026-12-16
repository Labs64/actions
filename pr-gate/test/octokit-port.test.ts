import { describe, expect, it, vi } from 'vitest'
import type { getOctokit } from '@actions/github'
import { createOctokitPort } from '../src/github/octokit-port.js'

type Octokit = ReturnType<typeof getOctokit>
const SUMMARY = '<!-- pr-gate:summary -->'
const opts = { owner: 'o', repo: 'r' }

function http(status: number): Error & { status: number } {
  return Object.assign(new Error(`HTTP ${status}`), { status })
}

// Stub shaped like octokit.rest.*, octokit.paginate and octokit.graphql.
// paginate(fn, params) resolves to whatever `pages` holds for the fn's name.
function make(rest: Record<string, Record<string, unknown>> = {}, graphql: unknown = vi.fn(), pages: Record<string, unknown[]> = {}) {
  const paginate = vi.fn(async (fn: { name?: string; _key?: string }) => pages[fn._key ?? ''] ?? [])
  const octokit = { rest, paginate, graphql } as unknown as Octokit
  return { octokit, paginate, graphql: graphql as ReturnType<typeof vi.fn> }
}
const key = (k: string) => Object.assign(vi.fn(), { _key: k })

describe('getPull', () => {
  it('maps pull data and commit messages', async () => {
    const get = vi.fn().mockResolvedValue({
      data: {
        number: 7,
        head: { sha: 'abc', repo: { full_name: 'fork/r' } },
        base: { repo: { full_name: 'o/r' } },
        draft: true,
        user: { login: 'alice' },
        title: 'T',
        body: null,
      },
    })
    const listCommits = key('commits')
    const { octokit } = make({ pulls: { get, listCommits } }, vi.fn(), { commits: [{ commit: { message: 'm1' } }, { commit: { message: 'm2' } }] })
    expect(await createOctokitPort(octokit, opts).getPull(7)).toEqual({
      number: 7,
      headSha: 'abc',
      headRepo: 'fork/r',
      baseRepo: 'o/r',
      draft: true,
      author: 'alice',
      title: 'T',
      body: '',
      commits: ['m1', 'm2'],
    })
  })

  it('uses an empty headRepo when the fork was deleted', async () => {
    const get = vi.fn().mockResolvedValue({
      data: { number: 1, head: { sha: 's', repo: null }, base: { repo: { full_name: 'o/r' } }, draft: false, user: { login: 'a' }, title: '', body: 'b' },
    })
    const { octokit } = make({ pulls: { get, listCommits: key('commits') } })
    expect((await createOctokitPort(octokit, opts).getPull(1)).headRepo).toBe('')
  })
})

describe('listFiles', () => {
  it('pages files and keeps patch and previous_filename', async () => {
    const { octokit } = make({ pulls: { listFiles: key('files') } }, vi.fn(), {
      files: [
        { filename: 'a.ts', additions: 1, deletions: 2, patch: '@@', previous_filename: 'old.ts' },
        { filename: 'b.png', additions: 0, deletions: 0 },
      ],
    })
    expect(await createOctokitPort(octokit, opts).listFiles(1)).toEqual([
      { path: 'a.ts', additions: 1, deletions: 2, patch: '@@', previousPath: 'old.ts' },
      { path: 'b.png', additions: 0, deletions: 0, patch: undefined, previousPath: undefined },
    ])
  })
})

describe('compare', () => {
  it('maps files', async () => {
    const compareCommitsWithBasehead = vi.fn().mockResolvedValue({
      data: { status: 'ahead', files: [{ filename: 'a.ts', additions: 3, deletions: 1, patch: 'p' }] },
    })
    const { octokit } = make({ repos: { compareCommitsWithBasehead } })
    const res = await createOctokitPort(octokit, opts).compare('b', 'h')
    expect(compareCommitsWithBasehead).toHaveBeenCalledWith(expect.objectContaining({ owner: 'o', repo: 'r', basehead: 'b...h' }))
    expect(res).toEqual([{ path: 'a.ts', additions: 3, deletions: 1, patch: 'p', previousPath: undefined }])
  })

  it('returns [] when files is missing', async () => {
    const compareCommitsWithBasehead = vi.fn().mockResolvedValue({ data: { status: 'identical' } })
    const { octokit } = make({ repos: { compareCommitsWithBasehead } })
    expect(await createOctokitPort(octokit, opts).compare('b', 'h')).toEqual([])
  })

  it('returns rewritten on 404', async () => {
    const compareCommitsWithBasehead = vi.fn().mockRejectedValue(http(404))
    const { octokit } = make({ repos: { compareCommitsWithBasehead } })
    expect(await createOctokitPort(octokit, opts).compare('b', 'h')).toBe('rewritten')
  })

  it.each(['diverged', 'behind'])('returns rewritten when status is %s', async (status) => {
    const compareCommitsWithBasehead = vi.fn().mockResolvedValue({ data: { status, files: [] } })
    const { octokit } = make({ repos: { compareCommitsWithBasehead } })
    expect(await createOctokitPort(octokit, opts).compare('b', 'h')).toBe('rewritten')
  })

  it('returns rewritten when the response hits the 300-file cap', async () => {
    const files = Array.from({ length: 300 }, (_, i) => ({ filename: `f${i}`, additions: 1, deletions: 0 }))
    const compareCommitsWithBasehead = vi.fn().mockResolvedValue({ data: { status: 'ahead', files } })
    const { octokit } = make({ repos: { compareCommitsWithBasehead } })
    expect(await createOctokitPort(octokit, opts).compare('b', 'h')).toBe('rewritten')
  })

  it('rethrows other errors', async () => {
    const compareCommitsWithBasehead = vi.fn().mockRejectedValue(http(500))
    const { octokit } = make({ repos: { compareCommitsWithBasehead } })
    await expect(createOctokitPort(octokit, opts).compare('b', 'h')).rejects.toMatchObject({ status: 500 })
  })
})

describe('summary comment', () => {
  const comments = [
    { id: 1, body: 'hello', user: { login: 'github-actions[bot]' }, updated_at: '2026-01-01T00:00:00Z' },
    { id: 2, body: `${SUMMARY}\nold`, user: { login: 'github-actions[bot]' }, updated_at: '2026-01-02T00:00:00Z' },
    { id: 3, body: `${SUMMARY}\nforged`, user: { login: 'mallory' }, updated_at: '2026-01-09T00:00:00Z' },
    { id: 4, body: `${SUMMARY}\nnew`, user: { login: 'github-actions[bot]' }, updated_at: '2026-01-03T00:00:00Z' },
    { id: 5, body: `text ${SUMMARY}`, user: { login: 'github-actions[bot]' }, updated_at: '2026-01-10T00:00:00Z' },
  ]

  it('finds the oldest bot summary and ignores other authors', async () => {
    const { octokit } = make({ issues: { listComments: key('comments') } }, vi.fn(), { comments: [comments[3], comments[1], comments[2], comments[4]] })
    expect(await createOctokitPort(octokit, opts).findSummaryComment(1)).toEqual({ id: 2, body: `${SUMMARY}\nold` })
  })

  it('ignores a marker comment by someone else', async () => {
    const { octokit } = make({ issues: { listComments: key('comments') } }, vi.fn(), { comments: [comments[2]] })
    expect(await createOctokitPort(octokit, opts).findSummaryComment(1)).toBeNull()
  })

  it('honours a custom botLogin', async () => {
    const { octokit } = make({ issues: { listComments: key('comments') } }, vi.fn(), { comments })
    const port = createOctokitPort(octokit, { ...opts, botLogin: 'mallory' })
    expect(await port.findSummaryComment(1)).toEqual({ id: 3, body: `${SUMMARY}\nforged` })
  })

  it('upsert updates the found comment', async () => {
    const updateComment = vi.fn().mockResolvedValue({ data: { id: 4, html_url: 'u4' } })
    const createComment = vi.fn()
    const { octokit } = make({ issues: { listComments: key('comments'), updateComment, createComment } }, vi.fn(), { comments: [comments[3]] })
    expect(await createOctokitPort(octokit, opts).upsertSummaryComment(1, 'B')).toEqual({ id: 4, url: 'u4' })
    expect(updateComment).toHaveBeenCalledWith({ owner: 'o', repo: 'r', comment_id: 4, body: 'B' })
    expect(createComment).not.toHaveBeenCalled()
  })

  it('upsert creates when none exists', async () => {
    const updateComment = vi.fn()
    const createComment = vi.fn().mockResolvedValue({ data: { id: 9, html_url: 'u9' } })
    const { octokit } = make({ issues: { listComments: key('comments'), updateComment, createComment } })
    expect(await createOctokitPort(octokit, opts).upsertSummaryComment(3, 'B')).toEqual({ id: 9, url: 'u9' })
    expect(createComment).toHaveBeenCalledWith({ owner: 'o', repo: 'r', issue_number: 3, body: 'B' })
    expect(updateComment).not.toHaveBeenCalled()
  })
})

describe('openThread', () => {
  const threadsPage = (nodes: { id: string; databaseId: number }[], hasNextPage = false, endCursor: string | null = null) => ({
    repository: {
      pullRequest: {
        reviewThreads: {
          pageInfo: { hasNextPage, endCursor },
          nodes: nodes.map((n) => ({ id: n.id, comments: { nodes: [{ databaseId: n.databaseId }] } })),
        },
      },
    },
  })

  it('creates a line comment and resolves the node id via GraphQL', async () => {
    const createReviewComment = vi.fn().mockResolvedValue({ data: { id: 55 } })
    const graphql = vi.fn().mockResolvedValue(threadsPage([{ id: 'T1', databaseId: 55 }]))
    const { octokit } = make({ pulls: { createReviewComment } }, graphql)
    const ref = await createOctokitPort(octokit, opts).openThread(4, 'sha1', 'body', { path: 'a.ts', line: 12 })
    expect(createReviewComment).toHaveBeenCalledWith({
      owner: 'o', repo: 'r', pull_number: 4, commit_id: 'sha1', path: 'a.ts', line: 12, side: 'RIGHT', body: 'body',
    })
    expect(ref).toEqual({ commentId: 55, nodeId: 'T1', path: 'a.ts', level: 'line' })
  })

  it('pages through reviewThreads to find the thread', async () => {
    const createReviewComment = vi.fn().mockResolvedValue({ data: { id: 55 } })
    const graphql = vi
      .fn()
      .mockResolvedValueOnce(threadsPage([{ id: 'T0', databaseId: 1 }], true, 'cur'))
      .mockResolvedValueOnce(threadsPage([{ id: 'T9', databaseId: 55 }]))
    const { octokit } = make({ pulls: { createReviewComment } }, graphql)
    const ref = await createOctokitPort(octokit, opts).openThread(4, 's', 'b', { path: 'a.ts', line: 1 })
    expect(ref?.nodeId).toBe('T9')
    expect(graphql.mock.calls[1][1]).toMatchObject({ after: 'cur', number: 4, owner: 'o', repo: 'r' })
  })

  it('creates a file-level comment when there is no line', async () => {
    const createReviewComment = vi.fn().mockResolvedValue({ data: { id: 56 } })
    const graphql = vi.fn().mockResolvedValue(threadsPage([{ id: 'T2', databaseId: 56 }]))
    const { octokit } = make({ pulls: { createReviewComment } }, graphql)
    const ref = await createOctokitPort(octokit, opts).openThread(4, 'sha1', 'b', { path: 'a.ts' })
    expect(createReviewComment).toHaveBeenCalledWith({
      owner: 'o', repo: 'r', pull_number: 4, commit_id: 'sha1', path: 'a.ts', subject_type: 'file', body: 'b',
    })
    expect(ref?.level).toBe('file')
  })

  it('retries as file-level on the same path after 422 on the line', async () => {
    const createReviewComment = vi.fn().mockRejectedValueOnce(http(422)).mockResolvedValueOnce({ data: { id: 57 } })
    const graphql = vi.fn().mockResolvedValue(threadsPage([{ id: 'T3', databaseId: 57 }]))
    const { octokit } = make({ pulls: { createReviewComment } }, graphql)
    const ref = await createOctokitPort(octokit, opts).openThread(4, 's', 'b', { path: 'a.ts', line: 3 }, 'z.ts')
    expect(createReviewComment).toHaveBeenCalledTimes(2)
    expect(createReviewComment.mock.calls[1][0]).toMatchObject({ path: 'a.ts', subject_type: 'file' })
    expect(createReviewComment.mock.calls[1][0]).not.toHaveProperty('line')
    expect(ref).toEqual({ commentId: 57, nodeId: 'T3', path: 'a.ts', level: 'file' })
  })

  it('retries on the fallback path after 422 on that path too', async () => {
    const createReviewComment = vi
      .fn()
      .mockRejectedValueOnce(http(422))
      .mockRejectedValueOnce(http(422))
      .mockResolvedValueOnce({ data: { id: 58 } })
    const graphql = vi.fn().mockResolvedValue(threadsPage([{ id: 'T4', databaseId: 58 }]))
    const { octokit } = make({ pulls: { createReviewComment } }, graphql)
    const ref = await createOctokitPort(octokit, opts).openThread(4, 's', 'b', { path: 'a.ts', line: 3 }, 'z.ts')
    expect(createReviewComment.mock.calls[2][0]).toMatchObject({ path: 'z.ts', subject_type: 'file' })
    expect(ref).toEqual({ commentId: 58, nodeId: 'T4', path: 'z.ts', level: 'file' })
  })

  it('keeps the thread with a null nodeId when the lookup finds nothing', async () => {
    const createReviewComment = vi.fn().mockResolvedValue({ data: { id: 70 } })
    const graphql = vi.fn().mockResolvedValue(threadsPage([{ id: 'T1', databaseId: 1 }]))
    const { octokit } = make({ pulls: { createReviewComment } }, graphql)
    const ref = await createOctokitPort(octokit, opts).openThread(4, 's', 'b', { path: 'a.ts', line: 1 })
    expect(ref).toEqual({ commentId: 70, nodeId: null, path: 'a.ts', level: 'line' })
  })

  it('returns null when every attempt fails with 422', async () => {
    const createReviewComment = vi.fn().mockRejectedValue(http(422))
    const { octokit } = make({ pulls: { createReviewComment } })
    expect(await createOctokitPort(octokit, opts).openThread(4, 's', 'b', { path: 'a.ts', line: 3 }, 'z.ts')).toBeNull()
    expect(createReviewComment).toHaveBeenCalledTimes(3)
  })

  it('does not retry the fallback when it equals the target path', async () => {
    const createReviewComment = vi.fn().mockRejectedValue(http(422))
    const { octokit } = make({ pulls: { createReviewComment } })
    expect(await createOctokitPort(octokit, opts).openThread(4, 's', 'b', { path: 'a.ts' }, 'a.ts')).toBeNull()
    expect(createReviewComment).toHaveBeenCalledTimes(1)
  })

  it('rethrows non-422 errors', async () => {
    const createReviewComment = vi.fn().mockRejectedValue(http(500))
    const { octokit } = make({ pulls: { createReviewComment } })
    await expect(createOctokitPort(octokit, opts).openThread(4, 's', 'b', { path: 'a.ts', line: 1 })).rejects.toMatchObject({ status: 500 })
  })
})

describe('replyInThread', () => {
  it('replies to the root review comment', async () => {
    const createReplyForReviewComment = vi.fn().mockResolvedValue({})
    const { octokit } = make({ pulls: { createReplyForReviewComment } })
    await createOctokitPort(octokit, opts).replyInThread(4, 55, 'hi')
    expect(createReplyForReviewComment).toHaveBeenCalledWith({ owner: 'o', repo: 'r', pull_number: 4, comment_id: 55, body: 'hi' })
  })
})

describe('setResolved', () => {
  it('calls resolveReviewThread', async () => {
    const graphql = vi.fn().mockResolvedValue({})
    const { octokit } = make({}, graphql)
    expect(await createOctokitPort(octokit, opts).setResolved('T1', true)).toBe('ok')
    expect(graphql.mock.calls[0][0]).toContain('resolveReviewThread')
    expect(graphql.mock.calls[0][0]).not.toContain('unresolveReviewThread')
    expect(graphql.mock.calls[0][1]).toEqual({ id: 'T1' })
  })

  it('calls unresolveReviewThread', async () => {
    const graphql = vi.fn().mockResolvedValue({})
    const { octokit } = make({}, graphql)
    await createOctokitPort(octokit, opts).setResolved('T1', false)
    expect(graphql.mock.calls[0][0]).toContain('unresolveReviewThread')
  })

  it('returns forbidden on a FORBIDDEN GraphQL error', async () => {
    const err = Object.assign(new Error('nope'), { errors: [{ type: 'FORBIDDEN', message: 'x' }] })
    const { octokit } = make({}, vi.fn().mockRejectedValue(err))
    expect(await createOctokitPort(octokit, opts).setResolved('T1', true)).toBe('forbidden')
  })

  it('returns forbidden on a FORBIDDEN error carried in the response', async () => {
    const res = { errors: [{ type: 'FORBIDDEN' }] }
    const { octokit } = make({}, vi.fn().mockResolvedValue(res))
    expect(await createOctokitPort(octokit, opts).setResolved('T1', true)).toBe('forbidden')
  })

  it('rethrows other errors', async () => {
    const err = Object.assign(new Error('boom'), { errors: [{ type: 'NOT_FOUND' }] })
    const { octokit } = make({}, vi.fn().mockRejectedValue(err))
    await expect(createOctokitPort(octokit, opts).setResolved('T1', true)).rejects.toBe(err)
  })
})

describe('threadReplies', () => {
  it('groups replies by root, excluding the bot and the root itself', async () => {
    const { octokit } = make({ pulls: { listReviewComments: key('rc') } }, vi.fn(), {
      rc: [
        { id: 10, user: { login: 'alice' }, body: 'root', created_at: 't0' },
        { id: 11, in_reply_to_id: 10, user: { login: 'bob' }, body: 'reply', created_at: 't1' },
        { id: 12, in_reply_to_id: 10, user: { login: 'github-actions[bot]' }, body: 'Fixed in abc1234', created_at: 't2' },
        { id: 13, in_reply_to_id: 99, user: { login: 'bob' }, body: 'other thread', created_at: 't3' },
        { id: 14, in_reply_to_id: 20, user: { login: 'carol' }, body: 'x', created_at: 't4' },
      ],
    })
    const res = await createOctokitPort(octokit, opts).threadReplies(4, [10, 20])
    expect(res.get(10)).toEqual([{ author: 'bob', body: 'reply', at: 't1' }])
    expect(res.get(20)).toEqual([{ author: 'carol', body: 'x', at: 't4' }])
    expect(res.has(99)).toBe(false)
  })

  it('returns empty arrays for roots without replies', async () => {
    const { octokit } = make({ pulls: { listReviewComments: key('rc') } })
    const res = await createOctokitPort(octokit, opts).threadReplies(4, [10])
    expect(res.get(10)).toEqual([])
  })
})

describe('threadUrl', () => {
  it('builds the discussion anchor', () => {
    const { octokit } = make()
    expect(createOctokitPort(octokit, opts).threadUrl(4, 55)).toBe('https://github.com/o/r/pull/4#discussion_r55')
    expect(createOctokitPort(octokit, { ...opts, serverUrl: 'https://ghe.example' }).threadUrl(4, 55)).toBe(
      'https://ghe.example/o/r/pull/4#discussion_r55',
    )
  })
})

describe('permission', () => {
  const run = async (data: unknown) => {
    const getCollaboratorPermissionLevel = vi.fn().mockResolvedValue({ data })
    const { octokit } = make({ repos: { getCollaboratorPermissionLevel } })
    return createOctokitPort(octokit, opts).permission('alice')
  }
  it.each(['admin', 'maintain', 'write', 'triage', 'read', 'none'])('maps role_name %s', async (role) => {
    expect(await run({ role_name: role, permission: 'write' })).toBe(role)
  })
  it('falls back to permission', async () => {
    expect(await run({ permission: 'admin' })).toBe('admin')
  })
  it('maps unknown roles to none', async () => {
    expect(await run({ role_name: 'custom-role' })).toBe('none')
  })
  it('returns none on 404', async () => {
    const getCollaboratorPermissionLevel = vi.fn().mockRejectedValue(http(404))
    const { octokit } = make({ repos: { getCollaboratorPermissionLevel } })
    expect(await createOctokitPort(octokit, opts).permission('ghost')).toBe('none')
  })
  it('rethrows other errors', async () => {
    const getCollaboratorPermissionLevel = vi.fn().mockRejectedValue(http(500))
    const { octokit } = make({ repos: { getCollaboratorPermissionLevel } })
    await expect(createOctokitPort(octokit, opts).permission('x')).rejects.toMatchObject({ status: 500 })
  })
})

describe('replyToComment', () => {
  it('posts an issue comment for issue_comment events', async () => {
    const createComment = vi.fn().mockResolvedValue({})
    const { octokit } = make({ issues: { createComment } })
    await createOctokitPort(octokit, opts).replyToComment('issue_comment', 4, 99, 'hi')
    expect(createComment).toHaveBeenCalledWith({ owner: 'o', repo: 'r', issue_number: 4, body: 'hi' })
  })
  it('replies to the review comment for pull_request_review_comment events', async () => {
    const createReplyForReviewComment = vi.fn().mockResolvedValue({})
    const { octokit } = make({ pulls: { createReplyForReviewComment } })
    await createOctokitPort(octokit, opts).replyToComment('pull_request_review_comment', 4, 99, 'hi')
    expect(createReplyForReviewComment).toHaveBeenCalledWith({ owner: 'o', repo: 'r', pull_number: 4, comment_id: 99, body: 'hi' })
  })
})

describe('rerunLatestGateRun', () => {
  const setup = (runs: unknown[]) => {
    const getWorkflowRun = vi.fn().mockResolvedValue({ data: { workflow_id: 321 } })
    const listWorkflowRuns = vi.fn().mockResolvedValue({ data: { workflow_runs: runs } })
    const reRunWorkflow = vi.fn().mockResolvedValue({})
    const { octokit } = make({ actions: { getWorkflowRun, listWorkflowRuns, reRunWorkflow } })
    return { port: createOctokitPort(octokit, opts), getWorkflowRun, listWorkflowRuns, reRunWorkflow }
  }

  it('reruns the newest completed run, excluding the current one', async () => {
    const t = setup([
      { id: 100, status: 'in_progress', created_at: '2026-01-05T00:00:00Z' },
      { id: 90, status: 'completed', created_at: '2026-01-04T00:00:00Z' },
      { id: 80, status: 'completed', created_at: '2026-01-03T00:00:00Z' },
    ])
    expect(await t.port.rerunLatestGateRun(100, 'sha')).toBe('rerun')
    expect(t.getWorkflowRun).toHaveBeenCalledWith({ owner: 'o', repo: 'r', run_id: 100 })
    expect(t.listWorkflowRuns).toHaveBeenCalledWith({
      owner: 'o', repo: 'r', workflow_id: 321, head_sha: 'sha', event: 'pull_request', per_page: 20,
    })
    expect(t.reRunWorkflow).toHaveBeenCalledWith({ owner: 'o', repo: 'r', run_id: 90 })
  })

  it('picks by created_at, not list order', async () => {
    const t = setup([
      { id: 1, status: 'completed', created_at: '2026-01-01T00:00:00Z' },
      { id: 2, status: 'completed', created_at: '2026-01-02T00:00:00Z' },
    ])
    expect(await t.port.rerunLatestGateRun(100, 'sha')).toBe('rerun')
    expect(t.reRunWorkflow).toHaveBeenCalledWith({ owner: 'o', repo: 'r', run_id: 2 })
  })

  it('returns in-progress without rerunning when the newest run is not completed', async () => {
    const t = setup([
      { id: 5, status: 'queued', created_at: '2026-01-06T00:00:00Z' },
      { id: 4, status: 'completed', created_at: '2026-01-04T00:00:00Z' },
    ])
    expect(await t.port.rerunLatestGateRun(100, 'sha')).toBe('in-progress')
    expect(t.reRunWorkflow).not.toHaveBeenCalled()
  })

  it('returns none when there are no other runs', async () => {
    const t = setup([{ id: 100, status: 'in_progress', created_at: '2026-01-05T00:00:00Z' }])
    expect(await t.port.rerunLatestGateRun(100, 'sha')).toBe('none')
    expect(t.reRunWorkflow).not.toHaveBeenCalled()
  })
})
