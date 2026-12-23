import { z } from 'zod'
import type { Location } from '../state.js'
import { truncate } from '../text.js'

export class AgentOutputError extends Error {
  override name = 'AgentOutputError'
}

// Caps keep the summary comment under GitHub's size limit; over-long text is shortened, not rejected.
const nonEmpty = z.string().trim().min(1)
const clipped = (max: number) => z.string().transform((s) => truncate(s, max))
const nonEmptyClipped = (max: number) => nonEmpty.transform((s) => truncate(s, max))
const PATH_MAX = 500

const LocationSchema = z.object({ path: nonEmptyClipped(PATH_MAX), line: z.number().int().positive() })

const SplitSchema = z
  .array(z.object({ concern: z.string(), files: z.array(z.string()) }))
  .transform((entries) =>
    entries
      .map((e) => ({
        concern: truncate(e.concern.trim(), 300),
        files: e.files.filter((f) => f.trim().length > 0).slice(0, 50).map((f) => truncate(f, PATH_MAX)),
      }))
      .filter((e) => e.concern.length > 0 && e.files.length > 0)
      .slice(0, 10),
  )

// Entries over the cap stay counted in the size.
const TestDataSchema = z
  .array(z.string())
  .transform((entries) => entries.filter((e) => e.trim().length > 0).slice(0, 50).map((e) => truncate(e.trim(), PATH_MAX)))

const PreviousVerdictSchema = z
  .object({
    id: nonEmpty,
    status: z.enum(['open', 'updated', 'fixed', 'reopened']),
    note: clipped(1000),
    explanation: clipped(2000).optional(),
    location: LocationSchema.optional(),
    anchor: nonEmptyClipped(PATH_MAX).optional(),
    testData: TestDataSchema.optional(),
  })
  .refine((v) => v.note.trim().length > 0 || v.status === 'open' || v.status === 'updated', {
    message: `note is required for status "fixed" and "reopened"`,
    path: ['note'],
  })

const NewFindingSchema = z
  .object({
    rule: nonEmpty,
    title: nonEmptyClipped(200),
    explanation: nonEmptyClipped(2000),
    mechanical: z.boolean().optional(),
    location: LocationSchema.optional(),
    anchor: nonEmptyClipped(PATH_MAX).optional(),
    split: SplitSchema.optional(),
    testData: TestDataSchema.optional(),
  })
  .refine((f) => f.location !== undefined || f.anchor !== undefined, {
    message: 'location or anchor is required',
  })

const AgentOutputSchema = z.object({
  previous: z.array(PreviousVerdictSchema),
  findings: z.array(NewFindingSchema),
})

export interface PreviousVerdict {
  id: string
  status: 'open' | 'updated' | 'fixed' | 'reopened'
  note: string
  explanation?: string
  location?: Location
  anchor?: string
  testData?: string[]
}

export interface NewFinding {
  rule: string
  title: string
  explanation: string
  mechanical?: boolean
  location?: Location
  anchor?: string
  split?: { concern: string; files: string[] }[]
  testData?: string[]
}

export interface AgentOutput {
  previous: PreviousVerdict[]
  findings: NewFinding[]
}

function events(ndjson: string): { type?: unknown; part?: { text?: unknown }; error?: { type?: unknown; message?: unknown } }[] {
  const out = []
  for (const line of ndjson.split('\n')) {
    if (!line.trim()) continue
    try {
      const e: unknown = JSON.parse(line)
      if (e && typeof e === 'object') out.push(e)
    } catch {
      // not an event line
    }
  }
  return out
}

export function extractFinalText(ndjson: string): string {
  let text = ''
  for (const e of events(ndjson)) {
    if (e.type === 'text' && typeof e.part?.text === 'string') text = e.part.text
  }
  return text
}

export function extractRunError(ndjson: string): string | undefined {
  let result: string | undefined
  for (const e of events(ndjson)) {
    if (e.type !== 'error') continue
    const parts = [e.error?.type, e.error?.message].filter((p): p is string => typeof p === 'string' && p.length > 0)
    result = parts.join(': ')
  }
  return result
}

export function parseAgentOutput(text: string): AgentOutput {
  const blocks = [...text.matchAll(/```json[^\S\n]*\n([\s\S]*?)```/g)]
  const raw = blocks.length > 0 ? blocks[blocks.length - 1]![1]! : text.trim()
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch (e) {
    throw new AgentOutputError(`Agent output is not valid JSON: ${(e as Error).message}`)
  }
  const parsed = AgentOutputSchema.safeParse(json)
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ')
    const more = parsed.error.issues.length > 5 ? ` (+${parsed.error.issues.length - 5} more)` : ''
    throw new AgentOutputError(`Agent output does not match the findings schema: ${issues}${more}`)
  }
  return parsed.data
}
