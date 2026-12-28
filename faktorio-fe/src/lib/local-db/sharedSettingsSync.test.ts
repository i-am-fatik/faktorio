import {
  createOwnerSecret,
  createRandomBytes,
  createWebSocket,
  ownerSecretToMnemonic,
  RelayUrl
} from '@evolu/common'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTestContact, openTestDatabase } from './openTestDatabase'
import { createTestOwner, openTestDevice } from './openTestEvolu'
import { findFreePort, openTestGate, openTestRelay } from './openTestRelay'
import {
  loadShared,
  phraseToSharedOwner,
  settingsUseChange,
  storeShared
} from './sharedSettings'
import { storeTogether } from './storedChanges'
import { openSync } from './sync'

vi.stubGlobal('window', new EventTarget())
const timeout = 8000
const eventually = (check: () => unknown) => vi.waitFor(check, { timeout })

type Relay = Awaited<ReturnType<typeof openTestRelay>>
const portOf = ({ url }: Relay) => Number(new URL(url).port)
const newOwner = () =>
  phraseToSharedOwner(
    ownerSecretToMnemonic(
      createOwnerSecret({ randomBytes: createRandomBytes() })
    )
  )

let old: Relay
let next: Relay
let family: ReturnType<typeof newOwner>
const stops: (() => void)[] = []
beforeEach(async () => {
  old = await openTestRelay(await findFreePort())
  next = await openTestRelay(await findFreePort())
  family = newOwner()
})
afterEach(async () => {
  stops.splice(0).forEach((stop) => stop())
  await Promise.all([old.stop(), next.stop()])
})

const openPerson = async (
  owner = createTestOwner(),
  entered: RelayUrl = old.url,
  mark?: 'started' | 'restored'
) => {
  const connections: string[] = []
  const { evolu, openShared, deps } = await openTestDevice(owner, {
    createWebSocket: (url, options) => {
      connections.push(url)
      return createWebSocket(url, options)
    }
  })
  const shared = await openShared(family)
  const kept = new Map<string, string>()
  if (mark) {
    kept.set(`faktorio_${mark}_${owner.id}`, 'true')
  }
  const open = async (opensShared = true) => {
    const sync = await openSync(
      evolu,
      deps,
      {
        getItem: (key) => kept.get(key) ?? null,
        setItem: (key, value) => kept.set(key, value),
        removeItem: (key) => kept.delete(key)
      },
      opensShared ? shared : null
    )
    return { sync, stop: sync.start() }
  }
  let opened = await open()
  stops.push(() => opened.stop())
  opened.sync.turnOn(entered)
  const person = {
    evolu,
    shared,
    connections,
    get sync() {
      return opened.sync
    },
    get settings() {
      return opened.sync.settings
    },
    reload: async (opensShared = true) => {
      opened.stop()
      opened = await open(opensShared)
    },
    urls: () => opened.sync.servers.get().map(({ url }) => url),
    offer: () => opened.sync.settings.state.get().offer,
    forgetRestore: () => kept.delete(`faktorio_restored_${owner.id}`),
    isSettled: () =>
      eventually(() => {
        expect(opened.sync.settings.state.get().move).toBeNull()
        for (const { status } of opened.sync.servers.get()) {
          expect(status.type).toBe('Synced')
        }
      }),
    contacts: async () => {
      const { caller } = await openTestDatabase(evolu)
      return (await caller.contacts.all()).map(({ name }) => name).sort()
    },
    addContact: async (name: string) => {
      const database = await openTestDatabase(evolu)
      await createTestContact(database, name, 'Brno')
      await database.saveChanges()
    }
  }
  await eventually(() => expect(person.urls().length).toBeGreaterThan(0))
  return person
}
type Person = Awaited<ReturnType<typeof openPerson>>

const openSettled = async (...entry: Parameters<typeof openPerson>) => {
  const person = await openPerson(...entry)
  await person.isSettled()
  return person
}
const waitForOffer = (person: Person, servers: RelayUrl[]) =>
  eventually(() => expect(person.offer()?.servers).toEqual(servers))
const waitForServers = (person: Person, servers: RelayUrl[]) =>
  eventually(() => expect(person.urls()).toEqual(servers))
