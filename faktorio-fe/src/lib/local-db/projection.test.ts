import { createIdFromString } from '@evolu/common'
import initSqlJs from 'sql.js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { evoluSchema } from './evoluSchema'
import { select } from './inMemoryDatabase'
import {
  createTestContact,
  fillInvoicingDetails,
  openTestDatabase,
  type TestDatabase,
  testInvoice
} from './openTestDatabase'
import { openTestEvolu } from './openTestEvolu'
import { findNewestWrite } from './storedChanges'

let evolu: Awaited<ReturnType<typeof openTestEvolu>>
beforeEach(async () => {
  evolu = await openTestEvolu()
  return () => evolu[Symbol.asyncDispose]()
})
afterEach(() => {
  vi.useRealTimers()
})

const open = () => openTestDatabase(evolu)
const openWithContact = async () => {
  const opened = await open()
  await fillInvoicingDetails(opened)
  return { ...opened, alfa: await createTestContact(opened, 'Alfa', 'Brno') }
}
const count = ({ database }: TestDatabase, table: string) =>
  database.exec(`SELECT count(*) FROM ${table}`)[0].values[0][0]
const template = (due_in_days: number) => ({
  name: 'Měsíční',
  data: { invoice: { due_in_days }, items: [{ unit_price: 100 }] }
})

it('answers the same after it is opened again', async () => {
  const before = await openWithContact()
  const id = await before.caller.invoices.create(
    testInvoice(before.alfa, '2026-001')
  )
  await before.caller.invoices.saveTemplateFromInvoice(template(14))
  await before.caller.receivedInvoices.create({
    supplier_name: 'Dodavatel',
    invoice_number: 'D-1',
    issue_date: '2026-12-01',
    due_date: '2026-12-15',
    total_with_vat: 1210,
    tags: ['nájem']
  })
  await before.saveChanges()

  const answers = async ({ caller }: TestDatabase) => [
    await caller.invoices.getById({ id }),
    await caller.invoices.listTemplates(),
    await caller.receivedInvoices.list({}),
    await caller.contacts.all(),
    await caller.invoicingDetails()
  ]
  expect(await answers(await open())).toEqual(await answers(before))
})

it('stores every change of an invoice, also one that touches only its items', async () => {
  const first = await openWithContact()
  const id = await first.caller.invoices.create(
    testInvoice(first.alfa, '2026-001')
  )
  await first.saveChanges()
  const second = await open()
  await second.caller.invoices.update({
    id,
    ...testInvoice(first.alfa, '2026-001', 2000)
  })
  await second.saveChanges()
  second.database.run('UPDATE invoice_item SET unit = ?', ['den'])
  await second.saveChanges()

  const { caller } = await open()
  expect(await caller.invoices.getById({ id })).toMatchObject({
    total: 2 * 2000 * 1.21 + 300 * 1.12,
    items: [
      { unit_price: 2000, unit: 'den' },
      { unit_price: 300, unit: 'den' }
    ]
  })
})

it('keeps one template when its name is saved in two places, the later one', async () => {
  const [here, elsewhere] = [await open(), await open()]
  await here.caller.invoices.saveTemplateFromInvoice(template(14))
  await here.saveChanges()
  await elsewhere.caller.invoices.saveTemplateFromInvoice(template(30))
  await elsewhere.saveChanges()
  const opened = await open()
  expect(await opened.caller.invoices.listTemplates()).toMatchObject([
    { name: 'Měsíční', data: { invoice: { due_in_days: 30 } } }
  ])

  opened.database.run("UPDATE invoice_template SET name = 'Roční'")
  await opened.saveChanges()
  expect(await (await open()).caller.invoices.listTemplates()).toMatchObject([
    { name: 'Roční' }
  ])
})

const account = (id: string, iban: string) => ({ id, iban })
const saveDetails = async (
  opened: TestDatabase,
  details: Parameters<typeof fillInvoicingDetails>[1]
) => {
  await fillInvoicingDetails(opened, details)
  await opened.saveChanges()
}

it('keeps own details changed in two places', async () => {
  await saveDetails(await open(), {
    bank_accounts: [account('a', 'CZ01'), account('b', 'CZ02')]
  })
  const [here, elsewhere] = [await open(), await open()]
  await saveDetails(here, {
    logo_url: 'data:image/png;base64,AAAA',
    bank_accounts: [account('a', 'CZ01'), account('b', 'CZ99')]
  })
  await saveDetails(elsewhere, {
    city: 'Kladno',
    bank_accounts: [account('b', 'CZ02')]
  })

  expect(await (await open()).caller.invoicingDetails()).toMatchObject({
    logo_url: 'data:image/png;base64,AAAA',
    city: 'Kladno',
    bankAccounts: [{ id: 'b', iban: 'CZ99', order: 0 }]
  })
})

