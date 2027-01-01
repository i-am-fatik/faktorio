import {
  createTime,
  createWebSocket,
  type CreateWebSocketDep,
  Millis,
  RelayUrl,
  type TimeDep
} from '@evolu/common'
import { createServer } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createTestContact,
  fillInvoicingDetails,
  openTestDatabase,
  testInvoice
} from './openTestDatabase'
import { createTestOwner, openTestDevice } from './openTestEvolu'
import { findFreePort, openTestRelay } from './openTestRelay'
import { storeTogether } from './storedChanges'
import { connectToRelays, finishSync, openSync, rememberRelay } from './sync'
import {
  hasListedServers,
  loadServers,
  removeStoredServer,
  storeMainServer,
  storeServer
} from './syncServers'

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
  connectToRelays(evolu, [relay.url])
  rememberRelay(evolu.appOwner.id, relay.url)
  const { bringUpToDate } = await openSync(evolu, deps)
  return {
    evolu,
    finishSync: () => finishSync(evolu, deps, relay.url, timeout),
    bringUpToDate
  }
}

type Device = Pick<Awaited<ReturnType<typeof openTestDevice>>, 'evolu'>

const saveContact = async ({ evolu }: Device, name: string) => {
  const database = await openTestDatabase(evolu)
  await createTestContact(database, name, 'Brno')
  await database.saveChanges()
}

const saveInvoice = async ({ evolu }: Device, number: string) => {
  const database = await openTestDatabase(evolu)
  await fillInvoicingDetails(database)
  const contactId = await createTestContact(database, 'Alfa', 'Brno')
  await database.caller.invoices.create(testInvoice(contactId, number))
  await database.saveChanges()
}

