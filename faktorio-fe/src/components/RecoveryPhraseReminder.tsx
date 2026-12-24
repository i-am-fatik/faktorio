import { useSyncExternalStore } from 'react'
import { Link, useLocation } from 'wouter'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { LocalDatabase } from '@/lib/local-db/localDatabases'

export const RecoveryPhraseReminder = ({
  isSaved,
  sync
}: Pick<LocalDatabase['recoveryPhrase'], 'isSaved'> &
  Pick<LocalDatabase, 'sync'>) => {
  const isPhraseSaved = useSyncExternalStore(isSaved.subscribe, isSaved.get)
  const relay = useSyncExternalStore(sync.relay.subscribe, sync.relay.get)
  const [location] = useLocation()
  const isPhraseOnPage = ['/local-dbs', '/start/phrase'].includes(location)
  return isPhraseSaved || isPhraseOnPage ? null : (
    <Alert className="mb-4">
      <AlertTitle>Uložte si obnovovací frázi</AlertTitle>
      <AlertDescription>
        <p>
          {relay
            ? 'Bez ní vám po ztrátě zařízení data nikdo neobnoví.'
            : 'Databáze se nesynchronizuje, takže fráze obnoví jen to, co se dostalo na synchronizační server.'}{' '}
          <Link href="/local-dbs" className="underline">
            Zobrazit frázi
          </Link>
        </p>
        {!relay && (
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => sync.turnOn()}
          >
            Synchronizovat se serverem
          </Button>
        )}
      </AlertDescription>
    </Alert>
  )
}