const accounts = (ids: string, defaultId = ids[0]) =>
  [...ids].map((id) => ({
    ...account(id, `CZ-${id}`),
    swift_bic: `BIC-${id}`,
    is_default: id === defaultId
  }))
const storedAccounts = async () =>
  (await (await open()).caller.invoicingDetails())!.bankAccounts
    .map(({ id }) => id)
    .join('')

it('does not bring back an account removed elsewhere that did not change here', async () => {
  await saveDetails(await open(), { bank_accounts: accounts('abc') })
  const [here, elsewhere] = [await open(), await open()]
  await saveDetails(elsewhere, { bank_accounts: accounts('c') })
  await fillInvoicingDetails(here, {
    city: 'Kladno',
    bank_accounts: accounts('bc')
  })
  here.database.run("UPDATE user_bank_account SET updated_at = '2030-01-01'")
  await here.saveChanges()
  expect(await storedAccounts()).toBe('c')
})

it('stores a value changed and changed back', async () => {
  await saveDetails(await open(), { city: 'Praha' })
  const opened = await open()
  for (const city of ['Kladno', 'Praha']) {
    await saveDetails(opened, { city })
  }
  expect(await (await open()).caller.invoicingDetails()).toMatchObject({
    city: 'Praha'
  })
})

it('keeps the details of the first device when a new one fills in its own', async () => {
  const [first, added] = [await open(), await open()]
  await saveDetails(first, {
    vat_no: 'CZ12345678',
    vat_payer: false,
    logo_url: 'data:image/png;base64,AAAA'
  })
  await saveDetails(added, { city: 'Kladno', vat_no: '', logo_url: '' })
  expect(await (await open()).caller.invoicingDetails()).toMatchObject({
    city: 'Kladno',
    vat_no: 'CZ12345678',
    vat_payer: false,
    logo_url: 'data:image/png;base64,AAAA'
  })
})

it('answers that own details were never filled in', async () => {
  expect(await (await open()).caller.invoicingDetails()).toBeNull()
})

it('keeps the IBAN of the default account when another one is corrected', async () => {
  await saveDetails(await open(), { bank_accounts: accounts('ab') })
  const [here, elsewhere] = [await open(), await open()]
  await saveDetails(elsewhere, { bank_accounts: accounts('ab', 'b') })
  await saveDetails(here, {
    bank_accounts: [account('a', 'CZ99'), account('b', 'CZ-b')]
  })
  expect(await (await open()).caller.invoicingDetails()).toMatchObject({
    default_bank_account_id: 'b',
    iban: 'CZ-b'
  })
})

it('falls back to the first account when the default one was removed elsewhere', async () => {
  await saveDetails(await open(), { bank_accounts: accounts('abcd', 'c') })
  const [here, elsewhere] = [await open(), await open()]
  await saveDetails(elsewhere, { bank_accounts: accounts('abcd', 'd') })
  await saveDetails(here, { bank_accounts: accounts('cab') })
  expect(await (await open()).caller.invoicingDetails()).toMatchObject({
    default_bank_account_id: 'c',
    iban: 'CZ-c',
    swift_bic: 'BIC-c'
  })
})

it('offers no IBAN when every account was removed elsewhere', async () => {
  await saveDetails(await open(), { bank_accounts: accounts('ab') })
  const [here, elsewhere] = [await open(), await open()]
  await saveDetails(elsewhere, { bank_accounts: [] })
  await saveDetails(here, { bank_accounts: accounts('ab', 'b') })
  expect(await (await open()).caller.invoicingDetails()).toMatchObject({
    default_bank_account_id: null,
    iban: null,
    swift_bic: null
  })
})

it('offers an account added elsewhere while the others were removed', async () => {
  await saveDetails(await open(), { bank_accounts: accounts('a') })
  const [here, elsewhere] = [await open(), await open()]
  await saveDetails(elsewhere, { bank_accounts: accounts('ab') })
  await saveDetails(here, { bank_accounts: [] })
  expect(await (await open()).caller.invoicingDetails()).toMatchObject({
    default_bank_account_id: 'b',
    iban: 'CZ-b',
    swift_bic: 'BIC-b'
  })
})

it('keeps an IBAN stored without a bank account', async () => {
  const opened = await open()
  await fillInvoicingDetails(opened, { bank_accounts: [] })
  opened.database.run("UPDATE user_invoicing_detail SET iban = 'CZ-own'")
  await opened.saveChanges()
  expect(await (await open()).caller.invoicingDetails()).toMatchObject({
    iban: 'CZ-own'
  })
})

