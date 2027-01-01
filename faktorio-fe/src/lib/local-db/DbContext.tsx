import React, {
  createContext,
  useCallback,
  useContext,
  useState,
  useEffect,
  useLayoutEffect,
  ReactNode
} from 'react'
import { flushSync } from 'react-dom'
import { toast } from 'sonner'
import { createId } from '@paralleldrive/cuid2'
import type { UserSelectType } from 'faktorio-db/schema'
import type { createLocalRunLink } from '../createLocalCallerLink'
import type { LocalDatabase } from './localDatabases'

export type OpenDatabase = LocalDatabase & {
  link: ReturnType<typeof createLocalRunLink>
}

interface DbContextType {
  activeDbName: string | null
  localDatabase: OpenDatabase | null
  localUser: UserSelectType | null | undefined
  isLoading: boolean
  error: string | null
  forgetError: () => void
  setActiveDatabase: (dbName: string, user?: UserSelectType) => Promise<boolean>
  clearActiveDatabase: () => void
  discardIfEmpty: () => Promise<'discarded' | 'kept' | 'failed'>
  leaveDatabase: (dbName: string) => void
  setLocalUser: (user: UserSelectType) => void
  clearLocalUser: () => void
}

const DbContext = createContext<DbContextType | undefined>(undefined)

interface DbProviderProps {
  children: ReactNode
}

const loadUserLocalStorageSchema = async () => {
  const [{ userSelectSchema }, { default: z }] = await Promise.all([
    import('faktorio-api/src/zodDbSchemas'),
    import('zod/v4')
  ])
  return userSelectSchema.extend({
    createdAt: z.string(),
    updatedAt: z.string()
  })
}

const LOCAL_STORAGE_ACTIVE_DB_KEY = 'faktorio_active_db'
const LOCAL_STORAGE_USER_KEY = 'faktorio_local_user'

const loadStoredUser = async (): Promise<UserSelectType | null> => {
  const storedUserJson = localStorage.getItem(LOCAL_STORAGE_USER_KEY)
  if (!storedUserJson) {
    return null
  }
  const userLocalStorageSchema = await loadUserLocalStorageSchema()
  try {
    const user = userLocalStorageSchema.parse(JSON.parse(storedUserJson))
    return {
      ...user,
      createdAt: new Date(user.createdAt),
      updatedAt: new Date(user.updatedAt)
    }
  } catch (err) {
    console.error('Failed to parse local user data:', err)
    localStorage.removeItem(LOCAL_STORAGE_USER_KEY)
    return null
  }
}

const forgetLocalSession = () => {
  localStorage.removeItem(LOCAL_STORAGE_ACTIVE_DB_KEY)
  localStorage.removeItem('auth_token')
  localStorage.removeItem('auth_user')
}

const leaveDatabase = (dbName: string) => {
  if (localStorage.getItem(LOCAL_STORAGE_ACTIVE_DB_KEY) === dbName) {
    forgetLocalSession()
  }
  window.location.assign('/local-dbs')
}

export function DbProvider({ children }: DbProviderProps) {
  const [activeDbName, setActiveDbName] = useState<string | null>(null)
  const [localDatabase, setLocalDatabase] = useState<OpenDatabase | null>(null)
  const [localUser, setLocalUserState] = useState<UserSelectType | null>()
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const showOpeningError = (err: any) => {
    const errorMessage = `Chyba při načítání databáze: ${err.message || 'Neznámá chyba'}`
    setError(errorMessage)
    console.error(errorMessage, err)
  }

  // Initialize with previously active database and user (if any)
  useEffect(() => {
    const storedDbName = localStorage.getItem(LOCAL_STORAGE_ACTIVE_DB_KEY)
    setActiveDbName(storedDbName)
    setIsLoading(storedDbName !== null)
    loadStoredUser()
      .then(async (user) => {
        setLocalUserState(user)
        if (storedDbName && user) {
          await loadDatabase(storedDbName, user)
        }
      })
      .catch(showOpeningError)
      .finally(() => setIsLoading(false))
  }, [])

  useLayoutEffect(
    () => localDatabase?.subscribeToDeletion(leaveDatabase),
    [localDatabase]
  )
  useEffect(() => localDatabase?.sync.start(), [localDatabase])
  useEffect(() => {
    const dismissNotices = () => void toast.dismiss()
    if (localDatabase) {
      return dismissNotices
    }
  }, [localDatabase])

  // Load a database by name
  const loadDatabase = async (
    dbName: string,
    user: UserSelectType
  ): Promise<boolean> => {
    setIsLoading(true)
    setError(null)

    try {
      const [{ openLocalDatabase }, { createLocalRunLink }] = await Promise.all(
        [import('./localDatabases'), import('../createLocalCallerLink')]
      )
      const database = await openLocalDatabase(dbName, user)
      setLocalDatabase({ ...database, link: createLocalRunLink(database) })
      setActiveDbName(dbName)
      localStorage.setItem(LOCAL_STORAGE_ACTIVE_DB_KEY, dbName)
      return true
    } catch (err: any) {
      showOpeningError(err)
      return false
    } finally {
      setIsLoading(false)
    }
  }

  const forgetError = useCallback(() => setError(null), [])

  // Set active database
  const setActiveDatabase = async (
    dbName: string,
    user = localUser
  ): Promise<boolean> => {
    return user ? loadDatabase(dbName, user) : false
  }

  // Clear active database
  const clearActiveDatabase = async () => {
    if (!activeDbName) return

    setLocalDatabase(null)
    setActiveDbName(null)
    localStorage.removeItem(LOCAL_STORAGE_ACTIVE_DB_KEY)
  }

  const discardIfEmpty = async () => {
    if (!activeDbName) {
      return 'failed'
    }
    const { deleteIfEmpty } = await import('./localDatabases')
    flushSync(() => {
      setIsLoading(true)
      setLocalDatabase(null)
      setError(null)
    })
    let failure: string | undefined
    const isDeleted = await deleteIfEmpty(activeDbName).catch((err) => {
      console.error(err)
      failure = `Databázi se nepodařilo odebrat: ${err.message}`
      return false
    })
    if (isDeleted) {
      forgetLocalSession()
      setActiveDbName(null)
      setIsLoading(false)
      return 'discarded'
    }
    await setActiveDatabase(activeDbName)
    if (failure) {
      setError(failure)
      return 'failed'
    }
    return 'kept'
  }

  // Set local user with generated ID
  const setLocalUser = (userData: Omit<UserSelectType, 'id'>) => {
    const user: UserSelectType = {
      id: createId(), // Generate a unique ID using cuid2
      ...userData
    }
    setLocalUserState(user)
    localStorage.setItem(LOCAL_STORAGE_USER_KEY, JSON.stringify(user))
  }

  // Clear local user
  const clearLocalUser = () => {
    setLocalUserState(null)
    localStorage.removeItem(LOCAL_STORAGE_USER_KEY)
  }

  const value = {
    activeDbName,
    localDatabase,
    localUser,
    isLoading,
    error,
    forgetError,
    setActiveDatabase,
    clearActiveDatabase,
    discardIfEmpty,
    leaveDatabase,
    setLocalUser,
    clearLocalUser
  }

  return <DbContext.Provider value={value}>{children}</DbContext.Provider>
}

// Custom hook to use the DB context
export function useDb() {
  const context = useContext(DbContext)
  if (context === undefined) {
    throw new Error('useDb must be used within a DbProvider')
  }
  return context
}
