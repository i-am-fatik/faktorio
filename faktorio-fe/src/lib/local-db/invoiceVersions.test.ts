import { createIdFromString } from '@evolu/common'
import { omit } from 'lodash-es'
import { beforeEach, expect, it, vi } from 'vitest'
import { evoluSchema } from './evoluSchema'
import type { InvoiceVersion, StoredInvoice } from './invoiceVersions'
import {
  createTestContact,
  fillInvoicingDetails,
  openTestDatabase,
  type TestDatabase,
  testInvoice
} from './openTestDatabase'
import { openTestEvolu, type TestEvolu } from './openTestEvolu'

let evolu: TestEvolu
beforeEach(async () => {
  evolu = await openTestEvolu()
  return () => evolu[Symbol.asyncDispose]()
})

const open = () => openTestDatabase(evolu)
const openInTwoPlaces = async () => {
  const first = await open()
  await fillInvoicingDetails(first)
  const alfa = await createTestContact(first, 'Alfa', 'Brno')
  const beta = await createTestContact(first, 'Beta', 'Praha')
  const gama = await createTestContact(first, 'Gama', 'Brno')
  const id = await first.caller.invoices.create(testInvoice(alfa, '2026-001'))
  await first.saveChanges()
  return { id, alfa, beta, gama, here: await open(), elsewhere: await open() }
}

const firstPrice = ({ document }: InvoiceVersion) =>
  JSON.parse(String(document.items ?? '[]'))[0]?.unit_price
const conflictingPrices = ({ findConflicts }: TestDatabase) =>
  findConflicts().map(({ currentVersions }) => currentVersions.map(firstPrice))
const versionWith = (invoice: StoredInvoice, price?: number) =>
  invoice.currentVersions.find((version) => firstPrice(version) === price)!
const pick = (place: TestDatabase, price?: number) => {
  const [conflict] = place.findConflicts()
  return place.resolveConflict(conflict, versionWith(conflict, price))
}
const keepBoth = (place: TestDatabase, kept: number, separated: number) => {
  const [conflict] = place.findConflicts()
  return place.keepBothVersions(conflict, {
    kept: versionWith(conflict, kept),
    separated: versionWith(conflict, separated)
  })
}
const savePrice = async (
  place: TestDatabase,
  { id, alfa }: { id: string; alfa: string },
  price: number
) => {
  await place.caller.invoices.update({
    id,
    ...testInvoice(alfa, '2026-001', price)
  })
  await place.saveChanges()
}
const openWithVersions = async (...prices: number[]) => {
  const { id, alfa } = await openInTwoPlaces()
  const edit = (place: TestDatabase, price: number) =>
    savePrice(place, { id, alfa }, price)
  const places = await Promise.all(prices.map(open))
  for (const [index, place] of places.entries()) {
    await edit(place, prices[index])
  }
  return { id, alfa, edit, opened: await open() }
}
const numbersAndTotals = async ({ caller }: TestDatabase) =>
  Object.fromEntries(
    (await caller.invoices.listInvoices({})).map(({ number, total }) => [
      number,
      total
    ])
  )
const totalWith = (price: number) => 2 * price * 1.21 + 300 * 1.12

it('shows the later of two edits whole and lets the user pick the earlier one', async () => {
  const { id, beta, gama, here, elsewhere } = await openInTwoPlaces()
  await elsewhere.caller.invoices.update({
    id,
    ...testInvoice(gama, '2026-001', 3000)
  })
  await here.caller.invoices.update({
    id,
    ...testInvoice(beta, '2026-001', 2000)
  })
  await here.saveChanges()
  await elsewhere.saveChanges()

  const opened = await open()
  expect(await opened.caller.invoices.getById({ id })).toMatchObject({
    client_name: 'Gama',
    client_city: 'Brno',
    items: [{ unit_price: 3000 }, { unit_price: 300 }],
    total: totalWith(3000)
  })
  expect(conflictingPrices(opened)).toEqual([[2000, 3000]])

  await pick(opened, 2000)
  const resolved = await open()
  expect(resolved.findConflicts()).toEqual([])
  expect(await resolved.caller.invoices.getById({ id })).toMatchObject({
    client_name: 'Beta',
    client_city: 'Praha',
    items: [{ unit_price: 2000 }, { unit_price: 300 }]
  })
})

