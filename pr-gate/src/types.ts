export type Severity = 'blocking' | 'advisory'
export type RuleSetting = Severity | 'off'
export type RepoRole = 'none' | 'read' | 'triage' | 'write' | 'maintain' | 'admin'

export interface Config {
  openrouterApiKey: string
  model: string
  githubToken: string
  ruleSettings: Map<string, RuleSetting>
  rulesFile: string
  sizeLimit: number
  sizeExclude: string[]
  timeoutMinutes: number
  onError: 'pass' | 'fail'
  overridePermission: 'write' | 'maintain' | 'admin'
  workspace: string
}
