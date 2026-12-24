import { useSyncExternalStore } from 'react'
import { Redirect, useLocation } from 'wouter'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/link'
import { useDb } from '@/lib/local-db/DbContext'
import type { LocalDatabase } from '@/lib/local-db/localDatabases'
import { defaultRelay } from '@/lib/local-db/sync'
import { keepEntryToCorrect } from './RestoreDatabase'
import { SetupScreen } from './SetupScreen'

type Status = ReturnType<LocalDatabase['sync']['status']['get']>['type']

const waiting = { title: 'Obnovuji data', problem: undefined }
const outcomes = {
  Syncing: waiting,
  Synced: waiting,
  empty: {
    title: 'Server nic neměl',
    problem:
      'Fráze, heslo nebo server mohou být špatně, nebo se databáze nikdy nesynchronizovala.'
  },
  NoRelays: {
    title: 'Synchronizace je vypnutá',
    problem: 'Zapnete ji ve správě lokálních databází.'
  },
  Disconnected: {
    title: 'Server neodpovídá',
    problem:
      'Zkontrolujte připojení a adresu serveru. Data se stáhnou, jakmile odpoví.'
  },
  Error: {
    title: 'Synchronizace selhala',
    problem: 'Server odpověděl, ale data se nepodařilo stáhnout všechna.'
  }
} satisfies Record<Status | 'empty', { title: string; problem?: string }>

export const SyncStep = ({
  recoveryPhrase,
  sync
}: Pick<LocalDatabase, 'recoveryPhrase' | 'sync'>) => {
  const { discardIfEmpty, error } = useDb()
  const [, navigate] = useLocation()
  const restore = useSyncExternalStore(sync.restore.subscribe, sync.restore.get)
  const status = useSyncExternalStore(sync.status.subscribe, sync.status.get)

  const correct = async () => {
    const entry = {
      phrase: recoveryPhrase.words,
      relay: sync.relay.get() ?? defaultRelay
    }
    const result = await discardIfEmpty()
    if (result === 'discarded') {
      keepEntryToCorrect(entry)
      navigate('/start/restore', { replace: true })
    } else if (result === 'kept') {
      navigate('/invoices', { replace: true })
    }
  }

  if (restore === 'done') {
    return <Redirect to="/invoices" replace />
  }
  const { title, problem } =
    outcomes[restore === 'empty' ? 'empty' : status.type]
  return (
    <SetupScreen title={title} problem={error ?? problem}>
      {!problem && (
        <p aria-live="polite">Stahuji je ze synchronizačního serveru...</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant={problem ? 'default' : 'outline'} onClick={correct}>
          Opravit údaje
        </Button>
        <ButtonLink href="/invoices" variant="outline">
          {restore === 'empty'
            ? 'Pokračovat s prázdnou databází'
            : 'Pokračovat bez čekání'}
        </ButtonLink>
      </div>
    </SetupScreen>
  )
}
