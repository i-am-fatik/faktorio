import { expect, test } from 'vitest'
import { generateIsdocXml } from './generateIsdocXml'

test('escapes the dates of an invoice', () => {
  const xml = generateIsdocXml({
    id: 'a1',
    number: '2026-001',
    issued_on: '2026-02-10&',
    taxable_fulfillment_due: '2026-02-11<',
    due_on: '2026-02-24"',
    payment_method: 'bank',
    items: []
  } as unknown as Parameters<typeof generateIsdocXml>[0])

  expect(xml).toContain('<IssueDate>2026-02-10&amp;</IssueDate>')
  expect(xml).toContain('<TaxPointDate>2026-02-11&lt;</TaxPointDate>')
  expect(xml).toContain('<PaymentDueDate>2026-02-24&quot;</PaymentDueDate>')
})