it('raises no conflict for an edit that has seen the other one', async () => {
  const { id, alfa, here } = await openInTwoPlaces()
  const edit = async (place: TestDatabase, price: number) => {
    await savePrice(place, { id, alfa }, price)
    expect(place.findConflicts()).toEqual([])
  }
  await edit(here, 2000)
  await edit(here, 2500)
  await edit(await open(), 3000)

  const opened = await open()
  expect(opened.findConflicts()).toEqual([])
  expect(await opened.caller.invoices.getById({ id })).toMatchObject({
    items: [{ unit_price: 3000 }, { unit_price: 300 }]
  })
})

it.each(['payment first', 'payment last'])(
  'joins a payment with an edit, %s',
  async (order) => {
    const { id, alfa, here, elsewhere } = await openInTwoPlaces()
    await here.caller.invoices.markAsPaid({ id, paidOn: '2026-12-10' })
    await elsewhere.caller.invoices.update({
      id,
      ...testInvoice(alfa, '2026-001', 3000)
    })
    const places = [here, elsewhere]
    for (const place of order === 'payment first' ? places : places.reverse()) {
      await place.saveChanges()
    }

    const opened = await open()
    expect(opened.findConflicts()).toEqual([])
    expect(await opened.caller.invoices.getById({ id })).toMatchObject({
      paid_on: '2026-12-10',
      items: [{ unit_price: 3000 }, { unit_price: 300 }]
    })
  }
)

it.each([
  ['edit last', 'kept'],
  ['edit last', 'deleted'],
  ['delete last', 'kept'],
  ['delete last', 'deleted']
])(
  'asks about an invoice deleted in one place and edited in another, %s, %s',
  async (order, choice) => {
    const { id, alfa, here, elsewhere } = await openInTwoPlaces()
    await here.caller.invoices.delete({ id })
    await elsewhere.caller.invoices.update({
      id,
      ...testInvoice(alfa, '2026-001', 3000)
    })
    const places = [here, elsewhere]
    for (const place of order === 'edit last' ? places : places.reverse()) {
      await place.saveChanges()
    }

    const opened = await open()
    expect(await opened.caller.invoices.listInvoices({})).toHaveLength(1)
    await pick(opened, choice === 'kept' ? 3000 : undefined)

    const resolved = await open()
    expect(resolved.findConflicts()).toEqual([])
    expect(await resolved.caller.invoices.listInvoices({})).toHaveLength(
      choice === 'kept' ? 1 : 0
    )
  }
)

it('asks again when a conflict is resolved differently, not when the choices agree', async () => {
  const { id, alfa } = await openWithVersions(2000, 3000)
  const apart = [await open(), await open()]
  await pick(apart[0], 3000)
  await pick(apart[1], 2000)
  const asked = [await open(), await open()]
  expect(conflictingPrices(asked[0])).toEqual([[3000, 2000]])

  for (const place of asked) {
    await pick(place, 3000)
  }
  const agreed = await open()
  expect(agreed.findConflicts()).toEqual([])
  await savePrice(agreed, { id, alfa }, 4000)
  expect((await open()).findConflicts()).toEqual([])
})

it('keeps both versions, the other one as a new invoice with the next free number', async () => {
  const { id, alfa, here, elsewhere } = await openInTwoPlaces()
  await here.caller.invoices.create(testInvoice(alfa, '2026-002', 500))
  await here.caller.invoices.update({
    id,
    ...testInvoice(alfa, '2026-001', 2000)
  })
  await here.caller.invoices.markAsPaid({ id, paidOn: '2026-12-10' })
  await here.saveChanges()
  await savePrice(elsewhere, { id, alfa }, 3000)

  const opened = await open()
  await keepBoth(opened, 2000, 3000)
  const { caller, findConflicts } = await open()
  expect(findConflicts()).toEqual([])
  const invoices = await caller.invoices.listInvoices({})
  expect(
    Object.fromEntries(
      invoices.map(({ number, total, paid_on }) => [number, [total, paid_on]])
    )
  ).toEqual({
    '2026-001': [totalWith(2000), '2026-12-10'],
    '2026-002': [totalWith(500), null],
    '2026-003': [totalWith(3000), null]
  })
})

