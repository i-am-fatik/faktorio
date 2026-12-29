import {
  bytesToHex,
  constVoid,
  createOwnerWebSocketTransport,
  createStore,
  getOrThrow,
  hexToBytes,
  isNonEmptyArray,
  mapArray,
  type NonEmptyReadonlyArray,
  type OwnerId,
  RelayUrl,
  RelayUrlFromString,
  type TimeDep,
  timestampToTimestampBytes
} from '@evolu/common'
import {
  type OwnerSyncStatus,
  relaySyncStateToStatus,
  type SyncStateDep,
  syncStateToRelaySyncStates,
  TimestampBytes
} from '@evolu/common/local-first'
import { isEqual, union, without } from 'lodash-es'
import type { LocalEvolu } from './evoluSchema'
import type { SharedEvolu } from './sharedSettings'
import { openSharedSettings, type Sharing } from './sharedSettingsSync'
import {
  findNewestWrite,
  hasPostponedChanges,
  holdsNothing,
  invoiceNumbersFirstWrittenAfter
} from './storedChanges'
import {
  hasListedServers,
  listedServer,
  loadServers,
  mainServer,
  removedServer,
  storeServer,
  subscribeToServers
} from './syncServers'

const parseRelay = (address: string) => {
  const url = RelayUrlFromString.fromUnknown(address)
  if (!url.ok) {
    throw new Error(
      'Adresa synchronizačního serveru není platná, má začínat wss://.'
    )
  }
  return url.value
}

export const defaultRelay: string = parseRelay(
  import.meta.env.VITE_SYNC_SERVER || 'wss://evolu.agora.gripe'
)

type SyncedEvolu = Pick<
  LocalEvolu,
  'name' | 'appOwner' | 'requestSync' | 'useOwner'
>

export const connectToRelays = (
  evolu: SyncedEvolu,
  urls: NonEmptyReadonlyArray<RelayUrl>
) =>
  evolu.useOwner(evolu.appOwner, {
    transports: mapArray(urls, (url) =>
      createOwnerWebSocketTransport({ url, ownerId: evolu.appOwner.id })
    )
  })

const findRelay = (
  { name, appOwner }: SyncedEvolu,
  { syncState }: SyncStateDep,
  url: RelayUrl
) =>
  syncStateToRelaySyncStates(syncState.get(), name, appOwner.id).find(
    ({ transport }) => transport.label === url
  )

export const finishSync = (
  evolu: SyncedEvolu,
  deps: SyncStateDep & TimeDep,
  url: RelayUrl,
  timeout: number
) =>
  new Promise<boolean>((resolve) => {
    const requestedAt = deps.time.now()
    const finish = (isSynced: boolean) => {
      stopWatching()
      clearTimeout(timer)
      resolve(isSynced)
    }
    const finishWhenAnswered = () => {
      const relay = findRelay(evolu, deps, url)
      if (relay?.transport.connection.type === 'Disconnected') {
        finish(false)
        return
      }
      if (
        relay &&
        relay.route.type !== 'Pending' &&
        relay.route.lastSentAt >= requestedAt
      ) {
        finish(relay.route.type === 'Complete')
      }
    }
    const timer = setTimeout(() => finish(false), timeout)
    const stopWatching = deps.syncState.subscribe(finishWhenAnswered)
    evolu.requestSync(evolu.appOwner.id)
    finishWhenAnswered()
  })

const relayKey = (ownerId: OwnerId) => `faktorio_relay_${ownerId}`
const lastSyncedWriteKey = (ownerId: OwnerId) =>
  `faktorio_last_synced_write_${ownerId}`
const syncTimesKey = (ownerId: OwnerId) => `faktorio_sync_times_${ownerId}`
const restoredKey = (ownerId: OwnerId) => `faktorio_restored_${ownerId}`
const startedKey = (ownerId: OwnerId) => `faktorio_started_${ownerId}`

type DeviceStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const beforeAllWrites = '00'.repeat(16)
export const rememberSharing = (
  ownerId: OwnerId,
  storage: DeviceStorage = localStorage
) => storage.setItem(lastSyncedWriteKey(ownerId), beforeAllWrites)

const restoredWithShortPassword = 'short password'
export const rememberRestored = (
  ownerId: OwnerId,
  isPasswordShort: boolean,
  storage: DeviceStorage = localStorage
) =>
  storage.setItem(
    restoredKey(ownerId),
    isPasswordShort ? restoredWithShortPassword : 'true'
  )

export const rememberStarted = (
  ownerId: OwnerId,
  storage: DeviceStorage = localStorage
) => storage.setItem(startedKey(ownerId), 'true')

export const forgetSync = (ownerId: OwnerId) => {
  localStorage.removeItem(restoredKey(ownerId))
  localStorage.removeItem(startedKey(ownerId))
  localStorage.removeItem(relayKey(ownerId))
  localStorage.removeItem(lastSyncedWriteKey(ownerId))
  localStorage.removeItem(syncTimesKey(ownerId))
}

