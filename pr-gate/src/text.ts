/** Cuts `text` to at most `max` characters, ending a shortened text with `…`. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text
  return max <= 0 ? '' : `${text.slice(0, max - 1)}…`
}