it('keeps a contact from one of two edits, never a mix', async () => {
  await (await openWithContact()).saveChanges()
  const [here, elsewhere] = [await open(), await open()]
  here.database.run("UPDATE contact SET name = 'Beta', city = 'Praha'")
  await here.saveChanges()
  elsewhere.database.run("UPDATE contact SET name = 'Gama'")
  await elsewhere.saveChanges()
  expect(await (await open()).caller.contacts.all()).toMatchObject([
    { name: 'Gama', city: 'Brno' }
  ])
})

it('deletes an invoice with its items after it is opened again', async () => {
  const first = await openWithContact()
  const id = await first.caller.invoices.create(
    testInvoice(first.alfa, '2026-001')
  )
  await first.saveChanges()
  const second = await open()
  await second.caller.invoices.delete({ id })
  await second.saveChanges()

  for (const opened of [second, await open()]) {
    expect(count(opened, 'invoice')).toBe(0)
    expect(count(opened, 'invoice_item')).toBe(0)
  }
})

it('leaves out an incomplete row until the rest arrives and fills in defaults', async () => {
  const id = evoluSchema.contact.id.orThrow(createIdFromString('contact:c'))
  evolu.upsert('contact', { id, originalId: 'c', city: 'Brno' })
  expect(await (await open()).caller.contacts.all()).toEqual([])

  evolu.upsert('contact', { id, name: 'Alfa' })
  expect(await (await open()).caller.contacts.all()).toMatchObject([
    { id: 'c', name: 'Alfa', city: 'Brno', language: 'cs', currency: 'CZK' }
  ])
})

it('keeps a contact edited after it was deleted in another place', async () => {
  const first = await openWithContact()
  await first.saveChanges()
  const [here, elsewhere] = [await open(), await open()]
  await here.caller.contacts.delete(first.alfa)
  await here.saveChanges()
  await elsewhere.caller.contacts.update({
    id: first.alfa,
    name: 'Alfa',
    city: 'Praha'
  })
  await elsewhere.saveChanges()

  expect(await (await open()).caller.contacts.all()).toMatchObject([
    { id: first.alfa, city: 'Praha' }
  ])
})

it('keeps an invoice whose contact was deleted in another place', async () => {
  const first = await openWithContact()
  await first.saveChanges()
  const [here, elsewhere] = [await open(), await open()]
  await here.caller.invoices.create(testInvoice(first.alfa, '2026-001'))
  await elsewhere.caller.contacts.delete(first.alfa)
  await Promise.all([here.saveChanges(), elsewhere.saveChanges()])

  const opened = await open()
  expect(count(opened, 'contact')).toBe(0)
  expect(await opened.caller.invoices.listInvoices({})).toMatchObject([
    { number: '2026-001', client_name: 'Alfa' }
  ])
})

const refusal = (action: Promise<unknown>) =>
  action.then(
    () => 'accepted',
    ({ message, cause }) => `${message} ${cause?.cause?.message}`
  )

it('shows and stores only what was stored after a change is refused', async () => {
  const opened = await openWithContact()
  await opened.saveChanges()
  const id = await opened.change(() =>
    opened.caller.invoices.create(testInvoice(opened.alfa, '2026-001'))
  )
  const expectStored = async ({ caller, findConflicts }: TestDatabase) => {
    expect(findConflicts()).toEqual([])
    expect(await caller.invoices.getById({ id })).toMatchObject({
      items: [{ unit_price: 1000 }, { unit_price: 300 }]
    })
  }
  const invoice = testInvoice(opened.alfa, '2026-001', 2000)
  const tooLong = { ...invoice.items[0], description: 'č'.repeat(400_000) }
  for (const items of [[], [tooLong]]) {
    const update = opened.change(() =>
      opened.caller.invoices.update({ id, ...invoice, items })
    )
    expect(await refusal(update)).not.toBe('accepted')
    await expectStored(opened)
    await opened.change(() =>
      opened.caller.invoices.markAsPaid({ id, paidOn: '2026-12-10' })
    )
    await expectStored(await open())
  }
})

it('stores nothing of a refused change of several records', async () => {
  const opened = await openWithContact()
  await opened.saveChanges()
  const addBoth = opened.change(() =>
    opened.caller.contacts.upsertMany([
      { name: 'Beta' },
      { name: 'Gama', private_note: 'č'.repeat(400_000) }
    ])
  )
  await expect(addBoth).rejects.toThrow('příliš velký')
  expect(count(opened, 'contact')).toBe(1)
  expect(count(await open(), 'contact')).toBe(1)
})