const always = { isShared: () => true, isUnreachedAccepted: () => true }
const never = { isShared: () => false, isUnreachedAccepted: () => false }

const openFamilyMovingToNext = async (petrsOwner = createTestOwner()) => {
  const jana = await openSettled()
  await jana.settings.share([old.url])
  const petr = await openSettled(petrsOwner)
  await petr.settings.share([old.url])
  await jana.sync.addServer(next.url, always)
  await jana.isSettled()
  await jana.sync.chooseMainServer(next.url, () => true, always)
  await jana.isSettled()
  await jana.sync.removeServer(old.url, () => true, always)
  await waitForOffer(petr, [next.url])
  return { jana, petr }
}

describe('sharing', () => {
  it('writes nothing before the owner shares', async () => {
    const jana = await openSettled()
    const petr = await openSettled()
    await jana.sync.addServer(next.url, always)
    await jana.isSettled()
    expect(await loadShared(jana.shared)).toEqual([])
    expect(petr.offer()).toBeNull()
  })

  it('leaves out a server and keeps it in the database', async () => {
    const jana = await openSettled()
    await jana.sync.addServer(next.url)
    await jana.settings.share([old.url])
    expect(jana.urls()).toEqual([old.url, next.url])
    expect(jana.offer()).toBeNull()
    const petr = await openSettled()
    await eventually(async () =>
      expect(await loadShared(petr.shared)).toEqual([old.url])
    )
    expect(petr.offer()).toBeNull()
  })

  it('does not offer to undo a change that was not shared', async () => {
    const jana = await openSettled()
    await jana.sync.addServer(next.url)
    await jana.settings.share([old.url, next.url])
    await jana.isSettled()
    await jana.sync.removeServer(next.url, () => true, never)
    expect(await loadShared(jana.shared)).toEqual([old.url, next.url])
    expect(jana.offer()).toMatchObject({ added: [next.url], isKept: true })
  })

  it('tells the removed server first and leaves the choice when it is down', async () => {
    const jana = await openSettled()
    await jana.sync.addServer(next.url)
    await jana.isSettled()
    await jana.settings.share([old.url, next.url])
    await next.stop()
    await eventually(() =>
      expect(jana.sync.servers.get()[1].status.type).toBe('Disconnected')
    )
    const isUnreachedAccepted = vi.fn(() => false)
    const sharing = { isShared: () => true, isUnreachedAccepted }
    await jana.sync.removeServer(next.url, () => true, sharing)
    expect(isUnreachedAccepted).toHaveBeenCalledWith(next.url)
    expect(jana.urls()).toEqual([old.url, next.url])
    expect(await loadShared(jana.shared)).toEqual([old.url, next.url])

    await jana.sync.removeServer(next.url, () => true, always)
    expect(jana.urls()).toEqual([old.url])
    expect(await loadShared(jana.shared)).toEqual([old.url])
  })

  it('gives everyone the later of two settings, whole', async () => {
    const jana = await openSettled()
    const petr = await openSettled()
    await petr.sync.addServer(next.url)
    await petr.isSettled()
    jana.sync.turnOff()
    petr.sync.turnOff()
    await jana.settings.share([old.url])
    await petr.settings.share([old.url, next.url])
    jana.sync.turnOn()
    petr.sync.turnOn()
    await waitForOffer(jana, [old.url, next.url])
    expect(petr.offer()).toBeNull()
  })
})

describe('own change while others share something else', () => {
  it('leaves an open offer and the settings of others alone', async () => {
    const third = await openTestRelay(await findFreePort())
    const { petr } = await openFamilyMovingToNext()
    const isShared = vi.fn(() => true)
    await petr.sync.addServer(third.url, { ...always, isShared })
    expect(isShared).not.toHaveBeenCalled()
    expect(petr.offer()).toMatchObject({ servers: [next.url], isKept: false })
    expect(await loadShared(petr.shared)).toEqual([next.url])
    await third.stop()
  })

  it('adds to what others share after an answered offer', async () => {
    const third = await openTestRelay(await findFreePort())
    const { petr } = await openFamilyMovingToNext()
    await petr.settings.keep([next.url])
    await petr.sync.addServer(third.url, always)
    expect(await loadShared(petr.shared)).toEqual([next.url, third.url])
    await third.stop()
  })

  it('asks nothing about a server that was never shared', async () => {
    const third = await openTestRelay(await findFreePort())
    const jana = await openSettled()
    await jana.sync.addServer(next.url)
    await jana.sync.addServer(third.url)
    await jana.isSettled()
    await jana.settings.share([old.url, third.url])
    const isShared = vi.fn(() => true)
    await jana.sync.removeServer(next.url, () => true, { ...always, isShared })
    expect(isShared).not.toHaveBeenCalled()
    expect(jana.offer()).toBeNull()
    await third.stop()
  })
})

