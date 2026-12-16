import { join } from 'node:path'
import type { Config } from '../types.js'
import { BUILTIN_RULES, type Rule } from './builtin.js'
import { parseRulesFile } from './repo-file.js'
import { resolveRules } from './resolve.js'

export async function loadRules(
  deps: { config: Config; readFile: (p: string) => Promise<string | null> },
  notices: string[],
): Promise<Rule[]> {
  const { config } = deps
  const text = await deps.readFile(join(config.workspace, config.rulesFile))
  const repo = text === null ? { rules: [], warnings: [] } : parseRulesFile(text)
  const resolved = resolveRules(BUILTIN_RULES, repo.rules, config.ruleSettings)
  notices.push(...repo.warnings, ...resolved.warnings)
  return resolved.active
}
