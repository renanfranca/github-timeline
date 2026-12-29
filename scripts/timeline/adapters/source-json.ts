import { compareText } from '../../../src/timeline/events'

// The source text of each value and raw numbers are not in the TypeScript library yet.
type LosslessJson = {
  parse(
    text: string,
    reviver: (key: string, value: unknown, context: { source: string }) => unknown,
  ): unknown
  rawJSON(value: string): object
  isRawJSON(value: unknown): boolean
}
const losslessJson = JSON as unknown as LosslessJson

function hasExactForm(value: number): boolean {
  return Number.isInteger(value) ? Number.isSafeInteger(value) : Number.isFinite(value)
}

// Two tokens of the same decimal number share one normal form; zero has none.
function decimal(token: string): string | undefined {
  const [coefficient, exponent = 0] = token.split(/e/i)
  const [whole, fraction = ''] = coefficient.split('.')
  const digits = BigInt(whole + fraction).toString()
  const [significant, zeros = ''] = digits.split(/(0+)$/)
  if (!significant) return undefined
  const shift = BigInt(zeros.length - fraction.length)
  return `${significant}e${BigInt(exponent) + shift}`
}

// Preserve decimal tokens that cannot round-trip through a JS number.
export function parseSourceJson(text: string): unknown {
  return losslessJson.parse(text, (_key, value, { source }) => {
    if (typeof value !== 'number') return value
    const exact = hasExactForm(value) && decimal(source) === decimal(String(value))
    return exact ? value : losslessJson.rawJSON(source)
  })
}

// Gives nothing for text that is not JSON.
export function parsedSourceJson(text: string): unknown {
  let value: unknown
  try {
    value = parseSourceJson(text)
  } catch {
    // A broken payload holds no record.
  }
  return value
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (isSourceObject(value)) {
    const ordered = Object.entries(value).sort(([a], [b]) => compareText(a, b))
    return Object.fromEntries(ordered.map(([key, item]) => [key, canonical(item)]))
  }
  if (typeof value === 'number' && !hasExactForm(value)) {
    throw new Error('Invalid source JSON number')
  }
  return value
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonical(value)) + '\n'
}

export function isSourceObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !losslessJson.isRawJSON(value)
  )
}
