/** Replaces every occurrence of each non-empty secret with `***`; unset secrets are skipped. */
export function redactSecrets(text: string, secrets: readonly (string | undefined)[]): string {
  let out = text
  for (const secret of secrets) if (secret) out = out.replaceAll(secret, '***')
  return out
}