it('shares nothing over settings that have not arrived yet', async () => {
  const petr = await openSettled()
  await petr.sync.addServer(next.url)
  await petr.isSettled()
  await storeTogether(petr.evolu, [
    settingsUseChange('taken', { servers: [old.url, next.url] })
  ])
  await petr.isSettled()
  const isShared = vi.fn(() => true)
  await petr.sync.removeServer(next.url, () => true, { ...always, isShared })
  expect(isShared).not.toHaveBeenCalled()
  expect(await loadShared(petr.shared)).toEqual([])

  const jana = await openSettled()
  await jana.sync.addServer(next.url)
  await jana.isSettled()
  await jana.settings.share([old.url, next.url])
  await waitForOffer(petr, [old.url, next.url])
  expect(petr.offer()?.isKept).toBe(true)
})

it('does not offer back a server removed while the shared settings did not open', async () => {
  const jana = await openSettled()
  await jana.sync.addServer(next.url)
  await jana.isSettled()
  await jana.settings.share([old.url, next.url])
  const petr = await openSettled()
  await waitForOffer(petr, [old.url, next.url])
  await petr.settings.take([old.url, next.url])
  await petr.isSettled()
  await petr.reload(false)
  await petr.isSettled()
  await petr.sync.removeServer(next.url, () => true, always)
  await petr.reload()
  expect(petr.offer()).toMatchObject({ added: [next.url], isKept: true })
})

describe('offer', () => {
  it('sends nothing to a server before the owner takes it', async () => {
    const { petr } = await openFamilyMovingToNext()
    await petr.addContact('Klient Petra')
    await petr.isSettled()
    expect(petr.offer()).toMatchObject({
      added: [next.url],
      removed: [old.url],
      changesMain: true
    })
    const used = petr.connections.filter((url) => url.startsWith(next.url))
    expect(used).toEqual([])
  })

  it('goes away on every device of a database that keeps its servers', async () => {
    const owner = createTestOwner()
    const { jana } = await openFamilyMovingToNext()
    const petr = await openSettled(owner)
    const phone = await openSettled(owner)
    await waitForOffer(petr, [next.url])
    await waitForOffer(phone, [next.url])
    await petr.settings.keep([next.url])
    await eventually(() => expect(phone.offer()?.isKept).toBe(true))
    await phone.reload()
    expect(phone.offer()?.isKept).toBe(true)

    await jana.sync.addServer(old.url, always)
    await eventually(() => expect(phone.offer()?.isKept).toBe(false))
  })
})