it('keeps a change that arrived while the form was open', async () => {
  const { id, alfa, here, elsewhere } = await openInTwoPlaces()
  const seen = here.findInvoice(id)!
  await savePrice(elsewhere, { id, alfa }, 3000)
  await here.refresh()
  expect(await numbersAndTotals(here)).toEqual({ '2026-001': totalWith(3000) })

  await here.caller.invoices.update({ id, ...testInvoice(alfa, '2026-001') })
  await here.saveChanges(seen)
  expect(here.findConflicts()).toEqual([])
  expect(await numbersAndTotals(here)).toEqual({ '2026-001': totalWith(3000) })

  await here.caller.invoices.update({
    id,
    ...testInvoice(alfa, '2026-001', 2000)
  })
  await here.saveChanges(seen)
  expect(conflictingPrices(here)).toEqual([[3000, 2000]])
  expect(conflictingPrices(await open())).toEqual([[3000, 2000]])
})

it('writes no version when a form is saved without a change', async () => {
  const { id, alfa, here, elsewhere } = await openInTwoPlaces()
  const before = here.findInvoice(id)!.currentVersions
  await here.caller.invoices.update({ id, ...testInvoice(alfa, '2026-001') })
  here.database.run("UPDATE invoice_item SET created_at = '2020-01-01'")
  await here.saveChanges()
  expect(here.findInvoice(id)!.currentVersions).toEqual(before)

  await savePrice(elsewhere, { id, alfa }, 3000)
  expect((await open()).findConflicts()).toEqual([])
})

it('deletes an invoice whose form was saved elsewhere without a change', async () => {
  const { id, alfa, here, elsewhere } = await openInTwoPlaces()
  await here.caller.invoices.update({ id, ...testInvoice(alfa, '2026-001') })
  here.database.run("UPDATE invoice SET updated_at = '2026-12-31'")
  await here.saveChanges()
  await elsewhere.caller.invoices.delete({ id })
  await elsewhere.saveChanges()
  const opened = await open()
  expect(opened.findConflicts()).toEqual([])
  expect(await opened.caller.invoices.listInvoices({})).toEqual([])
})

it('deletes every version of an invoice the user deletes during a conflict', async () => {
  const { id, opened } = await openWithVersions(2000, 3000)
  await opened.caller.invoices.delete({ id })
  await opened.saveChanges()

  const reopened = await open()
  expect(reopened.findConflicts()).toEqual([])
  expect(await reopened.caller.invoices.listInvoices({})).toEqual([])
})

it('stays resolved when the invoice is edited in the place that resolved it', async () => {
  const { edit, opened } = await openWithVersions(2000, 3000)
  await pick(opened, 2000)
  expect(opened.findConflicts()).toEqual([])
  expect(await numbersAndTotals(opened)).toEqual({
    '2026-001': totalWith(2000)
  })
  await edit(opened, 2500)
  expect((await open()).findConflicts()).toEqual([])
})

it('keeps asking about a version that was not part of the choice', async () => {
  const { opened } = await openWithVersions(2000, 3000, 4000)
  await keepBoth(opened, 2000, 3000)
  expect(conflictingPrices(await open())).toEqual([[4000, 2000]])
})

it('asks about a version that arrived after the user was shown the others', async () => {
  const { id, edit, opened } = await openWithVersions(2000, 3000)
  const [shown] = opened.findConflicts()
  await edit(await open(), 4000)
  await opened.refresh()
  await opened.resolveConflict(shown, versionWith(shown, 2000))
  expect(conflictingPrices(await open())).toEqual([[4000, 2000]])

  await pick(opened, 2000)
  const seen = opened.findInvoice(id)!
  await edit(await open(), 5000)
  await opened.refresh()
  await opened.caller.invoices.delete({ id })
  await opened.saveChanges(seen)
  expect(conflictingPrices(opened)).toEqual([[5000, undefined]])
  expect(await opened.caller.invoices.listInvoices({})).toHaveLength(1)
})

