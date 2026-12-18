import { useSyncExternalStore } from 'react'
import { Link, useLocation } from 'wouter'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import type { LocalDatabase } from '@/lib/local-db/localDatabases'

export const RecoveryPhraseReminder = ({
  isSaved
}: Pick<LocalDatabase['recoveryPhrase'], 'isSaved'>) => {
  const isPhraseSaved = useSyncExternalStore(isSaved.subscribe, isSaved.get)
  const [location] = useLocation()
  return isPhraseSaved || location === '/local-dbs' ? null : (
    <Alert className="mb-4">
      <AlertTitle>Uložte si obnovovací frázi</AlertTitle>
      <AlertDescription>
        <p>
          Bez ní vám po ztrátě zařízení data nikdo neobnoví.{' '}
          <Link href="/local-dbs" className="underline">
            Zobrazit frázi
          </Link>
        </p>
      </AlertDescription>
    </Alert>
  )
}