describe('taking', () => {
  const reopen = async (relay: Relay, isWithinQuota?: () => boolean) =>
    openTestRelay(portOf(relay), isWithinQuota)
  const waitForQuestion = (person: Person, unsynced: RelayUrl[]) =>
    eventually(() =>
      expect(person.settings.state.get().move?.unsynced).toEqual(unsynced)
    )

  it('moves every record and leaves the old server', async () => {
    const owner = createTestOwner()
    const { petr } = await openFamilyMovingToNext(owner)
    await petr.addContact('Klient Petra')
    await petr.settings.take([next.url])
    await waitForServers(petr, [next.url])
    await petr.isSettled()
    await old.stop()

    const phone = await openSettled(owner, next.url)
    expect(await phone.contacts()).toEqual(['Klient Petra'])
    expect(phone.urls()).toEqual([next.url])
  })

  it('waits for a new server that is down, also after a reload', async () => {
    const { petr } = await openFamilyMovingToNext()
    await next.stop()
    await petr.settings.take([next.url])
    await eventually(() =>
      expect(petr.sync.servers.get()[1]?.status.type).toBe('Disconnected')
    )
    expect(petr.urls()).toEqual([old.url, next.url])
    await petr.reload()
    expect(petr.settings.state.get().move?.servers).toEqual([next.url])
    next = await reopen(next)
    await waitForServers(petr, [next.url])
  })

  it('names a new server that is full and keeps the old one', async () => {
    const { petr } = await openFamilyMovingToNext()
    await petr.addContact('Klient Petra')
    await next.stop()
    next = await reopen(next, () => false)
    await petr.settings.take([next.url])
    await eventually(() =>
      expect(petr.sync.servers.get()[1]?.status).toMatchObject({
        error: { type: 'ProtocolQuotaError' }
      })
    )
    expect(petr.urls()).toEqual([old.url, next.url])
  })

  it('asks when an old server stops before the new one answers', async () => {
    const { petr } = await openFamilyMovingToNext()
    await next.stop()
    await petr.settings.take([next.url])
    await old.stop()
    await eventually(() =>
      expect(petr.sync.servers.get()[0].status.type).toBe('Disconnected')
    )
    next = await reopen(next)
    await waitForQuestion(petr, [old.url])
    expect(petr.urls()).toEqual([old.url, next.url])
    await petr.settings.continueMove()
    await waitForServers(petr, [next.url])
  })

  it('goes on by itself when the old server answers again', async () => {
    const { petr } = await openFamilyMovingToNext()
    await old.stop()
    await eventually(() =>
      expect(petr.sync.servers.get()[0].status.type).toBe('Disconnected')
    )
    await petr.settings.take([next.url])
    await waitForQuestion(petr, [old.url])
    old = await reopen(old)
    await waitForServers(petr, [next.url])
  })

  it('tells a device that knows only the old server', async () => {
    const owner = createTestOwner()
    const phone = await openSettled(owner)
    const { petr } = await openFamilyMovingToNext(owner)
    phone.sync.turnOff()
    await petr.settings.take([next.url])
    await waitForServers(petr, [next.url])
    await petr.addContact('Klient Petra')
    await petr.isSettled()

    phone.sync.turnOn()
    await waitForServers(phone, [next.url])
    await phone.isSettled()
    expect(await phone.contacts()).toEqual(['Klient Petra'])
  })

  it('keeps a server of its own unless the owner leaves it too', async () => {
    const own = await openTestRelay(await findFreePort())
    const { petr } = await openFamilyMovingToNext()
    await petr.sync.addServer(own.url, never)
    await petr.isSettled()
    expect(petr.offer()?.staying).toEqual([own.url])
    await petr.settings.take([next.url])
    await waitForServers(petr, [next.url, own.url])

    await petr.settings.take([next.url], [own.url])
    await waitForServers(petr, [next.url])
    await own.stop()
  })

  it('cancels a waiting move', async () => {
    const { petr } = await openFamilyMovingToNext()
    await next.stop()
    await petr.settings.take([next.url])
    expect(petr.urls()).toEqual([old.url, next.url])
    await petr.settings.keep([next.url])
    await waitForServers(petr, [old.url])
    expect(petr.offer()?.isKept).toBe(true)
    expect(petr.settings.state.get().move).toBeNull()
  })

  it('replaces a waiting move with newer settings', async () => {
    const third = await openTestRelay(await findFreePort())
    const { jana, petr } = await openFamilyMovingToNext()
    await petr.addContact('Klient Petra')
    await petr.isSettled()
    await jana.sync.addServer(old.url, always)
    await jana.isSettled()
    await next.stop()
    await waitForOffer(petr, [next.url, old.url])
    await petr.settings.take([next.url, old.url])
    await jana.settings.share([third.url])
    await waitForOffer(petr, [third.url])
    await petr.settings.take([third.url])
    await waitForQuestion(petr, [next.url])
    await petr.settings.continueMove()
    await waitForServers(petr, [third.url])
    await third.stop()
  })

  const openApart = async () => {
    const owner = createTestOwner()
    const third = await openTestRelay(await findFreePort())
    const [petr, phone] = [await openSettled(owner), await openSettled(owner)]
    await petr.settings.share([old.url])
    await eventually(() => expect(phone.settings.state.get().isUsed).toBe(true))
    return { petr, phone, third }
  }

  it('leaves out a server of a take cancelled while a device was away', async () => {
    const owner = createTestOwner()
    const phone = await openSettled(owner)
    const { petr } = await openFamilyMovingToNext(owner)
    await phone.isSettled()
    phone.sync.turnOff()
    await next.stop()
    await petr.settings.take([next.url])
    for (let index = 0; index < 40; index++) {
      const originalId = `long-${index}`
      await storeTogether(petr.evolu, [
        {
          table: 'contact',
          key: originalId,
          values: { originalId, name: 'x'.repeat(100_000) }
        }
      ])
    }
    await petr.settings.keep([next.url])
    await waitForServers(petr, [old.url])
    await petr.isSettled()
    phone.sync.turnOn()
    await eventually(async () =>
      expect(await phone.contacts()).toHaveLength(40)
    )
    await phone.addContact('Klient Petra')
    await phone.isSettled()
    await eventually(async () => expect(await petr.contacts()).toHaveLength(41))
    await petr.isSettled()
    for (const device of [petr, phone]) {
      expect(device.urls()).toEqual([old.url])
    }
  })

  it('ends with the later of two settings taken on two devices', async () => {
    const { petr, phone, third } = await openApart()
    petr.sync.turnOff()
    phone.sync.turnOff()
    await petr.settings.take([next.url])
    await phone.settings.take([third.url, next.url])
    petr.sync.turnOn()
    phone.sync.turnOn()
    for (const device of [petr, phone]) {
      await waitForServers(device, [third.url, next.url])
      await device.isSettled()
    }
    await third.stop()
  })

  it('repeats the later settings when the earlier ones finish after them', async () => {
    const { petr, phone, third } = await openApart()
    phone.sync.turnOff()
    await old.stop()
    await petr.settings.take([next.url])
    await waitForQuestion(petr, [old.url])
    petr.sync.turnOff()
    await phone.settings.take([third.url, old.url])
    old = await reopen(old)
    phone.sync.turnOn()
    await waitForServers(phone, [third.url, old.url])
    await old.stop()
    petr.sync.turnOn()
    await petr.settings.continueMove()
    await waitForServers(petr, [next.url])
    old = await reopen(old)
    await petr.sync.addServer(third.url, never)
    for (const device of [petr, phone]) {
      await eventually(() =>
        expect(device.urls().slice(0, 1)).toEqual([third.url])
      )
      await eventually(() => expect(device.urls()).toContain(old.url))
      await device.isSettled()
    }
    await third.stop()
  })

  it('asks again about a server the owner was not asked about', async () => {
    const own = await openTestRelay(await findFreePort())
    const { petr } = await openFamilyMovingToNext()
    await petr.sync.addServer(own.url, never)
    await petr.isSettled()
    await own.stop()
    await petr.settings.take([next.url])
    await waitForQuestion(petr, [own.url])
    await next.stop()
    await eventually(() =>
      expect(
        petr.sync.servers.get().filter(({ status }) => status.type === 'Synced')
      ).toHaveLength(1)
    )
    await petr.settings.continueMove()
    await old.stop()
    next = await reopen(next)
    await waitForQuestion(petr, [old.url, own.url])
    expect(petr.urls()[0]).toBe(old.url)
  })

  it('asks again when the same settings are taken after a cancel', async () => {
    const { petr } = await openFamilyMovingToNext()
    await old.stop()
    await petr.settings.take([next.url])
    await waitForQuestion(petr, [old.url])
    await next.stop()
    await eventually(() =>
      expect(petr.sync.servers.get()[1].status.type).toBe('Disconnected')
    )
    await petr.settings.continueMove()
    await petr.settings.keep([next.url])
    old = await reopen(old)
    next = await reopen(next)
    await waitForServers(petr, [old.url])
    await petr.isSettled()
    await old.stop()
    await petr.settings.take([next.url])
    await waitForQuestion(petr, [old.url])
    expect(petr.urls()).toEqual([old.url, next.url])
  })

  it.each(['share', 'keep'] as const)(
    'keeps a taken server when another device took it too before a %s',
    async (action) => {
      const { petr, phone, third } = await openApart()
      phone.sync.turnOff()
      await petr.settings.take([next.url, third.url])
      await waitForServers(petr, [next.url, third.url])
      await phone.settings.take([next.url, third.url])
      await petr.settings[action](
        action === 'share' ? [next.url, third.url] : [old.url]
      )
      phone.sync.turnOn()
      await phone.isSettled()
      await phone.addContact('Klient Petra')
      await phone.isSettled()
      await eventually(async () =>
        expect(await petr.contacts()).toEqual(['Klient Petra'])
      )
      for (const device of [petr, phone]) {
        expect(device.urls()).toEqual(
          expect.arrayContaining([next.url, third.url])
        )
      }
      await third.stop()
    }
  )

  it('removes the added server later when the main one is down at the cancel', async () => {
    const { petr } = await openFamilyMovingToNext()
    await next.stop()
    await old.stop()
    await eventually(() =>
      expect(petr.sync.servers.get()[0].status.type).toBe('Disconnected')
    )
    await petr.settings.take([next.url])
    await petr.settings.keep([next.url])
    expect(petr.urls()).toEqual([old.url, next.url])
    expect(petr.settings.state.get().leftovers).toEqual([next.url])
    old = await reopen(old)
    await waitForServers(petr, [old.url])
    expect(petr.settings.state.get().leftovers).toEqual([])
  })

  it('leaves no server of the earlier settings taken on another device', async () => {
    const { petr, phone, third } = await openApart()
    petr.sync.turnOff()
    phone.sync.turnOff()
    await petr.settings.take([next.url])
    await phone.settings.take([third.url])
    petr.sync.turnOn()
    phone.sync.turnOn()
    for (const device of [petr, phone]) {
      await waitForServers(device, [third.url])
    }
    await third.stop()
  })

  it('still uses the shared settings after a repeated take is cancelled', async () => {
    const jana = await openSettled()
    await jana.sync.addServer(next.url)
    await jana.isSettled()
    await jana.settings.share([old.url, next.url])
    await jana.sync.removeServer(next.url, () => true, never)
    await next.stop()
    await jana.settings.take([old.url, next.url])
    expect(jana.settings.state.get().move?.servers).toEqual([old.url, next.url])
    await jana.settings.keep([old.url, next.url])
    await waitForServers(jana, [old.url])
    expect(jana.settings.state.get().isUsed).toBe(true)
  })

  it('ends as cancelled when another device keeps its servers later', async () => {
    const { petr, phone, third } = await openApart()
    phone.sync.turnOff()
    await next.stop()
    await petr.settings.take([next.url])
    await phone.settings.keep([next.url])
    phone.sync.turnOn()
    for (const device of [petr, phone]) {
      await waitForServers(device, [old.url])
      expect(device.settings.state.get().move).toBeNull()
    }
    await third.stop()
  })
})

