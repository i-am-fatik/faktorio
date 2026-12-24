import { useLocation } from 'wouter'
import { RecoveryPhrase } from '@/components/RecoveryPhrase'
import type { LocalDatabase } from '@/lib/local-db/localDatabases'
import { SetupScreen } from './SetupScreen'

export const PhraseStep = ({
  recoveryPhrase,
  sync
}: Pick<LocalDatabase, 'recoveryPhrase' | 'sync'>) => {
  const [, navigate] = useLocation()
  return (
    <SetupScreen title="Databáze je připravená">
      <RecoveryPhrase
        {...recoveryPhrase}
        sync={sync}
        onContinue={() => navigate('/start/details')}
      />
    </SetupScreen>
  )
}
