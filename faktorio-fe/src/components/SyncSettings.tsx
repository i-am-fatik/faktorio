import { useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { LocalDatabase } from '@/lib/local-db/localDatabases'
import { defaultRelay } from '@/lib/local-db/sync'

export const SyncSettings = ({ sync }: Pick<LocalDatabase, 'sync'>) => {
  const relay = useSyncExternalStore(sync.relay.subscribe, sync.relay.get)
  const [address, setAddress] = useState(relay ?? defaultRelay)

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
        Na dalším zařízení databázi přidáte její obnovovací frází.
      </p>
    </div>
  )
}
