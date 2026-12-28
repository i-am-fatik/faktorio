import { constVoid } from '@evolu/common'
import type { OwnerSyncStatus } from '@evolu/common/local-first'
import { useSyncExternalStore } from 'react'
import { useDb } from './DbContext'

const noStatus = () => null
const notSyncing = { get: noStatus, subscribe: () => constVoid }

export const isServerFull = (status: OwnerSyncStatus) =>
  status.type === 'Error' && status.error.type === 'ProtocolQuotaError'

const stateLabels = {
  Synced: 'synchronizováno',
  Syncing: 'synchronizuji',
  Disconnected: 'nedostupný, nebo odmítá přístup',
  Error: 'synchronizace selhala',
  NoRelays: 'nepřipojeno'
}

export const describeState = (status: OwnerSyncStatus) => {
  if (isServerFull(status)) {
    return 'plný, nepřijímá nové změny'
  }
  const reason = status.type === 'Error' ? ` (${status.error.type})` : ''
  return stateLabels[status.type] + reason
}

export const useSyncStatus = () => {
  const { localDatabase } = useDb()
  const { subscribe, get } = localDatabase?.sync.status ?? notSyncing
  return useSyncExternalStore(subscribe, get, noStatus)
}