it.each([
  ['payment last', 'kept'],
  ['payment last', 'deleted'],
  ['delete last', 'kept'],
  ['delete last', 'deleted']
])(
  'asks about an invoice deleted in one place and paid in another, %s, %s',
  async (order, choice) => {
    const { id, here, elsewhere } = await openInTwoPlaces()
    await here.caller.invoices.delete({ id })
    await elsewhere.caller.invoices.markAsPaid({ id, paidOn: '2026-12-10' })
    const places = [here, elsewhere]
    for (const place of order === 'payment last' ? places : places.reverse()) {
      await place.saveChanges()
    }

    const opened = await open()
    expect(conflictingPrices(opened)).toEqual([[1000, undefined]])
    await pick(opened, choice === 'kept' ? 1000 : undefined)
    const resolved = await open()
    expect(resolved.findConflicts()).toEqual([])
    expect(await resolved.caller.invoices.listInvoices({})).toMatchObject(
      choice === 'kept' ? [{ paid_on: '2026-12-10' }] : []
    )
  }
)

it('still asks about a deleted invoice when its payment is taken back', async () => {
  const { id, here, elsewhere } = await openInTwoPlaces()
  await elsewhere.caller.invoices.delete({ id })
  await elsewhere.saveChanges()
  await here.caller.invoices.markAsPaid({ id, paidOn: '2026-12-10' })
  await here.saveChanges()
  await here.refresh()
  await here.caller.invoices.markAsPaid({ id, paidOn: null })
  await here.saveChanges()
  for (const opened of [here, await open()]) {
    expect(conflictingPrices(opened)).toEqual([[undefined, 1000]])
    expect(await opened.caller.invoices.listInvoices({})).toHaveLength(1)
  }
})

it('offers every version deleted without knowing about a payment until the user decides', async () => {
  const { id, edit, opened } = await openWithVersions(2000, 3000)
  const elsewhere = await open()
  await opened.caller.invoices.delete({ id })
  await opened.saveChanges()
  const pay = (paidOn: string | null) =>
    elsewhere.change(() => elsewhere.caller.invoices.markAsPaid({ id, paidOn }))
  await pay('2026-12-10')
  expect(conflictingPrices(await open())).toEqual([[2000, 3000, undefined]])

  await elsewhere.refresh()
  await pay(null)
  expect(conflictingPrices(await open())).toEqual([[2000, undefined, 3000]])
  await edit(elsewhere, 4000)
  expect(conflictingPrices(await open())).toEqual([[2000, undefined, 4000]])
})

it('stays deleted when one of two deletions knew about the payment', async () => {
  const { id, here, elsewhere } = await openInTwoPlaces()
  await elsewhere.change(() =>
    elsewhere.caller.invoices.markAsPaid({ id, paidOn: '2026-12-10' })
  )
  for (const place of [here, elsewhere]) {
    await place.change(() => place.caller.invoices.delete({ id }))
  }
  const opened = await open()
  expect(opened.findConflicts()).toEqual([])
  expect(await opened.caller.invoices.listInvoices({})).toEqual([])
})

it('offers no old content when its form is saved while a deletion is undecided', async () => {
  const { id, alfa, edit, opened } = await openWithVersions(2000)
  const seen = opened.findInvoice(id)!
  const elsewhere = await open()
  await edit(elsewhere, 3000)
  await elsewhere.change(() => elsewhere.caller.invoices.delete({ id }))
  await opened.change(() =>
    opened.caller.invoices.markAsPaid({ id, paidOn: '2026-12-10' })
  )
  await opened.refresh()
  await opened.caller.invoices.update({
    id,
    ...testInvoice(alfa, '2026-001', 2000)
  })
  await opened.saveChanges(seen)
  expect(conflictingPrices(await open())).toEqual([[3000, undefined]])
})

it('does not offer a version again that an earlier decision replaced', async () => {
  const { id, edit, opened } = await openWithVersions(2000, 3000)
  const elsewhere = await open()
  await opened.caller.invoices.delete({ id })
  await opened.saveChanges()
  await edit(elsewhere, 4000)
  await opened.refresh()
  expect(conflictingPrices(opened)).toEqual([[2000, undefined, 4000]])
  await pick(opened, 4000)

  const paying = await open()
  await opened.caller.invoices.delete({ id })
  await opened.saveChanges()
  await paying.caller.invoices.markAsPaid({ id, paidOn: '2026-12-10' })
  await paying.saveChanges()
  expect(conflictingPrices(await open())).toEqual([[4000, undefined]])
})

