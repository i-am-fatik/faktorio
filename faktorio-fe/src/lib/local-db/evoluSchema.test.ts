import { createQueryBuilder } from '@evolu/common'
import { expect, it } from 'vitest'
import { getTableColumns, getTableName, is } from 'drizzle-orm'
import { SQLiteTable } from 'drizzle-orm/sqlite-core'
import * as drizzleSchema from 'faktorio-db/schema'
import { mapValues, omit } from 'lodash-es'
import { evoluSchema, invoicingTables } from './evoluSchema'
import { openTestEvolu } from './openTestEvolu'

const cloudOnlyTables = [
  'users',
  'password_reset_tokens',
  'user_api_tokens',
  'push_subscription',
  'system_stats',
  'invoice_share',
  'invoice_share_event'
]

const releasedColumns = {
  contact: {
    originalId: 'text',
    name: 'text',
    full_name: 'text',
    street: 'text',
    street2: 'text',
    city: 'text',
    zip: 'text',
    country: 'text',
    registration_no: 'text',
    vat_no: 'text',
    bank_account: 'text',
    iban: 'text',
    web: 'text',
    variable_symbol: 'text',
    phone_number: 'text',
    phone: 'text',
    main_email: 'text',
    email: 'text',
    email_copy: 'text',
    private_note: 'text',
    type: 'text',
    default_invoice_due_in_days: 'number',
    default_invoice_item_unit: 'text',
    currency: 'text',
    language: 'text',
    created_at: 'text',
    updated_at: 'text'
  },
  user_bank_account: {
    originalId: 'text',
    label: 'text',
    bank_account: 'text',
    iban: 'text',
    swift_bic: 'text',
    qrcode_decoded: 'text',
    order: 'number',
    created_at: 'text',
    updated_at: 'text'
  },
  user_invoicing_detail: {
    originalId: 'text',
    name: 'text',
    street: 'text',
    street2: 'text',
    city: 'text',
    zip: 'text',
    country: 'text',
    main_email: 'text',
    iban: 'text',
    swift_bic: 'text',
    vat_no: 'text',
    registration_no: 'text',
    created_at: 'text',
    updated_at: 'text',
    phone_number: 'text',
    web_url: 'text',
    default_bank_account_id: 'text',
    vat_payer: 'number',
    logo_url: 'text',
    invoice_number_format: 'text'
  },
  invoice: {
    originalId: 'text',
    proforma: 'number',
    partial_proforma: 'number',
    number: 'text',
    variable_symbol: 'text',
    your_name: 'text',
    your_street: 'text',
    your_street2: 'text',
    your_city: 'text',
    your_zip: 'text',
    your_country: 'text',
    your_registration_no: 'text',
    your_vat_no: 'text',
    client_name: 'text',
    client_street: 'text',
    client_street2: 'text',
    client_city: 'text',
    client_zip: 'text',
    client_country: 'text',
    client_registration_no: 'text',
    client_vat_no: 'text',
    subject_id: 'number',
    generator_id: 'number',
    related_id: 'number',
    token: 'text',
    status: 'text',
    order_number: 'text',
    issued_on: 'text',
    taxable_fulfillment_due: 'text',
    due_in_days: 'number',
    due_on: 'text',
    sent_at: 'text',
    paid_on: 'text',
    reminder_sent_at: 'text',
    cancelled_at: 'text',
    bank_account: 'text',
    iban: 'text',
    swift_bic: 'text',
    payment_method: 'text',
    currency: 'text',
    exchange_rate: 'number',
    language: 'text',
    transferred_tax_liability: 'number',
    supply_code: 'text',
    subtotal: 'number',
    total: 'number',
    native_subtotal: 'number',
    native_total: 'number',
    remaining_amount: 'number',
    remaining_native_amount: 'number',
    paid_amount: 'number',
    note: 'text',
    footer_note: 'text',
    tags: 'text',
    vat_base_21: 'number',
    vat_21: 'number',
    vat_base_15: 'number',
    vat_15: 'number',
    vat_base_12: 'number',
    vat_12: 'number',
    vat_base_10: 'number',
    vat_10: 'number',
    vat_base_0: 'number',
    private_note: 'text',
    correction: 'number',
    correction_id: 'number',
    client_email: 'text',
    client_phone: 'text',
    custom_id: 'text',
    oss: 'number',
    tax_document: 'number',
    payment_method_human: 'text',
    created_at: 'text',
    updated_at: 'text',
    published_at: 'text',
    client_contact_id: 'text',
    items: 'text',
    revision: 'text',
    basedOn: 'text',
    deletedState: 'text'
  },
  received_invoice: {
    originalId: 'text',
    supplier_contact_id: 'text',
    supplier_name: 'text',
    supplier_street: 'text',
    supplier_street2: 'text',
    supplier_city: 'text',
    supplier_zip: 'text',
    supplier_country: 'text',
    supplier_registration_no: 'text',
    supplier_vat_no: 'text',
    supplier_email: 'text',
    supplier_phone: 'text',
    invoice_number: 'text',
    internal_number: 'text',
    variable_symbol: 'text',
    expense_category: 'text',
    issue_date: 'text',
    taxable_supply_date: 'text',
    due_date: 'text',
    receipt_date: 'text',
    payment_date: 'text',
    total_without_vat: 'number',
    total_with_vat: 'number',
    currency: 'text',
    exchange_rate: 'number',
    vat_base_21: 'number',
    vat_21: 'number',
    vat_base_12: 'number',
    vat_12: 'number',
    vat_base_0: 'number',
    reverse_charge: 'number',
    vat_regime: 'text',
    payment_method: 'text',
    bank_account: 'text',
    iban: 'text',
    swift_bic: 'text',
    items: 'text',
    line_items_summary: 'text',
    status: 'text',
    attachment_path: 'text',
    notes: 'text',
    tags: 'text',
    created_at: 'text',
    updated_at: 'text',
    accounting_period: 'text'
  },
  invoice_template: {
    originalId: 'text',
    name: 'text',
    data: 'text',
    created_at: 'text',
    updated_at: 'text'
  },
  sync_server: { address: 'text' },
  main_sync_server: { address: 'text' },
  shared_settings_use: {
    state: 'text',
    servers: 'text',
    leaving: 'text'
  },
  _recovery_phrase: { words: 'text' }
}

