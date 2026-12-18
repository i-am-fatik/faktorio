import { omit } from 'lodash-es'
import { beforeEach, expect, it } from 'vitest'
import { carryOver } from './carryOver'
import {
  createOldTestDatabase,
  createTestContact,
  fillInvoicingDetails,
  openTestDatabase,
  type TestDatabase,
  testInvoice
} from './openTestDatabase'
import { openTestEvolu } from './openTestEvolu'

let evolu: Awaited<ReturnType<typeof openTestEvolu>>
beforeEach(async () => {
  evolu = await openTestEvolu()
  return () => evolu[Symbol.asyncDispose]()
})

const createRecords = async (
  caller: TestDatabase['caller'],
  contactName: string
) => {
  await fillInvoicingDetails({ caller })
  const contact = await createTestContact({ caller }, contactName, 'Brno')
  const id = await caller.invoices.create(testInvoice(contact, '2026-001'))
  await caller.invoices.markAsPaid({ id, paidOn: '2026-12-10' })
  await caller.invoices.saveTemplateFromInvoice({
    name: 'Měsíční',
    data: { invoice: { due_in_days: 14 }, items: [{ unit_price: 100 }] }
  })
  await caller.receivedInvoices.create({
    supplier_name: 'Dodavatel',
    invoice_number: 'D-1',
    issue_date: '2026-12-01',
    due_date: '2026-12-15',
    total_with_vat: 1210,
    tags: ['nájem']
  })
  return id
}

it('carries every record over, also when it runs twice', async () => {
  const { database, callerOf } = createOldTestDatabase()
  const old = callerOf('old-user')
  const id = await createRecords(old, 'Alfa')
  const original = database.export()
  await carryOver(database, evolu)
  await carryOver(database, evolu)

  const opened = await openTestDatabase(evolu)
  const answers = async (caller: TestDatabase['caller']) => {
    const { items, ...invoice } = await caller.invoices.getById({ id })
    return [
      invoice,
      items.map((item) => omit(item, 'id')),
      await caller.invoices.listInvoices({}),
      await caller.invoices.listTemplates(),
      await caller.receivedInvoices.list({}),
      await caller.contacts.all(),
      await caller.invoicingDetails()
    ].map((answer) =>
      JSON.parse(JSON.stringify(answer).replace(/old-user/g, evolu.appOwner.id))
    )
  }
  expect(await answers(opened.caller)).toEqual(await answers(old))
  expect(opened.findConflicts()).toEqual([])
  expect(database.export()).toEqual(original)
})

it('carries over the records of every user and the details of the last one', async () => {
  const { database, callerOf } = createOldTestDatabase()
  await createRecords(callerOf('renamed-user'), 'Alfa')
  await createRecords(callerOf('last-user'), 'Beta')
  await callerOf('renamed-user').upsertInvoicingDetails({
    name: 'Původní jméno',
    street: 'Krátká 2',
    city: 'Brno',
    zip: '60200',
    country: 'CZ',
    bank_accounts: []
  })
  await carryOver(database, evolu, 'last-user')

  const opened = await openTestDatabase(evolu)
  expect(await opened.caller.contacts.all()).toHaveLength(2)
  expect(opened.findSharedNumbers()).toHaveLength(2)
  expect(await opened.caller.invoicingDetails()).toMatchObject({
    name: 'Jan Novák'
  })

  await opened.change(() => fillInvoicingDetails(opened))
  const reopened = await openTestDatabase(evolu)
  expect(
    reopened.database.exec('SELECT user_id FROM user_invoicing_detail')[0]
      .values
  ).toEqual([[evolu.appOwner.id]])
})

it('carries over the details created last when the user is not known', async () => {
  const { database, callerOf } = createOldTestDatabase()
  for (const name of ['Zelená', 'Modrá', 'Alfa']) {
    await fillInvoicingDetails({ caller: callerOf(name) }, { name })
  }
  await carryOver(database, evolu, 'unknown-user')
  const opened = await openTestDatabase(evolu)
  expect(await opened.caller.invoicingDetails()).toMatchObject({ name: 'Alfa' })
})