it('asks about every invoice deleted with a contact that changed meanwhile', async () => {
  const { id, alfa, edit, opened } = await openWithVersions(2000)
  const second = await opened.change(() =>
    opened.caller.invoices.create(testInvoice(alfa, '2026-002'))
  )
  const seen = [opened.findInvoice(second)!, opened.findInvoice(id)!]
  await edit(await open(), 3000)
  await opened.refresh()
  await opened.change(
    () =>
      opened.caller.contacts.deleteWithInvoices({
        contactId: alfa,
        deleteInvoices: true
      }),
    seen
  )
  expect(conflictingPrices(await open())).toEqual([[3000, undefined]])
})

it('asks about an invoice deleted with a contact that was shown without it', async () => {
  const { beta, here, elsewhere } = await openInTwoPlaces()
  await elsewhere.change(() =>
    elsewhere.caller.invoices.create(testInvoice(beta, '2026-002', 5000))
  )
  await here.refresh()
  await here.change(
    () =>
      here.caller.contacts.deleteWithInvoices({
        contactId: beta,
        deleteInvoices: true
      }),
    []
  )
  for (const opened of [here, await open()]) {
    expect(conflictingPrices(opened)).toEqual([[5000, undefined]])
    expect(await opened.caller.invoices.listInvoices({})).toHaveLength(2)
  }
})

it('stores the copy before the version that replaces both', async () => {
  const { opened } = await openWithVersions(2000, 3000)
  const upsert = vi.spyOn(evolu, 'upsert')
  await keepBoth(opened, 2000, 3000)
  expect(
    upsert.mock.calls.map(([, values]) => 'number' in values && values.number)
  ).toEqual(['2026-002', '2026-001'])
})

it('confirms a stored choice also when the database cannot be filled again', async () => {
  const { opened } = await openWithVersions(2000, 3000)
  const load = evolu.loadQuery
  vi.spyOn(evolu, 'loadQuery')
    .mockImplementationOnce(load)
    .mockRejectedValueOnce(new Error('unreadable'))
  await pick(opened, 2000)
  await opened.refresh()
  expect(opened.findConflicts()).toEqual([])
})

it('makes one copy when both versions are kept twice', async () => {
  const { opened } = await openWithVersions(2000, 3000)
  const elsewhere = await open()
  await Promise.all([
    keepBoth(opened, 2000, 3000),
    keepBoth(opened, 2000, 3000),
    keepBoth(elsewhere, 2000, 3000)
  ])
  const reopened = await open()
  expect(reopened.findConflicts()).toEqual([])
  expect(await numbersAndTotals(reopened)).toEqual({
    '2026-001': totalWith(2000),
    '2026-002': totalWith(3000)
  })
})

it('gives the copy a number that no version has', async () => {
  const { id, alfa, here, elsewhere } = await openInTwoPlaces()
  await here.change(() =>
    here.caller.invoices.update({ id, ...testInvoice(alfa, '2026-002', 2000) })
  )
  await elsewhere.change(() =>
    elsewhere.caller.invoices.update({
      id,
      ...testInvoice(alfa, '2026-001', 3000)
    })
  )
  await keepBoth(await open(), 2000, 3000)
  const opened = await open()
  expect(opened.findSharedNumbers()).toEqual([])
  expect(await numbersAndTotals(opened)).toEqual({
    '2026-002': totalWith(2000),
    '2026-003': totalWith(3000)
  })
})

it('keeps both versions when the contact of the copied one is deleted', async () => {
  const { id, alfa, beta, here, elsewhere } = await openInTwoPlaces()
  await here.caller.invoices.update({
    id,
    ...testInvoice(beta, '2026-001', 2000)
  })
  await here.saveChanges()
  await elsewhere.caller.contacts.delete(beta)
  await savePrice(elsewhere, { id, alfa }, 3000)

  await keepBoth(await open(), 3000, 2000)
  expect(await numbersAndTotals(await open())).toEqual({
    '2026-001': totalWith(3000),
    '2026-002': totalWith(2000)
  })
})