describe('start of an own database', () => {
  const start = (owner = createTestOwner()) =>
    openPerson(owner, old.url, 'started')
  const shareNext = async () => {
    const jana = await openSettled()
    await jana.sync.addServer(next.url)
    await jana.sync.chooseMainServer(next.url, () => true)
    await jana.settings.share([next.url])
    await jana.isSettled()
  }
  const isStarted = (person: Person) =>
    vi.waitFor(() => expect(person.settings.isStarting()).toBe(false), {
      timeout: 15_000
    })

  it('takes the shared settings without a question', async () => {
    await shareNext()
    const petr = await start()
    await petr.addContact('Klient Petra')
    await isStarted(petr)
    await waitForServers(petr, [next.url])
    await petr.isSettled()
    expect(petr.offer()).toBeNull()
    expect(await petr.contacts()).toEqual(['Klient Petra'])
  })

  it('keeps the entered server when nothing is shared', async () => {
    const petr = await start()
    await isStarted(petr)
    await petr.isSettled()
    expect(petr.urls()).toEqual([old.url])
    expect(await loadShared(petr.shared)).toEqual([])
    expect(petr.settings.state.get().isUsed).toBe(false)
  })

  it('keeps the servers of a database that existed before', async () => {
    const owner = createTestOwner()
    const notebook = await openSettled(owner)
    await notebook.addContact('Klient Petra')
    await notebook.isSettled()
    await shareNext()
    const phone = await start(owner)
    await isStarted(phone)
    await waitForOffer(phone, [next.url])
    expect(phone.urls()).toEqual([old.url])
    expect(await phone.contacts()).toEqual(['Klient Petra'])
  })

  it('finishes once the server answers, also after a reload', async () => {
    await shareNext()
    const port = await findFreePort()
    const entered = RelayUrl.orThrow(`ws://localhost:${port}/`)
    const petr = await openPerson(createTestOwner(), entered, 'started')
    await petr.addContact('Klient Petra')
    await petr.reload()
    expect(petr.settings.isStarting()).toBe(true)
    expect(petr.urls()).toEqual([entered])
    const gate = await openTestGate(old.url, port)
    await isStarted(petr)
    await waitForServers(petr, [next.url])
    expect(petr.offer()).toBeNull()
    gate.stop()
    expect(await petr.contacts()).toEqual(['Klient Petra'])
  })

  it('takes the settings of a server corrected while waiting', async () => {
    await shareNext()
    const refusing = await openTestRelay(
      await findFreePort(),
      () => true,
      (ownerId) => ownerId !== family.id
    )
    const petr = await openPerson(createTestOwner(), refusing.url, 'started')
    await petr.isSettled()
    petr.sync.turnOn(old.url)
    await waitForServers(petr, [next.url])
    expect(petr.offer()).toBeNull()
    await refusing.stop()
  })

  it('ends with the entered server when it refuses the shared settings', async () => {
    await old.stop()
    const isOwnerAllowed = vi.fn((ownerId: string) => ownerId !== family.id)
    old = await openTestRelay(portOf(old), () => true, isOwnerAllowed)
    const petr = await start()
    await petr.addContact('Klient Petra')
    await petr.isSettled()
    await eventually(() =>
      expect(isOwnerAllowed).toHaveBeenCalledWith(family.id, expect.anything())
    )
    expect(petr.settings.isStarting()).toBe(true)
    const { now } = Date
    const later = vi.spyOn(Date, 'now').mockImplementation(() => now() + 46_000)
    await isStarted(petr)
    later.mockRestore()
    expect(petr.urls()).toEqual([old.url])
  })
})

