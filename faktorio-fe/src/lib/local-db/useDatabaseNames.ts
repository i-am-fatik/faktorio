import { useCallback, useEffect, useState } from 'react'
import { listDatabases } from './localDatabases'
import { findFreeName } from './localUser'

export const useDatabaseNames = () => {
  const [names, setNames] = useState<string[]>()
  const [problem, setProblem] = useState<string>()

  const reload = useCallback(async () => {
    try {
      setNames(await listDatabases())
      setProblem(undefined)
    } catch (error) {
      console.error(error)
      setProblem(
        `Seznam databází se nepodařilo načíst: ${(error as Error).message}`
      )
    }
  }, [])
  useEffect(() => void reload(), [reload])

  return { names, problem, reload }
}

export const useNewDatabaseName = () => {
  const { names, problem } = useDatabaseNames()
  const [typedName, setTypedName] = useState<string>()
  const freeName = names || problem ? findFreeName(names ?? []) : ''
  return [typedName ?? freeName, setTypedName] as const
}
