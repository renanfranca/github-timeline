import { Temporal } from '@js-temporal/polyfill'

export const timeZone = 'America/Sao_Paulo'

export function localDate(instant: string): string {
  return Temporal.Instant.from(instant)
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .toString()
}

export function localTime(instant: string): string {
  return Temporal.Instant.from(instant)
    .toZonedDateTimeISO(timeZone)
    .toPlainTime()
    .toString({ smallestUnit: 'second' })
}

export type Period = {
  kind: 'date' | 'month' | 'year' | 'interval'
  from: string
  to: string
}

export function civilDate(value: string): Temporal.PlainDate {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Invalid calendar date')
  return Temporal.PlainDate.from(value)
}

function parseInterval(params: URLSearchParams): Period {
  const rawFrom = params.get('from')
  const rawTo = params.get('to')
  if (rawFrom === null || rawTo === null) throw new Error('Incomplete interval')
  const from = civilDate(rawFrom)
  const to = civilDate(rawTo)
  if (Temporal.PlainDate.compare(from, to) > 0) throw new Error('Reversed interval')
  return { kind: 'interval', from: from.toString(), to: to.toString() }
}

function parseMonth(value: string): Period {
  if (!/^\d{4}-\d{2}$/.test(value)) throw new Error('Invalid calendar month')
  const month = civilDate(value + '-01')
  return {
    kind: 'month',
    from: month.toString(),
    to: month.add({ months: 1 }).subtract({ days: 1 }).toString(),
  }
}

function parseSinglePeriod(mode: string, value: string): Period {
  if (mode === 'date') {
    const date = civilDate(value).toString()
    return { kind: 'date', from: date, to: date }
  }
  if (mode === 'year') {
    if (!/^\d{4}$/.test(value)) throw new Error('Invalid calendar year')
    return {
      kind: 'year',
      from: civilDate(value + '-01-01').toString(),
      to: civilDate(value + '-12-31').toString(),
    }
  }
  return parseMonth(value)
}

export function parsePeriod(params: URLSearchParams, defaultMonth?: string): Period {
  const keys = ['date', 'month', 'year', 'from', 'to']
  if (keys.some((key) => params.getAll(key).length > 1)) {
    throw new Error('Repeated period parameter')
  }
  const modes = ['date', 'month', 'year'].filter((key) => params.has(key))
  const interval = params.has('from') || params.has('to')
  if (modes.length + Number(interval) > 1) throw new Error('Conflicting periods')
  if (interval) return parseInterval(params)
  const mode = modes[0]
  if (mode === undefined) {
    if (defaultMonth === undefined) throw new Error('Missing calendar period')
    return parseMonth(defaultMonth)
  }
  return parseSinglePeriod(mode, params.get(mode)!)
}

export function utcBounds(period: Pick<Period, 'from' | 'to'>): {
  start: string
  end: string
} {
  return {
    start: civilDate(period.from).toZonedDateTime(timeZone).toInstant().toString(),
    end: civilDate(period.to)
      .add({ days: 1 })
      .toZonedDateTime(timeZone)
      .toInstant()
      .toString(),
  }
}

export function periodMonths(period: Period): string[] {
  const months: string[] = []
  let cursor = civilDate(period.to).with({ day: 1 })
  const start = civilDate(period.from).with({ day: 1 })
  while (Temporal.PlainDate.compare(cursor, start) >= 0) {
    months.push(cursor.toString().slice(0, 7))
    cursor = cursor.subtract({ months: 1 })
  }
  return months
}

export function movePeriod(period: Period, direction: -1 | 1): Period {
  const from = civilDate(period.from)
  const to = civilDate(period.to)
  if (period.kind === 'year' || period.kind === 'month') {
    const next = from.add(
      period.kind === 'year' ? { years: direction } : { months: direction },
    )
    const slice = period.kind === 'year' ? 4 : 7
    return parsePeriod(
      new URLSearchParams([[period.kind, next.toString().slice(0, slice)]]),
    )
  }
  const span = from.until(to).days + 1
  const days = direction === 1 ? span : -span
  return {
    kind: period.kind,
    from: from.add({ days }).toString(),
    to: to.add({ days }).toString(),
  }
}

export function periodParams(period: Period): URLSearchParams {
  if (period.kind === 'interval') {
    return new URLSearchParams({ from: period.from, to: period.to })
  }
  const length = period.kind === 'year' ? 4 : period.kind === 'month' ? 7 : 10
  return new URLSearchParams({ [period.kind]: period.from.slice(0, length) })
}

export function eligibleDay(instant: string): string {
  const local = Temporal.Instant.from(instant).toZonedDateTimeISO(timeZone)
  return local
    .toPlainDate()
    .subtract({ days: local.hour >= 8 ? 1 : 2 })
    .toString()
}

export function shiftDay(day: string, days: number): string {
  return civilDate(day).add({ days }).toString()
}