describe('a restore that found nothing', () => {
  const shareNext = async () => {
    const jana = await openSettled(undefined, next.url)
    await jana.settings.share([next.url])
    const messenger = await openSettled()
    await messenger.settings.share([next.url])
  }
  const restore = (owner = createTestOwner()) =>
    openPerson(owner, old.url, 'restored')
  const isEmpty = (person: Person) =>
    eventually(() => expect(person.sync.restore.get()).toBe('empty'))

  it('is offered the shared servers and moves to them', async () => {
    await shareNext()
    const petr = await restore()
    await isEmpty(petr)
    await waitForOffer(petr, [next.url])
    expect(petr.connections).not.toContain(next.url)
    expect(await petr.sync.startNew([next.url], [old.url])).toBe(true)
    expect(petr.sync.restore.get()).toBe('done')
    await waitForServers(petr, [next.url])
    await petr.isSettled()
    expect(petr.offer()).toBeNull()
  })

  it('knows that nobody shares only after the server answered', async () => {
    const port = await findFreePort()
    const entered = RelayUrl.orThrow(`ws://localhost:${port}/`)
    const petr = await openPerson(createTestOwner(), entered, 'restored')
    expect(petr.settings.state.get().isSharedKnown).toBe(false)
    const gate = await openTestGate(old.url, port)
    await eventually(() =>
      expect(petr.settings.state.get().isSharedKnown).toBe(true)
    )
    expect(petr.settings.state.get().shared).toEqual([])
    gate.stop()
  })

  it('is offered nothing and moves nowhere while it waits for its data', async () => {
    await shareNext()
    await old.stop()
    const isOwnerAllowed = (ownerId: string) => ownerId === family.id
    old = await openTestRelay(portOf(old), () => true, isOwnerAllowed)
    const petr = await restore()
    const messenger = await openPerson()
    await storeShared(messenger.shared, [next.url])
    await eventually(() =>
      expect(petr.settings.state.get().shared).toEqual([next.url])
    )
    expect(petr.sync.restore.get()).toBe('pending')
    expect(petr.offer()).toBeNull()
    await storeTogether(petr.evolu, [
      settingsUseChange('taking', { servers: [next.url] })
    ])
    await petr.settings.move()
    expect(petr.connections).not.toContain(next.url)
  })

  it('uses shared settings that name only the entered server', async () => {
    const jana = await openSettled()
    await jana.settings.share([old.url])
    const petr = await restore()
    await isEmpty(petr)
    await eventually(() =>
      expect(petr.settings.state.get().shared).toEqual([old.url])
    )
    await petr.sync.startNew([old.url])
    await petr.isSettled()
    await jana.settings.share([next.url])
    await waitForOffer(petr, [next.url])
    expect(petr.offer()?.removed).toEqual([old.url])
  })

  it('keeps the servers of data that arrived', async () => {
    const owner = createTestOwner()
    await shareNext()
    const phone = await restore(owner)
    await isEmpty(phone)
    const notebook = await openSettled(owner)
    await notebook.addContact('Klient Petra')
    await eventually(() => expect(phone.sync.restore.get()).toBe('done'))
    expect(await phone.sync.startNew([next.url])).toBe(false)
    expect(phone.urls()).toEqual([old.url])
    await waitForOffer(phone, [next.url])
  })

  it('takes nothing once another tab finished the restore', async () => {
    await shareNext()
    const petr = await restore()
    await isEmpty(petr)
    petr.forgetRestore()
    expect(await petr.sync.startNew([next.url])).toBe(false)
    expect(petr.sync.restore.get()).toBe('done')
    expect(petr.urls()).toEqual([old.url])
  })

  it('ends when another tab finishes it', async () => {
    const owner = createTestOwner()
    const petr = await restore(owner)
    await isEmpty(petr)
    petr.forgetRestore()
    window.dispatchEvent(
      Object.assign(new Event('storage'), {
        key: `faktorio_restored_${owner.id}`
      })
    )
    await eventually(() => expect(petr.sync.restore.get()).toBe('done'))
  })

  it('takes nothing when a record was written while the server was down', async () => {
    await shareNext()
    const petr = await restore()
    await isEmpty(petr)
    await waitForOffer(petr, [next.url])
    await old.stop()
    await petr.addContact('Klient Petra')
    expect(petr.sync.restore.get()).toBe('empty')
    expect(await petr.sync.startNew([next.url])).toBe(false)
    expect(petr.urls()).toEqual([old.url])
    expect(petr.settings.state.get().move).toBeNull()
  })
})

