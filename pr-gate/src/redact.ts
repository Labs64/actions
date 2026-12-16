/** Replaces every occurrence of each non-empty secret with `***`. */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  let out = text
  for (const secret of secrets) if (secret) out = out.replaceAll(secret, '***')
  return out
}
