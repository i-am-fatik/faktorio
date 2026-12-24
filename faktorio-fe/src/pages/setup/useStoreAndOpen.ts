import type { UserSelectType } from 'faktorio-db/schema'
import { useState } from 'react'
import { useLocation } from 'wouter'
import { useDb } from '@/lib/local-db/DbContext'
import {
  defaultUser,
  storeLocalAuthToken,
  userNotLoaded
} from '@/lib/local-db/localUser'

export const useStoreAndOpen = (nextPage: string, { replace = true } = {}) => {
  const { localUser, setLocalUser, setActiveDatabase } = useDb()
  const [, navigate] = useLocation()
  const [isStoring, setIsStoring] = useState(false)
  const [problem, setProblem] = useState<string>()

  const storeAndOpen = async (
    fileName: string,
    store?: (user: UserSelectType) => Promise<void>
  ) => {
    if (localUser === undefined) {
      setProblem(userNotLoaded)
      return
    }
    const user = localUser ?? defaultUser
    setProblem(undefined)
    setIsStoring(true)
    try {
      await store?.(user)
      setLocalUser(user)
      const isOpen = await setActiveDatabase(fileName, user)
      if (isOpen) {
        storeLocalAuthToken(user)
      }
      navigate(isOpen ? nextPage : '/local-dbs', {
        replace: replace || !isOpen
      })
    } catch (error) {
      console.error(error)
      setProblem((error as Error).message)
    } finally {
      setIsStoring(false)
    }
  }

  return { isStoring, problem, setProblem, storeAndOpen }
}