it('fills the database again before the next change when that failed', async () => {
  const opened = await openWithContact()
  await opened.saveChanges()
  const loadQuery = vi.spyOn(evolu, 'loadQuery')
  const refused = opened.change(async () => {
    opened.database.run("UPDATE contact SET name = 'Gama'")
    loadQuery.mockRejectedValueOnce(new Error('unreadable'))
    throw new Error('refused')
  })
  await expect(refused).rejects.toThrow()
  await opened.change(() => opened.caller.contacts.create({ name: 'Beta' }))
  for (const { caller } of [opened, await open()]) {
    const names = (await caller.contacts.all()).map(({ name }) => name)
    expect(names.sort()).toEqual(['Alfa', 'Beta'])
  }
})

it('shows a change from elsewhere after the next change when a refresh failed', async () => {
  const opened = await openWithContact()
  await opened.saveChanges()
  const elsewhere = await open()
  await elsewhere.change(() =>
    elsewhere.caller.contacts.create({ name: 'Beta' })
  )
  vi.spyOn(evolu, 'loadQuery').mockRejectedValueOnce(new Error('unreadable'))
  await expect(opened.refresh()).rejects.toThrow('unreadable')
  await opened.change(() => opened.caller.contacts.create({ name: 'Gama' }))
  expect(count(opened, 'contact')).toBe(3)
})

it('is filled again when another place stores a change, until it unsubscribes', async () => {
  expect(await findNewestWrite(evolu)).toBeUndefined()
  const [here, elsewhere] = [await open(), await openWithContact()]
  const onRefreshed = vi.fn()
  const unsubscribe = here.subscribe(onRefreshed)
  await elsewhere.saveChanges()
  await vi.waitFor(async () =>
    expect(await here.caller.contacts.all()).toHaveLength(1)
  )
  await vi.waitFor(() => expect(onRefreshed).toHaveBeenCalled())
  expect(await findNewestWrite(evolu)).toBeDefined()

  unsubscribe()
  const refreshes = onRefreshed.mock.calls.length
  await elsewhere.change(() =>
    elsewhere.caller.contacts.create({ name: 'Beta', city: 'Praha' })
  )
  await here.refresh()
  expect(onRefreshed).toHaveBeenCalledTimes(refreshes)
})

it('tells the pages to read again after a refused change', async () => {
  const opened = await openWithContact()
  await opened.saveChanges()
  const readContacts = vi.fn(() => count(opened, 'contact'))
  opened.subscribe(readContacts)
  await vi.waitFor(() => expect(readContacts).toHaveBeenCalled())
  const refused = opened.change(async () => {
    await opened.caller.contacts.create({ name: 'Beta' })
    expect(readContacts()).toBe(2)
    throw new Error('refused')
  })
  await expect(refused).rejects.toThrow('refused')
  expect(readContacts).toHaveLastReturnedWith(1)
})

it.each([
  { numbers: ['2026-001', '2026-002'], indexes: 1 },
  { numbers: ['2026-001', '2026-001'], indexes: 0 }
])('exports $numbers with $indexes unique index', async (expected) => {
  const opened = await openWithContact()
  await opened.saveChanges()
  const places = [opened, await open()]
  for (const [index, number] of expected.numbers.entries()) {
    const { change, caller } = places[index]
    await change(() => caller.invoices.create(testInvoice(opened.alfa, number)))
  }
  await opened.refresh()
  const exported = new (await initSqlJs()).Database(opened.exportAndClose())
  const indexes = select(
    exported,
    "SELECT name FROM sqlite_master WHERE name = 'invoice_user_id_number_unique'"
  )
  expect(select(exported, 'SELECT id FROM invoice')).toHaveLength(2)
  expect(indexes).toHaveLength(expected.indexes)
})

it('runs changes one after another, each with what its user saw', async () => {
  const opened = await openWithContact()
  await opened.saveChanges()
  const { caller, change } = opened
  const id = await change(() =>
    caller.invoices.create(testInvoice(opened.alfa, '2026-001'))
  )
  const seen = opened.findInvoice(id)!
  const elsewhere = await open()
  await elsewhere.change(() =>
    elsewhere.caller.invoices.update({
      id,
      ...testInvoice(opened.alfa, '2026-001', 3000)
    })
  )
  await opened.refresh()
  await Promise.all([
    change(async () => {
      await caller.invoices.update({
        id,
        ...testInvoice(opened.alfa, '2026-001', 2000)
      })
      await new Promise((resolve) => setTimeout(resolve, 50))
    }, [seen]),
    change(() => caller.contacts.create({ name: 'Beta' }))
  ])
  expect((await open()).findConflicts()).toHaveLength(1)
})

