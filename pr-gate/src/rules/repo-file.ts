import type { Rule } from './builtin.js'

const HEADING = /^## ([a-z0-9][a-z0-9-]*) \((blocking|advisory)\)\s*$/

export function parseRulesFile(markdown: string): { rules: Rule[]; warnings: string[] } {
  const rules: Rule[] = []
  const warnings: string[] = []
  const seen = new Set<string>()
  let current: { id: string; severity: Rule['severity'] } | null = null
  let skipping = false
  let body: string[] = []
  let fence: string | null = null
  let fenceOwner = ''

  const flush = () => {
    if (!current) return
    const description = body.join('\n').trim()
    if (!description) warnings.push(`Rule "${current.id}" has an empty description and was skipped.`)
    else if (seen.has(current.id)) warnings.push(`Duplicate rule "${current.id}" was ignored; the first definition is used.`)
    else {
      seen.add(current.id)
      rules.push({ id: current.id, severity: current.severity, description, source: 'repo' })
    }
    current = null
  }

  for (const line of markdown.split(/\r?\n/)) {
    const fenceMatch = /^\s*(```|~~~)/.exec(line)
    if (fenceMatch) {
      if (fence === null) {
        fence = fenceMatch[1]!
        fenceOwner = current ? current.id : 'outside a valid rule'
      }
      else if (fence === fenceMatch[1]) fence = null
    }
    if (fence === null && !fenceMatch && line.startsWith('## ')) {
      flush()
      body = []
      const m = HEADING.exec(line)
      if (m) {
        current = { id: m[1]!, severity: m[2] as Rule['severity'] }
        skipping = false
      } else {
        warnings.push(`Heading "${line.trim()}" is not a valid rule heading (expected "## <id> (blocking|advisory)") and was skipped.`)
        skipping = true
      }
    } else if (current && !skipping) {
      body.push(line)
    }
  }
  if (fence !== null) warnings.push(`Unclosed code fence in rule "${fenceOwner}"; rules after it were not read.`)
  flush()
  return { rules, warnings }
}
