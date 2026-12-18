import { z } from 'zod/v4'

export const defaultInvoiceNumberFormat = '{YYYY}-{NNN}'

export const variableSymbolOf = (number: string) => number.replace(/\D/g, '')

export const invoiceNumberFormatSchema = z
  .string()
  .refine((format) => format.match(/\{N+\}/g)?.length === 1, {
    message: 'Formát musí mít právě jedno počítadlo, například {N} nebo {NNN}',
    abort: true
  })
  .refine(
    (format) =>
      variableSymbolOf(nextInvoiceNumber(format, '2000-01-01', [])).length <=
      10,
    'Variabilní symbol může mít nejvýš 10 číslic'
  )

export const nextInvoiceNumber = (
  format: string | null | undefined,
  supplyDate: string,
  usedNumbers: string[]
) => {
  const [before, counter, after] = (format ?? defaultInvoiceNumberFormat).split(
    /\{(N+)\}/
  )
  const prefix = fillDate(before, supplyDate)
  const suffix = fillDate(after, supplyDate)
  const usedCounters = usedNumbers
    .filter((used) => used.startsWith(prefix) && used.endsWith(suffix))
    .map((used) => used.slice(prefix.length, used.length - suffix.length))
    .filter((used) => /^\d+$/.test(used))
  const next = Math.max(0, ...usedCounters.map(Number)) + 1
  return prefix + String(next).padStart(counter.length, '0') + suffix
}

const fillDate = (text: string, supplyDate: string) =>
  text
    .replace(/\{YYYY\}/g, supplyDate.slice(0, 4))
    .replace(/\{YY\}/g, supplyDate.slice(2, 4))
    .replace(/\{MM\}/g, supplyDate.slice(5, 7))
    .replace(/\{DD\}/g, supplyDate.slice(8, 10))
