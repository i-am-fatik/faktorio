import { useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { LocalDatabase } from '@/lib/local-db/localDatabases'

export const RecoveryPhrase = ({
  words,
  hasPassword,
  isSaved,
  confirmSaved,
  sync,
  onContinue
}: LocalDatabase['recoveryPhrase'] &
  Pick<LocalDatabase, 'sync'> & { onContinue?: () => void }) => {
  const isPhraseSaved = useSyncExternalStore(isSaved.subscribe, isSaved.get)
  const relay = useSyncExternalStore(sync.relay.subscribe, sync.relay.get)
  const [isRequested, setIsRequested] = useState(false)
  const isShown = isRequested || !isPhraseSaved

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(words)
      toast.success('Obnovovací fráze je ve schránce.')
    } catch {
      toast.error('Frázi se nepodařilo zkopírovat, opište ji.')
    }
  }

  return (
    <div className="space-y-2 p-4 bg-surface-subtle rounded-lg border">
      <h2 className="text-xl">Obnovovací fráze</h2>
      {!isPhraseSaved && (
        <p className="font-bold">
          Uložte si ji teď, nejlépe do správce hesel.{' '}
          {hasPassword
            ? 'Bez ní a bez hesla vám data nikdo neobnoví.'
            : 'Bez ní vám data nikdo neobnoví.'}
        </p>
      )}
      <p className="text-sm text-fg-subtle">
        {relay
          ? 'Přidáte s ní databázi na dalším zařízení a po ztrátě zařízení vrátíte data ze synchronizačního serveru.'
          : 'Databáze se nesynchronizuje, takže fráze obnoví jen to, co se dostalo na synchronizační server.'}{' '}
        {hasPassword
          ? 'Kdo ji zná i s heslem, může všechna data číst i měnit.'
          : 'Kdo ji zná, může všechna data číst i měnit.'}
      </p>
      {isShown && (
        <p className="font-mono" data-testid="recovery-phrase">
          {words}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {isShown && (
          <Button variant="outline" onClick={copy}>
            Zkopírovat frázi
          </Button>
        )}
        {isPhraseSaved ? (
          <Button
            variant="outline"
            onClick={() => setIsRequested(!isRequested)}
          >
            {isShown ? 'Skrýt obnovovací frázi' : 'Zobrazit obnovovací frázi'}
          </Button>
        ) : (
          <Button
            onClick={() => {
              confirmSaved()
              onContinue?.()
            }}
          >
            Frázi mám uloženou
          </Button>
        )}
        {onContinue && (
          <Button
            variant={isPhraseSaved ? 'default' : 'outline'}
            onClick={onContinue}
          >
            {isPhraseSaved ? 'Pokračovat' : 'Později'}
          </Button>
        )}
        {!relay && (
          <Button variant="outline" onClick={() => sync.turnOn()}>
            Synchronizovat se serverem
          </Button>
        )}
      </div>
    </div>
  )
}
