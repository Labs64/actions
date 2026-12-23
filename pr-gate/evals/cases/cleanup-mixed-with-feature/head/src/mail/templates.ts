type Values = Record<string, unknown>

const MAX_SUBJECT_LENGTH = 78

export function render(template: string, values: Values): string {
  let result = template
  for (const [name, value] of Object.entries(values)) {
    result = result.replaceAll(`{{${name}}}`, () => String(value ?? ''))
  }
  return result
}

export function subject(template: string, values: Values): string {
  const line = render(template, values).replaceAll('\n', ' ')
  return line.length > MAX_SUBJECT_LENGTH ? `${line.slice(0, MAX_SUBJECT_LENGTH - 1)}…` : line
}