export const rememberRelay = (
  ownerId: OwnerId,
  address: string,
  storage: DeviceStorage = localStorage
) => storage.setItem(relayKey(ownerId), parseRelay(address))

const handOverTimeout = 10_000

const notConnected: OwnerSyncStatus = { type: 'NoRelays' }

export const openSync = async (
  evolu: LocalEvolu,
  deps: SyncStateDep & TimeDep,
  storage: DeviceStorage = localStorage,
  shared: SharedEvolu | null = null
) => {
  const ownerId = evolu.appOwner.id
  const key = relayKey(ownerId)
  const readRelay = () => RelayUrl.orNull(storage.getItem(key) ?? '')
  const relay = createStore(readRelay())
  const storedServers = createStore(await loadServers(evolu), isEqual)
  const listServers = () => {
    const [stored, entered] = [storedServers.get(), relay.get()]
    return stored.length > 0 || !entered ? stored : [entered]
  }

  const statusOf = (url: RelayUrl) => {
    const state = findRelay(evolu, deps, url)
    return state ? relaySyncStateToStatus(state) : notConnected
  }
  const readSyncTimes = (): Record<string, number | undefined> =>
    JSON.parse(storage.getItem(syncTimesKey(ownerId)) ?? '{}')
  const describeServers = () => {
    const syncTimes = readSyncTimes()
    return listServers().map((url) => ({
      url,
      status: statusOf(url),
      syncedAt: findRelay(evolu, deps, url)?.route.completeAt ?? syncTimes[url]
    }))
  }
  const servers = createStore(describeServers(), isEqual)
  const status = {
    get: () => servers.get()[0]?.status ?? notConnected,
    subscribe: servers.subscribe
  }

  const turnOn = (address: string = listServers()[0] ?? defaultRelay) => {
    rememberRelay(ownerId, address, storage)
    relay.set(readRelay())
  }
  const turnOff = () => {
    storage.removeItem(key)
    relay.set(null)
  }

  const storeFirstServer = async () => {
    const [first = relay.get()] = await loadServers(evolu)
    if (first && !(await hasListedServers(evolu))) {
      await storeServer(evolu, first)
    }
  }
  const addServer = async (address: string, sharing?: Sharing) => {
    const url = parseRelay(address)
    if (listServers().includes(url)) {
      throw new Error('Tento server už v seznamu je.')
    }
    await storeFirstServer()
    await settings.storeOwnChange(
      [listedServer(url)],
      { applyTo: (servers) => union(servers, [url]) },
      sharing
    )
  }
  const isSyncedWithAll = () =>
    servers.get().every(({ status }) => status.type === 'Synced')
  const chooseMainServer = async (
    url: RelayUrl,
    isRiskAccepted = () => false,
    sharing?: Sharing
  ) => {
    if (!isSyncedWithAll() && !isRiskAccepted()) {
      throw new Error(
        'Hlavní server změníte, až bude zařízení synchronizované se všemi servery v seznamu.'
      )
    }
    await settings.storeOwnChange(
      [mainServer(url)],
      { applyTo: (servers) => union([url], servers) },
      sharing
    )
  }
  const assertRemovable = (
    url: RelayUrl,
    [main, ...others]: readonly RelayUrl[]
  ) => {
    if (others.length === 0) {
      throw new Error(
        'Poslední server odebrat nejde. Synchronizaci můžete vypnout.'
      )
    }
    if (url === main) {
      throw new Error('Nejdřív zvolte jiný hlavní server.')
    }
  }
  const removeServer = async (
    url: RelayUrl,
    isConfirmed = (unsynced: RelayUrl[]) => unsynced.length === 0,
    sharing?: Sharing
  ) => {
    assertRemovable(url, listServers())
    if (!isSynced()) {
      throw new Error(
        'Server odeberete, až bude zařízení synchronizované s hlavním serverem. Počkejte, nebo zvolte jiný hlavní server.'
      )
    }
    const unsynced = servers
      .get()
      .filter(({ status }) => status.type !== 'Synced')
      .map(({ url }) => url)
    if (isConfirmed(unsynced)) {
      const stored = await loadServers(evolu)
      assertRemovable(url, stored)
      await settings.storeOwnChange(
        [removedServer(url)],
        { applyTo: (servers) => without(servers, url), removed: url },
        sharing
      )
    }
  }

  const isSynced = () => status.get().type === 'Synced'
  const isRestoring = () => storage.getItem(restoredKey(ownerId)) !== null
  const restore = createStore<'pending' | 'empty' | 'done'>(
    isRestoring() ? 'pending' : 'done'
  )
  const isPasswordShort =
    storage.getItem(restoredKey(ownerId)) === restoredWithShortPassword
  const finishRestore = () => {
    storage.removeItem(restoredKey(ownerId))
    restore.set('done')
  }
  const checkRestore = async () => {
    const isEmpty = isRestoring() && (await holdsNothing(evolu))
    if (isEmpty && isRestoring()) {
      restore.set('empty')
    } else {
      finishRestore()
    }
  }
  const startNew = async (offered: RelayUrl[], alsoLeft: RelayUrl[] = []) => {
    const isStillEmpty = async () => {
      await checkRestore()
      return restore.get() === 'empty'
    }
    const isStarted =
      offered.length > 0
        ? await settings.take(offered, alsoLeft, isStillEmpty)
        : await isStillEmpty()
    finishRestore()
    return isStarted
  }
  const readLastSyncedWrite = () => storage.getItem(lastSyncedWriteKey(ownerId))
  const isShared = () => relay.get() !== null || readLastSyncedWrite() !== null
  const rememberLastSyncedWrite = async () => {
    if (!isSynced()) {
      return
    }
    if (readLastSyncedWrite() === null) {
      rememberSharing(ownerId, storage)
    }
    const newest = await findNewestWrite(evolu)
    if (newest && isSynced()) {
      storage.setItem(
        lastSyncedWriteKey(ownerId),
        bytesToHex(timestampToTimestampBytes(newest))
      )
    }
  }
  const findProvisionalNumbers = async () => {
    if (isSynced() || !isShared()) {
      return []
    }
    const lastSyncedWrite = readLastSyncedWrite() ?? beforeAllWrites
    return evolu.loadQuery(
      invoiceNumbersFirstWrittenAfter(
        TimestampBytes.orThrow(hexToBytes(lastSyncedWrite))
      ),
      { cache: false }
    )
  }

  const loadUsedSpace = async () =>
    getOrThrow(await evolu.loadOwnerUsage(evolu.appOwner))?.storedBytes ?? 0

  const leavingServers = createStore<readonly RelayUrl[]>([])
  const settings = await openSharedSettings({
    evolu,
    shared,
    relay,
    storedServers,
    servers,
    restore,
    leavingServers,
    listServers,
    storeFirstServer,
    isConnected: (synced, url) =>
      findRelay(synced, deps, url)?.transport.connection.type === 'Open',
    isSharedSynced: () =>
      shared !== null &&
      listServers().some((url) => {
        const state = findRelay(shared, deps, url)
        return state && relaySyncStateToStatus(state).type === 'Synced'
      }),
    finishSync: (synced, url) => finishSync(synced, deps, url, handOverTimeout),
    startMark: {
      isSet: () => storage.getItem(startedKey(ownerId)) !== null,
      clear: () => storage.removeItem(startedKey(ownerId))
    }
  })

  const isStillMain = async (main: RelayUrl) =>
    ((await loadServers(evolu))[0] ?? main) === main
  const bringUpToDate = async () => {
    const [main] = listServers()
    return (
      !isShared() ||
      (relay.get() !== null &&
        (await finishSync(evolu, deps, main, handOverTimeout)) &&
        (await isStillMain(main)) &&
        !(await hasPostponedChanges(evolu)))
    )
  }

  const start = () => {
    let disconnect = constVoid
    const reconnect = () => {
      const disconnectEarlier = disconnect
      const urls = union(listServers(), leavingServers.get())
      if (relay.get() && isNonEmptyArray(urls)) {
        const disconnectOwn = connectToRelays(evolu, urls)
        const disconnectShared = shared
          ? connectToRelays(shared, urls)
          : constVoid
        disconnect = () => {
          disconnectOwn()
          disconnectShared()
        }
      } else {
        disconnect = constVoid
      }
      disconnectEarlier()
      servers.set(describeServers())
    }
    const followOtherTabs = (event: StorageEvent) => {
      if (event.key === key) {
        relay.set(readRelay())
      } else if (event.key === restoredKey(ownerId)) {
        checkRestore().catch(console.error)
      }
    }
    const followSync = async () => {
      const described = describeServers()
      servers.set(described)
      storage.setItem(
        syncTimesKey(ownerId),
        JSON.stringify(
          Object.fromEntries(
            described.map(({ url, syncedAt }) => [url, syncedAt])
          )
        )
      )
      await rememberLastSyncedWrite()
      if (described.some(({ status }) => status.type === 'Synced')) {
        await checkRestore()
      }
      settings.learnShared().catch(console.error)
      await settings.finishStart()
      if (isSynced() && restore.get() === 'done' && !settings.isStarting()) {
        await storeFirstServer()
      }
      await settings.move()
    }
    reconnect()
    const stopFollowing = [
      relay.subscribe(reconnect),
      storedServers.subscribe(reconnect),
      leavingServers.subscribe(reconnect),
      settings.start(),
      subscribeToServers(evolu, storedServers.set),
      deps.syncState.subscribe(() => {
        followSync().catch(console.error)
      })
    ]
    window.addEventListener('storage', followOtherTabs)
    return () => {
      window.removeEventListener('storage', followOtherTabs)
      stopFollowing.forEach((stop) => stop())
      disconnect()
    }
  }

  return {
    relay,
    servers,
    status,
    restore,
    startNew,
    isPasswordShort,
    settings,
    findProvisionalNumbers,
    loadUsedSpace,
    turnOn,
    turnOff,
    addServer,
    chooseMainServer,
    removeServer,
    bringUpToDate,
    start
  }
}
