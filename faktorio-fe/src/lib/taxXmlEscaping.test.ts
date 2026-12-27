import { expect, test } from 'vitest'
import type { Invoice } from '@/components/IssuedInvoiceTable'
import type { ReceivedInvoice } from '@/components/ReceivedInvoiceTable'
import { generateDanovePriznaniXML } from './generateDanovePriznaniXML'
import { generateKontrolniHlaseniXML } from './generateKontrolniHlaseniXML'
import { generateSouhrnneHlaseniXML } from './generateSouhrnneHlaseniXML'

const submitterData = {
  dic: 'CZ12345678',
  typ_ds: 'F',
  jmeno: 'Jan',
  prijmeni: 'Novák & syn',
  naz_obce: 'Praha',
  ulice: 'U "Věže" <1>',
  psc: '11000',
  stat: 'ČESKÁ REPUBLIKA',
  email: 'jan@example.com'
}
const period = { submitterData, year: 2026, quarter: 1 }

const issuedInvoice = {
  number: 'A&1',
  client_vat_no: 'CZ11111111',
  taxable_fulfillment_due: '2026-02-10',
  native_subtotal: 20000,
  native_total: 24200,
  vat_base_21: 20000,
  vat_21: 4200,
  currency: 'CZK',
  exchange_rate: 1
} as Invoice
const reverseChargeInvoice = {
  ...issuedInvoice,
  number: 'A&2',
  native_total: 20000,
  vat_base_21: 0,
  vat_21: 0
}
const receivedInvoice = {
  supplier_vat_no: 'CZ2222"2222',
  invoice_number: 'B&1',
  taxable_supply_date: '2026-02-10',
  total_without_vat: 20000,
  total_with_vat: 24200,
  vat_base_21: 20000,
  vat_21: 4200,
  currency: 'CZK',
  exchange_rate: 1
} as ReceivedInvoice

const exports = {
  'přiznání k DPH': generateDanovePriznaniXML({
    ...period,
    issuedInvoices: [issuedInvoice],
    receivedInvoices: [receivedInvoice],
    czkSumEurServices: 0
  }),
  'kontrolní hlášení': generateKontrolniHlaseniXML({
    ...period,
    issuedInvoices: [issuedInvoice, reverseChargeInvoice],
    receivedInvoices: [receivedInvoice]
  }),
  'souhrnné hlášení': generateSouhrnneHlaseniXML({
    ...period,
    issuedInvoices: [
      { currency: 'EUR', client_vat_no: 'DE1&2', native_total: 1000 }
    ]
  })
}

test.each(Object.entries(exports))('%s escapes the submitter', (_, xml) => {
  expect(xml).toContain('prijmeni="Novák &amp; syn"')
  expect(xml).toContain('ulice="U &quot;Věže&quot; &lt;1&gt;"')
})

test('kontrolní hlášení escapes what the invoices carry', () => {
  const xml = exports['kontrolní hlášení']
  expect(xml).toContain('c_evid_dd="A&amp;1"')
  expect(xml).toContain('c_evid_dd="A&amp;2"')
  expect(xml).toContain('c_evid_dd="B&amp;1"')
  expect(xml).toContain('dic_dod="2222&quot;2222"')
})

test('souhrnné hlášení escapes the VAT number of a client', () => {
  expect(exports['souhrnné hlášení']).toContain('c_vat="1&amp;2"')
})
