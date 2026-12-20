export type Severity = 'blocking' | 'advisory'
export type RuleSetting = Severity | 'off'
export type RepoRole = 'none' | 'read' | 'triage' | 'write' | 'maintain' | 'admin'

export interface Config {
  /** Only set when configured; required for `openrouter/` models. */
  openrouterApiKey: string | undefined
  model: string
  githubToken: string
  ruleSettings: Map<string, RuleSetting>
  rulesFile: string
  sizeLimit: number
  sizeExclude: string[]
  splitMinLines: number
  timeoutMinutes: number
  onError: 'pass' | 'fail'
  overridePermission: 'write' | 'maintain' | 'admin'
  /** The pull request checkout: the agent's working directory and the base of `rulesFile`. */
  repoDir: string
}
