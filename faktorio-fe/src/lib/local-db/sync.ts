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
import { isEqual } from 'lodash-es'
import type { LocalEvolu } from './evoluSchema'
import {
  findNewestWrite,
  hasPostponedChanges,
  holdsNothing,
  numbersFirstWrittenAfter
} from './storedChanges'
import {
  hasListedServers,
  loadServers,
  removeStoredServer,
  storeMainServer,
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

export const connectToRelays = (
  evolu: LocalEvolu,
  urls: NonEmptyReadonlyArray<RelayUrl>
) =>
  evolu.useOwner(evolu.appOwner, {
    transports: mapArray(urls, (url) =>
      createOwnerWebSocketTransport({ url, ownerId: evolu.appOwner.id })
    )
  })

const findRelay = (
  { name, appOwner }: LocalEvolu,
  { syncState }: SyncStateDep,
  url: RelayUrl
) =>
  syncStateToRelaySyncStates(syncState.get(), name, appOwner.id).find(
    ({ transport }) => transport.label === url
  )

export const finishSync = (
  evolu: LocalEvolu,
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

type DeviceStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const beforeAllWrites = '00'.repeat(16)
export const rememberSharing = (
  ownerId: OwnerId,
  storage: DeviceStorage = localStorage
) => storage.setItem(lastSyncedWriteKey(ownerId), beforeAllWrites)

export const rememberRestored = (
  ownerId: OwnerId,
  storage: DeviceStorage = localStorage
) => storage.setItem(restoredKey(ownerId), 'true')

export const forgetSync = (ownerId: OwnerId) => {
  localStorage.removeItem(restoredKey(ownerId))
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
  storage: DeviceStorage = localStorage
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
  const addServer = async (address: string) => {
    const url = parseRelay(address)
    if (listServers().includes(url)) {
      throw new Error('Tento server už v seznamu je.')
    }
    await storeFirstServer()
    await storeServer(evolu, url)
  }
  const isSyncedWithAll = () =>
    servers.get().every(({ status }) => status.type === 'Synced')
  const chooseMainServer = async (
    url: RelayUrl,
    isRiskAccepted = () => false
  ) => {
    if (!isSyncedWithAll() && !isRiskAccepted()) {
      throw new Error(
        'Hlavní server změníte, až bude zařízení synchronizované se všemi servery v seznamu.'
      )
    }
    await storeMainServer(evolu, url)
  }
  const refuseRemoval = (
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
    isConfirmed = (unsynced: RelayUrl[]) => unsynced.length === 0
  ) => {
    refuseRemoval(url, listServers())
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
      refuseRemoval(url, await loadServers(evolu))
      await removeStoredServer(evolu, url)
    }
  }

  const isSynced = () => status.get().type === 'Synced'
  const isRestoring = () => storage.getItem(restoredKey(ownerId)) !== null
  const restore = createStore<'pending' | 'empty' | 'done'>(
    isRestoring() ? 'pending' : 'done'
  )
  const checkRestore = async () => {
    if (!isRestoring()) {
      return
    }
    if (await holdsNothing(evolu)) {
      restore.set('empty')
    } else {
      storage.removeItem(restoredKey(ownerId))
      restore.set('done')
    }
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
      numbersFirstWrittenAfter(
        TimestampBytes.orThrow(hexToBytes(lastSyncedWrite))
      ),
      { cache: false }
    )
  }

  const loadUsedSpace = async () =>
    getOrThrow(await evolu.loadOwnerUsage(evolu.appOwner))?.storedBytes ?? 0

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
      const urls = listServers()
      disconnect =
        relay.get() && isNonEmptyArray(urls)
          ? connectToRelays(evolu, urls)
          : constVoid
      disconnectEarlier()
      servers.set(describeServers())
    }
    const followOtherTabs = (event: StorageEvent) => {
      if (event.key === key) {
        relay.set(readRelay())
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
      if (isSynced() && restore.get() === 'done') {
        await storeFirstServer()
      }
    }
    reconnect()
    const stopFollowing = [
      relay.subscribe(reconnect),
      storedServers.subscribe(reconnect),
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
