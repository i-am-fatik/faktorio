import { constVoid } from '@evolu/common'
import { useSyncExternalStore } from 'react'
import { useDb } from './DbContext'

const noStatus = () => null
const notSyncing = { get: noStatus, subscribe: () => constVoid }

export const useSyncStatus = () => {
  const { localDatabase } = useDb()
  const { subscribe, get } = localDatabase?.sync.status ?? notSyncing
  return useSyncExternalStore(subscribe, get, noStatus)
}
