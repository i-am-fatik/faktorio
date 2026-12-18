import { expect, it } from 'vitest'
import {
  invoiceNumberFormatSchema,
  nextInvoiceNumber,
  variableSymbolOf
} from './invoiceNumber'

it.each([
  ['{YYYY}-{MM}-{DD}-{N}', [], '2026-01-31-1'],
  [
    '{YYYY}-{MM}-{DD}-{N}',
    ['2026-01-31-1', '2026-01-31-2', '2026-01-30-5'],
    '2026-01-31-3'
  ],
  [null, ['2026-001', '2026-002'], '2026-003'],
  [null, ['2025-001', '2025-002'], '2026-001'],
  [null, ['2026-001', '2026-003'], '2026-004'],
  [null, ['FV1', '001/2026', '2026-01-31-7'], '2026-001'],
  [null, ['2026-999'], '2026-1000'],
  ['{NNN}/{YYYY}', ['001/2026', '002/2025'], '002/2026'],
  ['FV{YY}{MM}{NN}', ['FV260101'], 'FV260102']
])(
  'offers an invoice supplied on 31 January 2026 in %s after %j the number %s',
  (format, usedNumbers, next) => {
    expect(nextInvoiceNumber(format, '2026-01-31', usedNumbers)).toBe(next)
  }
)

it.each([
  ['{YYYY}-{MM}', 'právě jedno počítadlo'],
  ['{N}-{YYYY}-{N}', 'právě jedno počítadlo'],
  ['{YYYY}{MM}{DD}{NNN}', 'nejvýš 10 číslic']
])('refuses the format %s', (format, message) => {
  expect(
    invoiceNumberFormatSchema.safeParse(format).error?.issues[0].message
  ).toContain(message)
})

it.each(['{YYYY}-{NNN}', '{YYYY}{MM}{DD}{NN}', 'FV{YY}-{N}'])(
  'accepts the format %s',
  (format) => {
    expect(invoiceNumberFormatSchema.safeParse(format).success).toBe(true)
  }
)

it.each([
  ['2026-01-31-1', '202601311'],
  ['2026-001', '2026001']
])('makes the variable symbol of %s %s', (number, variableSymbol) => {
  expect(variableSymbolOf(number)).toBe(variableSymbol)
})