const contactNames = async ({ evolu }: Device) => {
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

  connectToRelays(phone.evolu, [relay.url])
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
  const url = RelayUrl.orThrow(`ws://localhost:${port}/`)
  connectToRelays(evolu, [url])
  expect(await finishSync(evolu, deps, url, 200)).toBe(false)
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

it('counts the used space as the relay counts it for its limit', async () => {
  let countedByRelay = 0
  const counting = await openTestRelay(await findFreePort(), {
    isOwnerWithinQuota: (_, bytes) => {
      countedByRelay = bytes
      return true
    }
  })
  const { evolu, deps } = await openTestDevice()
  const sync = await openSync(evolu, deps)
  expect(await sync.loadUsedSpace()).toBe(0)
  connectToRelays(evolu, [counting.url])
  await saveInvoice({ evolu }, '2026-001')
  expect(await finishSync(evolu, deps, counting.url, timeout)).toBe(true)

  expect(countedByRelay).toBeGreaterThan(0)
  expect(await sync.loadUsedSpace()).toBe(countedByRelay)
  await counting.stop()
})

it('asks for a sync after it is turned off only when it has synced before', async () => {
  const { evolu, deps } = await openTestDevice()
  const sync = await openSync(evolu, deps)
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

const openSyncing = async (
  owner = createTestOwner(),
  entered?: RelayUrl,
  unreachable: RelayUrl[] = []
) => {
  const { evolu, deps } = await openTestDevice(owner, {
    createWebSocket: (url, options) =>
      createWebSocket(
        unreachable.some((server) => url.startsWith(server))
          ? 'ws://localhost:9/'
          : url,
        options
      )
  })
  const kept = new Map<string, string>()
  const sync = await openSync(evolu, deps, {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, value),
    removeItem: (key) => kept.delete(key)
  })
  if (entered) {
    sync.turnOn(entered)
  }
  const stop = sync.start()
  return {
    evolu,
    sync,
    stop,
    waitFor: (status: 'Synced' | 'Disconnected') =>
      vi.waitFor(() => expect(sync.status.get().type).toBe(status), timeout)
  }
}

type SyncingDevice = Awaited<ReturnType<typeof openSyncing>>

const serversOf = ({ sync }: SyncingDevice) =>
  sync.servers.get().map(({ url }) => url)

const waitForServers = (device: SyncingDevice, urls: RelayUrl[]) =>
  vi.waitFor(() => expect(serversOf(device)).toEqual(urls), timeout)

describe('with another server', () => {
  let other: typeof relay
  beforeEach(async () => {
    other = await openTestRelay(await findFreePort())
  })
  afterEach(() => other.stop())

  const openWithBoth = async (owner = createTestOwner()) => {
    const device = await openSyncing(owner, relay.url)
    await vi.waitFor(
      async () => expect(await loadServers(device.evolu)).toEqual([relay.url]),
      timeout
    )
    await device.sync.addServer(other.url)
    await vi.waitFor(() => {
      expect(serversOf(device)).toEqual([relay.url, other.url])
      for (const { status } of device.sync.servers.get()) {
        expect(status.type).toBe('Synced')
      }
    }, timeout)
    return device
  }

  const waitForDown = ({ sync }: SyncingDevice, url: RelayUrl) =>
    vi.waitFor(
      () =>
        expect(
          sync.servers.get().find((server) => server.url === url)?.status.type
        ).toBe('Disconnected'),
      timeout
    )

  it('lists the server used before as the main one', async () => {
    const notebook = await openWithBoth()
    expect(await notebook.sync.bringUpToDate()).toBe(true)
    notebook.stop()
  })

  it('gives a server added later every record', async () => {
    const owner = createTestOwner()
    await saveContact(await openConnected(owner), 'Alfa')
    const notebook = await openWithBoth(owner)
    await relay.stop()

    const phone = await openTestDevice(owner)
    connectToRelays(phone.evolu, [other.url])
    expect(await finishSync(phone.evolu, phone.deps, other.url, timeout)).toBe(
      true
    )
    expect(await contactNames(phone)).toEqual(['Alfa'])
    expect(await loadServers(phone.evolu)).toEqual([relay.url, other.url])
    notebook.stop()
  })

  it('counts as synced while only the other server is down', async () => {
    const notebook = await openWithBoth()
    await other.stop()
    await waitForDown(notebook, other.url)
    await saveInvoice(notebook, '2026-001')
    await notebook.waitFor('Synced')
    expect(await notebook.sync.findProvisionalNumbers()).toEqual([])
    expect(await notebook.sync.bringUpToDate()).toBe(true)
    notebook.stop()
  })

  it('does not count as synced while the main server is down', async () => {
    const owner = createTestOwner()
    const notebook = await openWithBoth(owner)
    await relay.stop()
    await notebook.waitFor('Disconnected')
    await saveInvoice(notebook, '2026-001')
    expect(await notebook.sync.findProvisionalNumbers()).toMatchObject([
      { number: '2026-001' }
    ])
    expect(await notebook.sync.bringUpToDate()).toBe(false)

    const phone = await openTestDevice(owner)
    connectToRelays(phone.evolu, [other.url])
    await vi.waitFor(async () => {
      const { caller } = await openTestDatabase(phone.evolu)
      expect(await caller.invoices.listInvoices({})).toMatchObject([
        { number: '2026-001' }
      ])
    }, timeout)
    notebook.stop()
  })

  it('asks on a device that reaches another server only', async () => {
    const owner = createTestOwner()
    const notebook = await openWithBoth(owner)
    expect(await notebook.sync.bringUpToDate()).toBe(true)

    const phone = await openSyncing(owner, other.url, [relay.url])
    await waitForServers(phone, [relay.url, other.url])
    await phone.waitFor('Disconnected')
    await saveInvoice(phone, '2026-001')
    expect(await phone.sync.findProvisionalNumbers()).toMatchObject([
      { number: '2026-001' }
    ])
    expect(await phone.sync.bringUpToDate()).toBe(false)
    notebook.stop()
    phone.stop()
  })

  it('asks when the sync before a hand-over brings a main server that is down', async () => {
    const owner = createTestOwner()
    ;(await openWithBoth(owner)).stop()
    await relay.stop()
    const phone = await openSyncing(owner, other.url)
    expect(await phone.sync.bringUpToDate()).toBe(false)
    expect(serversOf(phone)).toEqual([relay.url, other.url])
    phone.stop()
  })

  it('removes no server while the main one is down', async () => {
    const notebook = await openWithBoth()
    await relay.stop()
    await waitForDown(notebook, relay.url)
    const isConfirmed = vi.fn(() => true)
    await expect(
      notebook.sync.removeServer(other.url, isConfirmed)
    ).rejects.toThrow('synchronizované s hlavním serverem')
    expect(isConfirmed).not.toHaveBeenCalled()
    expect(await loadServers(notebook.evolu)).toEqual([relay.url, other.url])
    notebook.stop()
  })

  it('removes a server while another one is down only when the user agrees', async () => {
    const notebook = await openWithBoth()
    await other.stop()
    await waitForDown(notebook, other.url)
    const isConfirmed = vi.fn(() => false)
    await notebook.sync.removeServer(other.url, isConfirmed)
    expect(isConfirmed).toHaveBeenCalledWith([other.url])
    expect(await loadServers(notebook.evolu)).toEqual([relay.url, other.url])
    await notebook.sync.removeServer(other.url, () => true)
    expect(await loadServers(notebook.evolu)).toEqual([relay.url])
    notebook.stop()
  })

  it('checks a removal again after the question', async () => {
    const notebook = await openWithBoth()
    await expect(
      notebook.sync.removeServer(other.url, () => {
        void storeMainServer(notebook.evolu, other.url)
        return true
      })
    ).rejects.toThrow('Nejdřív zvolte jiný hlavní server')
    expect(await loadServers(notebook.evolu)).toEqual([other.url, relay.url])
    notebook.stop()
  })

  it('changes the main server while a server is down only when the risk is accepted', async () => {
    const notebook = await openWithBoth()
    await relay.stop()
    await notebook.waitFor('Disconnected')
    await expect(notebook.sync.chooseMainServer(other.url)).rejects.toThrow(
      'Hlavní server změníte'
    )
    await notebook.sync.chooseMainServer(other.url, () => true)
    await waitForServers(notebook, [other.url, relay.url])
    await notebook.waitFor('Synced')
    notebook.stop()
  })

  it('puts the server left by removals on two devices back on the list', async () => {
    const notebook = await openWithBoth()
    await removeStoredServer(notebook.evolu, other.url)
    await removeStoredServer(notebook.evolu, relay.url)
    await vi.waitFor(
      async () => expect(await hasListedServers(notebook.evolu)).toBe(true),
      timeout
    )
    await notebook.sync.addServer(other.url)
    await waitForServers(notebook, [relay.url, other.url])
    notebook.stop()
  })

  it('settles two different choices of the main server', async () => {
    const owner = createTestOwner()
    const notebook = await openWithBoth(owner)
    const phone = await openTestDevice(owner)
    await storeServer(phone.evolu, relay.url)
    await storeServer(phone.evolu, other.url)
    await storeMainServer(phone.evolu, relay.url)
    await notebook.sync.chooseMainServer(other.url)
    await waitForServers(notebook, [other.url, relay.url])

    connectToRelays(phone.evolu, [relay.url])
    expect(await finishSync(phone.evolu, phone.deps, relay.url, timeout)).toBe(
      true
    )
    expect(await loadServers(phone.evolu)).toEqual([other.url, relay.url])
    expect(serversOf(notebook)).toEqual([other.url, relay.url])
    notebook.stop()
  })

  it('stops using a removed server on every device', async () => {
    const owner = createTestOwner()
    const notebook = await openWithBoth(owner)
    const phone = await openSyncing(owner, relay.url)
    await phone.waitFor('Synced')
    await notebook.sync.removeServer(other.url)
    await waitForServers(phone, [relay.url])
    expect(serversOf(notebook)).toEqual([relay.url])
    notebook.stop()
    phone.stop()
  })

  it('keeps the main server and the last one', async () => {
    const notebook = await openWithBoth()
    await expect(notebook.sync.removeServer(relay.url)).rejects.toThrow(
      'Nejdřív zvolte jiný hlavní server'
    )
    await notebook.sync.chooseMainServer(other.url)
    await vi.waitFor(() => {
      expect(serversOf(notebook)[0]).toBe(other.url)
      expect(notebook.sync.status.get().type).toBe('Synced')
      expect(notebook.sync.servers.get()[1].status.type).toBe('Synced')
    }, timeout)
    await notebook.sync.removeServer(relay.url)
    await waitForServers(notebook, [other.url])
    await expect(notebook.sync.removeServer(other.url)).rejects.toThrow(
      'Poslední server odebrat nejde'
    )
    await expect(notebook.sync.addServer(other.url)).rejects.toThrow(
      'už v seznamu je'
    )
    notebook.stop()
  })
})

it.each([
  ['an invoice', [1000]],
  ['both versions of an invoice in conflict', [2000, 3000]]
])(
  'brings %s back on every device when its deletion is taken back',
  async (_, prices) => {
    const owner = createTestOwner()
    const notebook = await openConnected(owner)
    const phone = await openConnected(owner)
    const synchronize = async () => {
      expect(await notebook.finishSync()).toBe(true)
      expect(await phone.finishSync()).toBe(true)
    }
    const readInvoice = async ({ evolu }: Device) => {
      const { caller, storedInvoices } = await openTestDatabase(evolu)
      const [{ id }] = await caller.invoices.listInvoices({})
      return {
        invoice: await caller.invoices.getById({ id }),
        prices: storedInvoices()[0].currentVersions.map(
          ({ document }) => JSON.parse(String(document.items))[0].unit_price
        )
      }
    }

    await saveInvoice(notebook, '2027-001')
    const places = await Promise.all(
      prices.map(() => openTestDatabase(notebook.evolu))
    )
    const [{ id }] = await places[0].caller.invoices.listInvoices({})
    for (const [index, place] of places.entries()) {
      const [contact] = await place.caller.contacts.all()
      await place.change(() =>
        place.caller.invoices.update({
          id,
          ...testInvoice(contact.id, '2027-001', prices[index])
        })
      )
    }
    const opened = await openTestDatabase(notebook.evolu)
    await opened.change(() =>
      opened.caller.invoices.markAsPaid({ id, paidOn: '2027-01-01' })
    )
    const before = await readInvoice(notebook)
    expect(before.prices).toEqual(prices)
    expect(before.invoice).toMatchObject({ paid_on: '2027-01-01' })
    expect(before.invoice.items).toHaveLength(2)

    const seen = opened.findInvoice(id)!
    await opened.change(() => opened.caller.invoices.delete({ id }), [seen])
    const deleted = opened.findInvoice(id)!
    await synchronize()
    const onPhone = await openTestDatabase(phone.evolu)
    expect(await onPhone.caller.invoices.listInvoices({})).toEqual([])

    await opened.takeBackDeletion(seen, deleted)
    await synchronize()
    expect(await readInvoice(notebook)).toEqual(before)
    expect(await readInvoice(phone)).toEqual(before)
  }
)
