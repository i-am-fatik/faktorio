import { castArray } from 'lodash-es'
import { useState } from 'react'
import { toast } from 'sonner'
import { useDb } from './DbContext'
import type { LocalDatabase } from './localDatabases'

type Invoice = { id: string }

const findObstacle = (
  { findConflicts, findSharedNumbers }: LocalDatabase,
  loaded: Invoice | Invoice[]
) => {
  const ids = castArray(loaded).map(({ id }) => id)
  const isList = Array.isArray(loaded)
  if (ids.some((id) => !id)) {
    return 'Tato faktura už neexistuje.'
  }
  const conflict = findConflicts().find(
    ({ originalId }) => isList || ids.includes(originalId)
  )
  if (conflict) {
    const [shown] = conflict.distinctVersions
    return `Faktura ${shown.document.number} má víc různých verzí. Nejdřív vyberte platnou.`
  }
  const shared = findSharedNumbers().find(({ id }) => ids.includes(id))
  return (
    shared &&
    `Číslo ${shared.number} má víc faktur. Nejdřív jednu z nich přečíslujte.`
  )
}

const unsyncedWarning =
  'Toto zařízení není synchronizované. Stejné číslo faktury už může být použité na jiném vašem zařízení. Chcete přesto pokračovat?'

export const useHandOver = () => {
  const { localDatabase } = useDb()
  const [isChecking, setIsChecking] = useState(false)

  const loadForHandOver = async <Loaded extends Invoice | Invoice[]>(
    load: () => Promise<Loaded>
  ) => {
    if (!localDatabase) {
      return load()
    }
    setIsChecking(true)
    try {
      const isUpToDate = await localDatabase.sync.bringUpToDate()
      await localDatabase.refresh()
      const loaded = await load()
      const obstacle = findObstacle(localDatabase, loaded)
      if (obstacle) {
        toast.error(obstacle)
        window.scrollTo({ top: 0, behavior: 'smooth' })
        return null
      }
      return isUpToDate || window.confirm(unsyncedWarning) ? loaded : null
    } finally {
      setIsChecking(false)
    }
  }

  return { loadForHandOver, isChecking }
}
