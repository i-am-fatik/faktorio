import {
  bytesToHex,
  constVoid,
  createOwnerWebSocketTransport,
  createStore,
  hexToBytes,
  type OwnerId,
  RelayUrl,
  RelayUrlFromString,
  type TimeDep,
  timestampToTimestampBytes
} from '@evolu/common'
import {
  type SyncStateDep,
  syncStateToOwnerSyncStatus,
  syncStateToRelaySyncStates,
  TimestampBytes
} from '@evolu/common/local-first'
import type { LocalEvolu } from './evoluSchema'
import {
  findNewestWrite,
  hasPostponedChanges,
  numbersFirstWrittenAfter
} from './storedChanges'

export const defaultRelay = 'wss://evolu.agora.gripe'

export const connectToRelay = (evolu: LocalEvolu, url: RelayUrl) =>
  evolu.useOwner(evolu.appOwner, {
    transports: [
      createOwnerWebSocketTransport({ url, ownerId: evolu.appOwner.id })
    ]
  })

export const finishSync = (
  { name, appOwner, requestSync }: LocalEvolu,
  { syncState, time }: SyncStateDep & TimeDep,
  timeout: number
) =>
  new Promise<boolean>((resolve) => {
    const requestedAt = time.now()
    const finish = (isSynced: boolean) => {
      stopWatching()
      clearTimeout(timer)
      resolve(isSynced)
    }
    const finishWhenAnswered = () => {
      const relays = syncStateToRelaySyncStates(
        syncState.get(),
        name,
        appOwner.id
      )
      if (
        relays.some(
          ({ transport }) => transport.connection.type === 'Disconnected'
        )
      ) {
        finish(false)
        return
      }
      const isAnswered = ({ route }: (typeof relays)[number]) =>
        route.type !== 'Pending' && route.lastSentAt >= requestedAt
      if (relays.length > 0 && relays.every(isAnswered)) {
        finish(relays.every(({ route }) => route.type === 'Complete'))
      }
    }
    const timer = setTimeout(() => finish(false), timeout)
    const stopWatching = syncState.subscribe(finishWhenAnswered)
    requestSync(appOwner.id)
    finishWhenAnswered()
  })

const relayKey = (ownerId: OwnerId) => `faktorio_relay_${ownerId}`
const lastSyncedWriteKey = (ownerId: OwnerId) =>
  `faktorio_last_synced_write_${ownerId}`

const beforeAllWrites = '00'.repeat(16)
export const rememberSharing = (ownerId: OwnerId) =>
  localStorage.setItem(lastSyncedWriteKey(ownerId), beforeAllWrites)

export const forgetSync = (ownerId: OwnerId) => {
  localStorage.removeItem(relayKey(ownerId))
  localStorage.removeItem(lastSyncedWriteKey(ownerId))
}

export const rememberRelay = (ownerId: OwnerId, address: string) => {
  const url = RelayUrlFromString.fromUnknown(address)
  if (!url.ok) {
    throw new Error(
      'Adresa synchronizačního serveru není platná, má začínat wss://.'
    )
  }
  localStorage.setItem(relayKey(ownerId), url.value)
}

const handOverTimeout = 10_000

export const openSync = (evolu: LocalEvolu, deps: SyncStateDep & TimeDep) => {
  const { syncState } = deps
  const ownerId = evolu.appOwner.id
  const key = relayKey(ownerId)
  const readRelay = () => RelayUrl.orNull(localStorage.getItem(key) ?? '')
  const relay = createStore(readRelay())

  const status = {
    get: () => syncStateToOwnerSyncStatus(syncState.get(), evolu.name, ownerId),
    subscribe: syncState.subscribe
  }

  const turnOn = (address: string) => {
    rememberRelay(ownerId, address)
    relay.set(readRelay())
  }
  const turnOff = () => {
    localStorage.removeItem(key)
    relay.set(null)
  }

  const isSynced = () => status.get().type === 'Synced'
  const readLastSyncedWrite = () =>
    localStorage.getItem(lastSyncedWriteKey(ownerId))
  const isShared = () => relay.get() !== null || readLastSyncedWrite() !== null
  const rememberLastSyncedWrite = async () => {
    if (!isSynced()) {
      return
    }
    if (readLastSyncedWrite() === null) {
      rememberSharing(ownerId)
    }
    const newest = await findNewestWrite(evolu)
    if (newest && isSynced()) {
      localStorage.setItem(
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

  const bringUpToDate = async () =>
    !isShared() ||
    (relay.get() !== null &&
      (await finishSync(evolu, deps, handOverTimeout)) &&
      !(await hasPostponedChanges(evolu)))

  const start = () => {
    let disconnect = constVoid
    const reconnect = () => {
      disconnect()
      const url = relay.get()
      disconnect = url ? connectToRelay(evolu, url) : constVoid
    }
    const followOtherTabs = (event: StorageEvent) => {
      if (event.key === key) {
        relay.set(readRelay())
      }
    }
    reconnect()
    const ignoreRelay = relay.subscribe(reconnect)
    const ignoreStatus = status.subscribe(() => {
      rememberLastSyncedWrite().catch(console.error)
    })
    window.addEventListener('storage', followOtherTabs)
    return () => {
      window.removeEventListener('storage', followOtherTabs)
      ignoreRelay()
      ignoreStatus()
      disconnect()
    }
  }

  return {
    relay,
    status,
    findProvisionalNumbers,
    turnOn,
    turnOff,
    bringUpToDate,
    start
  }
}
