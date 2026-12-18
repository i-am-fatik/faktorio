import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useLayoutEffect,
  ReactNode
} from 'react'
import { createId } from '@paralleldrive/cuid2'
import type { UserSelectType } from 'faktorio-db/schema'
import type { LocalDatabase } from './localDatabases'

interface DbContextType {
  activeDbName: string | null
  localDatabase: LocalDatabase | null
  localUser: UserSelectType | null
  isLoading: boolean
  error: string | null
  setActiveDatabase: (dbName: string) => Promise<boolean>
  clearActiveDatabase: () => void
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
  try {
    const userLocalStorageSchema = await loadUserLocalStorageSchema()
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

const leaveDatabase = (dbName: string) => {
  if (localStorage.getItem(LOCAL_STORAGE_ACTIVE_DB_KEY) === dbName) {
    localStorage.removeItem(LOCAL_STORAGE_ACTIVE_DB_KEY)
    localStorage.removeItem('auth_token')
    localStorage.removeItem('auth_user')
  }
  window.location.assign('/local-dbs')
}

export function DbProvider({ children }: DbProviderProps) {
  const [activeDbName, setActiveDbName] = useState<string | null>(null)
  const [localDatabase, setLocalDatabase] = useState<LocalDatabase | null>(null)
  const [localUser, setLocalUserState] = useState<UserSelectType | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
      .finally(() => setIsLoading(false))
  }, [])

  useLayoutEffect(
    () => localDatabase?.subscribeToDeletion(leaveDatabase),
    [localDatabase]
  )

  // Load a database by name
  const loadDatabase = async (
    dbName: string,
    user: UserSelectType
  ): Promise<boolean> => {
    setIsLoading(true)
    setError(null)

    try {
      const { openLocalDatabase } = await import('./localDatabases')
      setLocalDatabase(await openLocalDatabase(dbName, user))
      setActiveDbName(dbName)
      localStorage.setItem(LOCAL_STORAGE_ACTIVE_DB_KEY, dbName)
      return true
    } catch (err: any) {
      const errorMessage = `Chyba při načítání databáze: ${err.message || 'Neznámá chyba'}`
      setError(errorMessage)
      console.error(errorMessage, err)
      return false
    } finally {
      setIsLoading(false)
    }
  }

  // Set active database
  const setActiveDatabase = async (dbName: string): Promise<boolean> => {
    return localUser ? loadDatabase(dbName, localUser) : false
  }

  // Clear active database
  const clearActiveDatabase = async () => {
    if (!activeDbName) return

    setLocalDatabase(null)
    setActiveDbName(null)
    localStorage.removeItem(LOCAL_STORAGE_ACTIVE_DB_KEY)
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
    setActiveDatabase,
    clearActiveDatabase,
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
