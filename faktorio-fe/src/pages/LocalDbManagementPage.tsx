import { useEffect, useState } from 'react'
import { DatabaseMenu } from '@/components/DatabaseMenu'
import { RecoveryPhrase } from '@/components/RecoveryPhrase'
import { SyncSettings } from '@/components/SyncSettings'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/link'
import { useAuth } from '@/lib/AuthContext'
import { useDb } from '@/lib/local-db/DbContext'
import { databaseTitle } from '@/lib/local-db/localUser'
import { useDatabaseNames } from '@/lib/local-db/useDatabaseNames'
import { SetupScreen } from './setup/SetupScreen'
import { StartChoices } from './setup/StartChoices'
import { useStoreAndOpen } from './setup/useStoreAndOpen'

export function LocalDbManagementPage() {
  const {
    activeDbName,
    localDatabase,
    clearActiveDatabase,
    error,
    forgetError
  } = useDb()
  const { hasServerAccount, logout } = useAuth()
  const { names, problem: listProblem, reload } = useDatabaseNames()
  const {
    problem: userProblem,
    setProblem: setUserProblem,
    storeAndOpen
  } = useStoreAndOpen('/invoices', {
    replace: false
  })
  const [openingError, setOpeningError] = useState(error)
  useEffect(forgetError, [forgetError])
  const problem = userProblem ?? openingError ?? listProblem

  const showRemaining = () => {
    setOpeningError(null)
    setUserProblem(undefined)
    return reload()
  }
  const close = () => {
    clearActiveDatabase()
    logout()
  }

  if (!names && !problem) {
    return <p>Načítám seznam...</p>
  }
  if (names?.length === 0 && !hasServerAccount) {
    return <StartChoices problem={problem} />
  }

  const closedNames = names?.filter((name) => name !== activeDbName) ?? []
  const isOnlyChoice = !activeDbName && closedNames.length === 1
  return (
    <SetupScreen title="Lokální databáze" problem={problem}>
      {hasServerAccount && (
        <p className="bg-warning-subtle border border-warning-line text-warning px-4 py-3 rounded">
          Jste přihlášeni pomocí standardního účtu. Pro použití lokální databáze
          se odhlaste.
        </p>
      )}

      {activeDbName && localDatabase && (
        <>
          <div className="flex items-center gap-2">
            <h2 className="min-w-0 grow break-words text-xl">
              Otevřená databáze: {databaseTitle(activeDbName)}
            </h2>
            <Button variant="outline" className="shrink-0" onClick={close}>
              Zavřít
            </Button>
            <DatabaseMenu name={activeDbName} onDeleted={showRemaining} />
          </div>
          <RecoveryPhrase
            {...localDatabase.recoveryPhrase}
            sync={localDatabase.sync}
          />
          <SyncSettings
            sync={localDatabase.sync}
            databaseNumber={localDatabase.user.id}
          />
          {closedNames.length > 0 && (
            <h2 className="text-xl">Další databáze</h2>
          )}
        </>
      )}

      <ul className="list-none divide-y">
        {closedNames.map((name) => (
          <li key={name} className="flex items-center gap-2 py-2">
            <span className="min-w-0 grow break-words">
              {databaseTitle(name)}
            </span>
            {!hasServerAccount && (
              <Button
                className="shrink-0"
                variant={isOnlyChoice ? 'default' : 'outline'}
                onClick={() => storeAndOpen(name)}
              >
                Otevřít
              </Button>
            )}
            <DatabaseMenu name={name} onDeleted={showRemaining} />
          </li>
        ))}
      </ul>

      {!hasServerAccount && (
        <ButtonLink href="/start" variant="outline">
          Přidat databázi
        </ButtonLink>
      )}
    </SetupScreen>
  )
}
