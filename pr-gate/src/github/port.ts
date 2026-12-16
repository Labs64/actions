import type { PrFile } from '../size.js'
import type { RepoRole } from '../types.js'

export interface PullInfo {
  number: number
  headSha: string
  headRepo: string
  baseRepo: string
  draft: boolean
  author: string
  title: string
  body: string
  commits: string[]
}

export interface ThreadRef {
  commentId: number
  nodeId: string | null
  path: string
  level: 'line' | 'file'
}

export interface GitHubPort {
  getPull(number: number): Promise<PullInfo>
  listFiles(number: number): Promise<PrFile[]>
  compare(base: string, head: string): Promise<PrFile[] | 'rewritten'>
  findSummaryComment(number: number): Promise<{ id: number; body: string } | null>
  upsertSummaryComment(number: number, body: string): Promise<{ id: number; url: string }>
  openThread(
    number: number,
    sha: string,
    body: string,
    target: { path: string; line?: number },
    fallbackPath?: string,
  ): Promise<ThreadRef | null>
  replyInThread(number: number, rootCommentId: number, body: string): Promise<void>
  setResolved(threadNodeId: string, resolved: boolean): Promise<'ok' | 'forbidden'>
  threadReplies(
    number: number,
    rootCommentIds: number[],
  ): Promise<Map<number, { author: string; body: string; at: string }[]>>
  threadUrl(number: number, commentId: number): string
  permission(login: string): Promise<RepoRole>
  replyToComment(
    event: 'issue_comment' | 'pull_request_review_comment',
    number: number,
    commentId: number,
    body: string,
  ): Promise<void>
  rerunLatestGateRun(currentRunId: number, headSha: string): Promise<'rerun' | 'in-progress' | 'none'>
}
