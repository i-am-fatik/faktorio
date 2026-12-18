import { useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { LocalDatabase } from '@/lib/local-db/localDatabases'
import { defaultRelay } from '@/lib/local-db/sync'

export const SyncSettings = ({
  sync,
  recoveryPhrase
}: Pick<LocalDatabase, 'sync' | 'recoveryPhrase'>) => {
  const relay = useSyncExternalStore(sync.relay.subscribe, sync.relay.get)
  const [address, setAddress] = useState(relay ?? defaultRelay)
  const [isPhraseShown, setIsPhraseShown] = useState(false)

  const turnOn = () => {
    try {
      sync.turnOn(address)
    } catch (error) {
      toast.error((error as Error).message)
    }
  }

  return (
    <div className="space-y-2 p-4 bg-surface-subtle rounded-lg border">
      <h3 className="text-xl">Synchronizace mezi zařízeními</h3>
      <p className="text-sm text-fg-subtle">
        Server dostává data jen zašifrovaná a nemůže je číst. Vidí číslo
        databáze, časy a velikost změn a IP adresy vašich zařízení.
      </p>
      <Label htmlFor="relay">Adresa synchronizačního serveru</Label>
      <div className="flex space-x-2">
        <Input
          id="relay"
          type="url"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder={defaultRelay}
          disabled={relay !== null}
        />
        {relay ? (
          <Button variant="outline" onClick={sync.turnOff}>
            Vypnout synchronizaci
          </Button>
        ) : (
          <Button onClick={turnOn} disabled={!address.trim()}>
            Zapnout synchronizaci
          </Button>
        )}
      </div>
      <p className="text-sm text-fg-subtle">
        Na dalším zařízení databázi přidáte její obnovovací frází. Kdo frázi
        zná, může všechna data číst i měnit. Bez ní se k datům na serveru
        nedostanete ani vy.
      </p>
      {isPhraseShown && (
        <p className="font-mono" data-testid="recovery-phrase">
          {recoveryPhrase}
        </p>
      )}
      <Button
        variant="outline"
        onClick={() => setIsPhraseShown(!isPhraseShown)}
      >
        {isPhraseShown ? 'Skrýt obnovovací frázi' : 'Zobrazit obnovovací frázi'}
      </Button>
    </div>
  )
}
