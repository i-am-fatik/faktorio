import {
  createTime,
  createWebSocket,
  type CreateWebSocketDep,
  Millis,
  RelayUrl,
  type TimeDep
} from '@evolu/common'
import { createServer } from 'node:net'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  createTestContact,
  fillInvoicingDetails,
  openTestDatabase,
  testInvoice
} from './openTestDatabase'
import { createTestOwner, openTestDevice } from './openTestEvolu'
import { findFreePort, openTestRelay } from './openTestRelay'
import { storeTogether } from './storedChanges'
import { connectToRelay, finishSync, openSync, rememberRelay } from './sync'

const timeout = 5000
const slowlyReceiving: CreateWebSocketDep = {
  createWebSocket: (url, options) =>
    createWebSocket(url, {
      ...options,
      onMessage: (message) => {
        setTimeout(() => options?.onMessage?.(message), 300)
      }
    })
}
const hourAhead: TimeDep = {
  time: {
    ...createTime(),
    now: (() =>
      Millis.orThrow(Date.now() + 3_600_000)) as TimeDep['time']['now']
  }
}

vi.stubGlobal('window', new EventTarget())
const remembered = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (key: string) => remembered.get(key) ?? null,
  setItem: (key: string, value: string) => remembered.set(key, value),
  removeItem: (key: string) => remembered.delete(key)
})

let relay: Awaited<ReturnType<typeof openTestRelay>>
beforeEach(async () => {
  relay = await openTestRelay(await findFreePort())
})
afterEach(() => relay.stop())

const openConnected = async (...device: Parameters<typeof openTestDevice>) => {
  const { evolu, deps } = await openTestDevice(...device)
  connectToRelay(evolu, relay.url)
  rememberRelay(evolu.appOwner.id, relay.url)
  return {
    evolu,
    finishSync: () => finishSync(evolu, deps, timeout),
    bringUpToDate: openSync(evolu, deps).bringUpToDate
  }
}

const saveContact = async (
  { evolu }: Pick<Awaited<ReturnType<typeof openTestDevice>>, 'evolu'>,
  name: string
) => {
  const database = await openTestDatabase(evolu)
  await createTestContact(database, name, 'Brno')
  await database.saveChanges()
}

const contactNames = async ({
  evolu
}: Awaited<ReturnType<typeof openConnected>>) => {
  const { caller } = await openTestDatabase(evolu)
  return (await caller.contacts.all()).map(({ name }) => name).sort()
}

it('brings a device everything stored before its sync was requested', async () => {
  const owner = createTestOwner()
  const notebook = await openConnected(owner)
  const phone = await openConnected(owner, slowlyReceiving)
  expect(await phone.finishSync()).toBe(true)

  await saveContact(notebook, 'Alfa')
  expect(await notebook.finishSync()).toBe(true)
  expect(await phone.finishSync()).toBe(true)
  expect(await contactNames(phone)).toEqual(['Alfa'])
})

it('shows an older change that arrives after a newer one', async () => {
  const owner = createTestOwner()
  const phone = await openTestDevice(owner)
  await saveContact(phone, 'Alfa')
  const notebook = await openConnected(owner)
  await saveContact(notebook, 'Beta')
  const { caller, subscribe } = await openTestDatabase(notebook.evolu)
  const unsubscribe = subscribe(() => undefined)

  connectToRelay(phone.evolu, relay.url)
  await vi.waitFor(async () => {
    const names = (await caller.contacts.all()).map(({ name }) => name)
    expect(names.sort()).toEqual(['Alfa', 'Beta'])
  }, timeout)
  unsubscribe()
})

it('stores what the device wrote before the sync was requested', async () => {
  const owner = createTestOwner()
  const notebook = await openConnected(owner, slowlyReceiving)
  expect(await notebook.finishSync()).toBe(true)
  await saveContact(notebook, 'Alfa')
  expect(await notebook.finishSync()).toBe(true)

  const phone = await openConnected(owner)
  expect(await phone.finishSync()).toBe(true)
  expect(await contactNames(phone)).toEqual(['Alfa'])
})

it('does not finish when the relay is down', async () => {
  const notebook = await openConnected()
  expect(await notebook.finishSync()).toBe(true)
  await relay.stop()
  expect(await notebook.finishSync()).toBe(false)
})

it('stops waiting for a relay that does not answer', async () => {
  const port = await findFreePort()
  const silent = createServer().listen(port)
  const { evolu, deps } = await openTestDevice()
  connectToRelay(evolu, RelayUrl.orThrow(`ws://localhost:${port}/`))
  expect(await finishSync(evolu, deps, 200)).toBe(false)
  silent.close()
})

it('keeps syncing after a change from a clock an hour ahead', async () => {
  const owner = createTestOwner()
  const notebook = await openConnected(owner)
  const ahead = await openConnected(owner, hourAhead)
  await saveContact(notebook, 'Alfa')
  expect(await notebook.finishSync()).toBe(true)
  expect(await ahead.finishSync()).toBe(true)
  expect(await notebook.bringUpToDate()).toBe(true)

  await storeTogether(ahead.evolu, [
    {
      table: 'contact',
      key: 'beta',
      values: { originalId: 'beta', name: 'Beta' }
    }
  ])
  expect(await ahead.finishSync()).toBe(true)
  expect(await notebook.finishSync()).toBe(true)
  expect(await notebook.bringUpToDate()).toBe(false)
  expect(await contactNames(notebook)).toEqual(['Alfa'])

  await saveContact(notebook, 'Gama')
  expect(await notebook.finishSync()).toBe(true)
  expect(await ahead.finishSync()).toBe(true)
  expect(await contactNames(notebook)).toEqual(['Alfa', 'Gama'])
  expect(await contactNames(ahead)).toEqual(['Alfa', 'Beta', 'Gama'])
})

it('gives the relay nothing it can read', async () => {
  const notebook = await openConnected()
  const database = await openTestDatabase(notebook.evolu)
  await fillInvoicingDetails(database)
  const contactId = await createTestContact(database, 'Alfa', 'Brno')
  await database.caller.invoices.create(
    testInvoice(contactId, '2026-001', 987654)
  )
  await database.saveChanges()
  expect(await notebook.finishSync()).toBe(true)

  const stored = JSON.stringify(database.storedInvoices())
  for (const secret of ['Alfa', 'Brno', 'Vývoj', '987654', '2026-001']) {
    expect(stored).toContain(secret)
    expect(relay.readStored()).not.toContain(secret)
  }
})

it('asks for a sync after it is turned off only when it has synced before', async () => {
  const { evolu, deps } = await openTestDevice()
  const sync = openSync(evolu, deps)
  const stop = sync.start()
  expect(await sync.bringUpToDate()).toBe(true)

  sync.turnOn(`ws://localhost:${await findFreePort()}`)
  expect(await sync.bringUpToDate()).toBe(false)
  sync.turnOff()
  expect(await sync.bringUpToDate()).toBe(true)

  sync.turnOn(relay.url)
  await vi.waitFor(() => expect(sync.status.get().type).toBe('Synced'), timeout)
  sync.turnOff()
  expect(await sync.bringUpToDate()).toBe(false)
  stop()
})