it('says after a minute that the main server is silent', async () => {
  const { petr } = await openFamilyMovingToNext()
  await petr.settings.keep([next.url])
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await old.stop()
  await vi.waitFor(() => {
    expect(petr.sync.status.get().type).not.toBe('Synced')
  })
  vi.advanceTimersByTime(59_000)
  expect(petr.settings.state.get().isMainSilent).toBe(false)
  vi.advanceTimersByTime(2_000)
  expect(petr.settings.state.get().isMainSilent).toBe(true)
  vi.useRealTimers()
  expect(petr.offer()).toMatchObject({ changesMain: true, isKept: true })
  old = await openTestRelay(portOf(old))
})

it('says that the main server is silent after the device was offline', async () => {
  const petr = await openSettled()
  vi.stubGlobal('navigator', { onLine: false })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await old.stop()
  await vi.waitFor(() =>
    expect(petr.sync.status.get().type).toBe('Disconnected')
  )
  vi.advanceTimersByTime(61_000)
  expect(petr.settings.state.get().isMainSilent).toBe(false)
  vi.stubGlobal('navigator', { onLine: true })
  window.dispatchEvent(new Event('online'))
  vi.advanceTimersByTime(61_000)
  expect(petr.settings.state.get().isMainSilent).toBe(true)
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.stubGlobal('window', new EventTarget())
  old = await openTestRelay(portOf(old))
})