it('saves a form opened before the database was filled again', async () => {
  const opened = await openWithContact()
  await opened.saveChanges()
  const { caller, change } = opened
  const create = (number: string) =>
    change(() => caller.invoices.create(testInvoice(opened.alfa, number)))
  const [earlier, later] = [await create('2026-001'), await create('2026-002')]
  const form = await caller.invoices.getById({ id: later })

  const elsewhere = await open()
  const { invoice, items } = testInvoice(opened.alfa, '2026-001')
  await elsewhere.change(() =>
    elsewhere.caller.invoices.update({
      id: earlier,
      invoice,
      items: [...items, ...items]
    })
  )
  await opened.refresh()
  await change(() =>
    caller.invoices.update({
      id: later,
      ...testInvoice(opened.alfa, '2026-002'),
      items: form.items.map((item) => ({ ...item, unit_price: 7000 }))
    })
  )
  expect(await (await open()).caller.invoices.getById({ id: later })).toEqual(
    expect.objectContaining({
      items: [
        expect.objectContaining({ unit_price: 7000 }),
        expect.objectContaining({ unit_price: 7000 })
      ]
    })
  )
})

it('saves a form again after saving it without items was refused', async () => {
  const opened = await openWithContact()
  await opened.saveChanges()
  const { caller, change } = opened
  const { invoice, items } = testInvoice(opened.alfa, '2026-002')
  await change(() =>
    caller.invoices.create(testInvoice(opened.alfa, '2026-001'))
  )
  await opened.refresh()
  const id = await change(() => caller.invoices.create({ invoice, items }))
  const form = await caller.invoices.getById({ id })
  const save = (formItems: typeof items) =>
    change(() => caller.invoices.update({ id, invoice, items: formItems }))
  await expect(save([])).rejects.toThrow()
  await save(form.items as typeof items)
  expect(count(await open(), 'invoice_item')).toBe(4)
})

it('replaces the default bank account', async () => {
  const opened = await openWithContact()
  await opened.saveChanges()
  const { name, street, city, zip, country } =
    (await opened.caller.invoicingDetails())!
  await opened.change(() =>
    opened.caller.upsertInvoicingDetails({
      name,
      street,
      city,
      zip,
      country,
      bank_accounts: [{ label: 'Nový', bank_account: '19-223457/0100' }]
    })
  )
  expect(await (await open()).caller.invoicingDetails()).toMatchObject({
    bankAccounts: [{ label: 'Nový', is_default: true }]
  })
})

it('refuses a change while the clock is behind the stored ones', async () => {
  const now = Date.now()
  vi.useFakeTimers({ toFake: ['Date'], now: now + 24 * 3600_000 })
  const opened = await openWithContact()
  await opened.saveChanges()
  const addBeta = () =>
    opened.change(() => opened.caller.contacts.create({ name: 'Beta' }))
  vi.setSystemTime(now)
  expect(await refusal(addBeta())).toContain('hodiny')
  expect(count(opened, 'contact')).toBe(1)

  vi.setSystemTime(now + 24 * 3600_000)
  await addBeta()
  expect(count(await open(), 'contact')).toBe(2)
})

it('opens with a shared number, refuses a third one and lets one be renumbered', async () => {
  const first = await openWithContact()
  await first.saveChanges()
  const [here, elsewhere] = [await open(), await open()]
  const ids = [
    await here.caller.invoices.create(testInvoice(first.alfa, '2026-002')),
    await elsewhere.caller.invoices.create(testInvoice(first.alfa, '2026-002'))
  ]
  await Promise.all([here.saveChanges(), elsewhere.saveChanges()])

  const opened = await open()
  const { caller } = opened
  expect(
    opened
      .findSharedNumbers()
      .map(({ id }) => id)
      .sort()
  ).toEqual(ids.sort())
  expect(
    await refusal(caller.invoices.create(testInvoice(first.alfa, '2026-002')))
  ).toContain('UNIQUE constraint failed: invoice.user_id, invoice.number')

  await caller.invoices.markAsPaid({ id: ids[0], paidOn: '2026-12-10' })
  await caller.invoices.update({
    id: ids[0],
    ...testInvoice(first.alfa, '2026-003')
  })
  expect(
    await refusal(
      caller.invoices.update({
        id: ids[0],
        ...testInvoice(first.alfa, '2026-002')
      })
    )
  ).toContain('UNIQUE constraint failed')
  await opened.saveChanges()
  expect((await open()).findSharedNumbers()).toEqual([])
})
