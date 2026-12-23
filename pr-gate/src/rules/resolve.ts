import type { RuleSetting } from '../types.js'
import { currentRuleId } from './alias.js'
import type { Rule } from './builtin.js'

export function resolveRules(
  builtin: Rule[],
  repo: Rule[],
  settings: Map<string, RuleSetting>,
): { active: Rule[]; warnings: string[] } {
  const warnings: string[] = []
  const builtinIds = new Set(builtin.map(r => r.id))
  const repoRules = repo.filter(r => {
    const id = currentRuleId(r.id)
    if (!builtinIds.has(id)) return true
    warnings.push(
      id === r.id
        ? `Repository rule "${r.id}" has the same ID as a built-in rule and was ignored.`
        : `Repository rule "${r.id}" has a former ID of the built-in rule "${id}" and was ignored.`,
    )
    return false
  })
  const all = [...builtin, ...repoRules]
  const known = new Set(all.map(r => r.id))
  for (const id of settings.keys()) {
    if (!known.has(id)) warnings.push(`Setting for unknown rule "${id}" was ignored.`)
  }
  const active: Rule[] = []
  for (const rule of all) {
    const setting = settings.get(rule.id)
    if (setting === 'off') continue
    active.push(setting ? { ...rule, severity: setting } : rule)
  }
  return { active, warnings }
}
