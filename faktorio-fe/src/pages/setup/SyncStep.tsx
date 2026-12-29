import { useState, useSyncExternalStore } from 'react'
import { Redirect, useLocation } from 'wouter'
import { Button } from '@/components/ui/button'
import { ButtonLink } from '@/components/ui/link'
import { useDb } from '@/lib/local-db/DbContext'
import type { LocalDatabase } from '@/lib/local-db/localDatabases'
import { shortestPassword } from '@/lib/local-db/localUser'
import { defaultRelay } from '@/lib/local-db/sync'
import { keepEntryToCorrect } from './RestoreDatabase'
import { SetupScreen } from './SetupScreen'
import { StartUnderPhrase } from './StartUnderPhrase'

type Status = ReturnType<LocalDatabase['sync']['status']['get']>['type']
type Outcome = Status | 'empty' | 'emptyWithShortPassword'

const waiting = { title: 'Obnovuji data', problem: undefined }
const outcomes = {
  Syncing: waiting,
  Synced: waiting,
  empty: {
    title: 'Server nic neměl',
    problem:
      'Fráze, heslo nebo server mohou být špatně, nebo se databáze nikdy nesynchronizovala.'
  },
  emptyWithShortPassword: {
    title: 'Server nic neměl',
    problem: `Pod touto frází a heslem na serveru nic není. Novou databázi pod tímto heslem založit nejde, má méně než ${shortestPassword} znaků.`
  },
  NoRelays: {
    title: 'Synchronizace je vypnutá',
    problem: 'Zapnete ji na stránce Lokální databáze.'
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
} satisfies Record<Outcome, { title: string; problem?: string }>

export const SyncStep = ({
  recoveryPhrase,
  sync
}: Pick<LocalDatabase, 'recoveryPhrase' | 'sync'>) => {
  const { discardIfEmpty, error } = useDb()
  const [, navigate] = useLocation()
  const restore = useSyncExternalStore(sync.restore.subscribe, sync.restore.get)
  const status = useSyncExternalStore(sync.status.subscribe, sync.status.get)
  const [isConfirming, setIsConfirming] = useState(false)

  const emptyOutcome = sync.isPasswordShort ? 'emptyWithShortPassword' : 'empty'
  const outcome: Outcome = restore === 'empty' ? emptyOutcome : status.type
  const canStartNew = outcome === 'empty' && recoveryPhrase.hasPassword

  const correctEntry = async () => {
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

  if (isConfirming || canStartNew) {
    return (
      <StartUnderPhrase
        recoveryPhrase={recoveryPhrase}
        sync={sync}
        isConfirming={isConfirming}
        onConfirmingChange={setIsConfirming}
        onCorrectEntry={correctEntry}
      />
    )
  }
  if (restore === 'done') {
    return <Redirect to="/invoices" replace />
  }
  const { title, problem } = outcomes[outcome]
  return (
    <SetupScreen title={title} problem={error ?? problem}>
      {!problem && (
        <p aria-live="polite">Stahuji je ze synchronizačního serveru...</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant={problem ? 'default' : 'outline'}
          onClick={correctEntry}
        >
          Opravit údaje
        </Button>
        {outcome !== 'emptyWithShortPassword' && (
          <ButtonLink href="/invoices" variant="outline">
            {outcome === 'empty'
              ? 'Pokračovat s prázdnou databází'
              : 'Pokračovat bez čekání'}
          </ButtonLink>
        )}
      </div>
    </SetupScreen>
  )
}