const releasedItemColumns = {
  order: 'number',
  description: 'text',
  quantity: 'number',
  unit_price: 'number',
  unit: 'text',
  vat_rate: 'number',
  created_at: 'text',
  updated_at: 'text'
}

const typesOf = (table: SQLiteTable) =>
  Object.fromEntries(
    Object.values(getTableColumns(table)).map((column) => [
      column.name,
      column.getSQLType().startsWith('text') ? 'text' : 'number'
    ])
  )

const textType = invoicingTables.contact.name
const storedColumns = mapValues(evoluSchema, (table) =>
  mapValues(omit(table, 'id'), (type) =>
    type === textType ? 'text' : 'number'
  )
)

it('keeps every released column with its type', () => {
  expect(storedColumns).toMatchObject(releasedColumns)
})

it('lists every stored column as released', () => {
  expect(releasedColumns).toMatchObject(storedColumns)
})

it('keeps the released columns of invoice items, stored as JSON in invoice.items', () => {
  expect(
    omit(typesOf(drizzleSchema.invoiceItemsTb), 'id', 'invoice_id')
  ).toEqual(releasedItemColumns)
})

it('adds no column that the invoice table already has', () => {
  const invoiceColumns = Object.keys(typesOf(drizzleSchema.invoicesTb))
  expect(invoiceColumns).not.toContain('originalId')
  expect(invoiceColumns).not.toContain('items')
  expect(invoiceColumns).not.toContain('revision')
  expect(invoiceColumns).not.toContain('basedOn')
  expect(invoiceColumns).not.toContain('deletedState')
})

it('stores every table that is not cloud-only', () => {
  const tables = Object.values(drizzleSchema)
    .filter((value) => is(value, SQLiteTable))
    .map((table) => getTableName(table))
  expect(tables.sort()).toEqual(
    [...Object.keys(invoicingTables), 'invoice_item', ...cloudOnlyTables].sort()
  )
})

it('is a schema that Evolu stores rows in', async () => {
  await using evolu = await openTestEvolu()
  evolu.insert('contact', { originalId: 'alfa', name: 'Alfa' })
  const contacts = createQueryBuilder(evoluSchema)((db) =>
    db.selectFrom('contact').select(['originalId', 'name'])
  )
  expect(await evolu.loadQuery(contacts)).toEqual([
    { originalId: 'alfa', name: 'Alfa' }
  ])
})
