/** Former rule IDs that commands and saved states may still use. */
const ALIASES: ReadonlyMap<string, string> = new Map([['no-mixed-cleanup', 'single-concern']])

/** The current ID of a rule; IDs without an alias are returned unchanged. */
export function currentRuleId(id: string): string {
  return ALIASES.get(id) ?? id
}