it('joins a payment with an edit when a column with a default was added since', async () => {
  const { id, alfa } = await openInTwoPlaces()
  await new Promise<void>((onSuccess) =>
    evolu.upsert(
      'invoice',
      {
        id: evoluSchema.invoice.id.orThrow(createIdFromString(`invoice:${id}`)),
        language: null,
        paid_amount: null
      },
      { onSuccess }
    )
  )
  const [here, elsewhere] = [await open(), await open()]
  await here.caller.invoices.markAsPaid({ id, paidOn: '2026-12-10' })
  here.database.run('UPDATE invoice SET paid_amount = 100')
  await here.saveChanges()
  await savePrice(elsewhere, { id, alfa }, 3000)

  const opened = await open()
  expect(opened.findConflicts()).toEqual([])
  expect(await opened.caller.invoices.getById({ id })).toMatchObject({
    paid_on: '2026-12-10',
    paid_amount: 100,
    items: [{ unit_price: 3000 }, { unit_price: 300 }]
  })
})

it('writes no version when only the columns of the table differ', async () => {
  const { id } = await openInTwoPlaces()
  const [version] = (await open()).findInvoice(id)!.currentVersions
  const items = JSON.parse(String(version.document.items))
  await new Promise<void>((onSuccess) =>
    evolu.upsert(
      'invoice',
      {
        id: evoluSchema.invoice.id.orThrow(createIdFromString(`invoice:${id}`)),
        items: JSON.stringify(
          items.map((item: object) => ({
            ...omit(item, 'unit'),
            dropped_column: 'x'
          }))
        )
      },
      { onSuccess }
    )
  )
  const opened = await open()
  opened.database.run('ALTER TABLE invoice DROP COLUMN client_city')
  opened.database.run("UPDATE invoice SET paid_on = '2026-12-10'")
  await opened.saveChanges()
  const [after] = (await open()).findInvoice(id)!.currentVersions
  expect(after.revision).toBe(version.revision)
  expect(after.document.client_city).toBe('Brno')
})

it('shows a version that was stored while the database was being opened', async () => {
  const { id, alfa, elsewhere } = await openInTwoPlaces()
  await elsewhere.caller.invoices.update({
    id,
    ...testInvoice(alfa, '2026-001', 3000)
  })
  const load = evolu.loadQuery
  vi.spyOn(evolu, 'loadQuery')
    .mockImplementationOnce(load)
    .mockImplementationOnce(async (...args) => {
      await elsewhere.saveChanges()
      return load(...args)
    })
  const opened = await open()
  expect(await numbersAndTotals(opened)).toEqual({
    '2026-001': totalWith(3000)
  })
})

it.each([
  [undefined, '2026-002', '2026-003'],
  ['{YYYY}-{MM}-{DD}-{N}', '2026-12-01-1', '2026-12-01-2']
])(
  'offers an invoice in the format %s numbered %s the free number %s',
  async (invoice_number_format, number, next) => {
    const { alfa, here } = await openInTwoPlaces()
    await fillInvoicingDetails(here, { invoice_number_format })
    await here.caller.invoices.create(testInvoice(alfa, number))
    await here.saveChanges()
    expect(here.nextFreeNumber('2026-12-01')).toBe(next)
  }
)

it('lists both invoices when a deletion is taken back after its number was used', async () => {
  const { id, alfa, here } = await openInTwoPlaces()
  const seen = here.findInvoice(id)!
  await here.change(() => here.caller.invoices.delete({ id }))
  const deleted = here.findInvoice(id)!
  await here.change(() =>
    here.caller.invoices.create(testInvoice(alfa, '2026-001', 5000))
  )
  await here.takeBackDeletion(seen, deleted)
  for (const opened of [here, await open()]) {
    expect(await opened.caller.invoices.listInvoices({})).toHaveLength(2)
    expect(opened.findSharedNumbers().map(({ number }) => number)).toEqual([
      '2026-001',
      '2026-001'
    ])
  }
})
