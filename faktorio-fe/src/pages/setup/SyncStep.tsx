import { useSyncExternalStore } from 'react'
import { Redirect, useLocation } from 'wouter'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/link'
import { useDb } from '@/lib/local-db/DbContext'
import type { LocalDatabase } from '@/lib/local-db/localDatabases'
import { defaultRelay } from '@/lib/local-db/sync'
import { correctEntry } from './RestoreDatabase'
import { SetupScreen } from './SetupScreen'

export const SyncStep = ({
  recoveryPhrase,
  sync
}: Pick<LocalDatabase, 'recoveryPhrase' | 'sync'>) => {
  const { discardIfEmpty } = useDb()
  const [, navigate] = useLocation()
  const restore = useSyncExternalStore(sync.restore.subscribe, sync.restore.get)
  const status = useSyncExternalStore(sync.status.subscribe, sync.status.get)

  const correct = async () => {
    const entry = {
      phrase: recoveryPhrase.words,
      relay: sync.relay.get() ?? defaultRelay
    }
    const isDiscarded = await discardIfEmpty()
    if (isDiscarded) {
      correctEntry(entry)
    }
    navigate(isDiscarded ? '/start/restore' : '/invoices', { replace: true })
  }

  if (restore === 'done') {
    return <Redirect to="/invoices" replace />
  }
  if (
    restore === 'pending' &&
    status.type !== 'Disconnected' &&
    status.type !== 'Error'
  ) {
    return (
      <SetupScreen title="Obnovuji data">
        <p aria-live="polite">Stahuji je ze synchronizačního serveru...</p>
      </SetupScreen>
    )
  }
  const isEmpty = restore === 'empty'
  return (
    <SetupScreen
      title={isEmpty ? 'Server nic neměl' : 'Server neodpovídá'}
      problem={
        isEmpty
          ? 'Fráze, heslo nebo server mohou být špatně, nebo se databáze nikdy nesynchronizovala.'
          : 'Zkontrolujte připojení a adresu serveru. Data se stáhnou, jakmile odpoví.'
      }
    >
      <div className="flex flex-wrap gap-2">
        <Button onClick={correct}>Opravit údaje</Button>
        <ButtonLink href="/invoices" variant="outline">
          {isEmpty ? 'Pokračovat s prázdnou databází' : 'Pokračovat bez dat'}
        </ButtonLink>
      </div>
    </SetupScreen>
  )
}
