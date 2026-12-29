import type { RelayUrl } from '@evolu/common'
import { type FormEvent, useId, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import type { LocalDatabase } from '@/lib/local-db/localDatabases'
import { succeedsOrToasts } from '@/lib/succeedsOrToasts'

export const ShareServers = ({ sync }: Pick<LocalDatabase, 'sync'>) => {
  const id = useId()
  const { subscribe, get } = sync.settings.state
  const { number, isStarting, move, shared } = useSyncExternalStore(
    subscribe,
    get
  )
  const relay = useSyncExternalStore(sync.relay.subscribe, sync.relay.get)
  const servers = useSyncExternalStore(sync.servers.subscribe, sync.servers.get)
  const [choices, setChoices] = useState<Partial<Record<RelayUrl, boolean>>>({})
  const isChosen = (url: RelayUrl) =>
    choices[url] ?? (shared.length === 0 || shared.includes(url))
  const chosen = servers.map(({ url }) => url).filter(isChosen)

  const share = async (event: FormEvent) => {
    event.preventDefault()
    if (await succeedsOrToasts(() => sync.settings.share(chosen))) {
      setChoices({})
      toast.success('Servery se ostatním nabídnou po synchronizaci.')
    }
  }

  return number === null ? null : (
    <form onSubmit={share} className="space-y-2">
      <h3 className="font-medium">Společné servery</h3>
      <p className="text-sm text-fg-subtle">
        Ostatním se stejnou frází se vybrané servery nabídnou. Uvidí celé jejich
        adresy, vaše faktury ne.
      </p>
      {shared.length > 0 && (
        <p className="text-sm break-all">
          Teď se sdílí: {shared.join(', ')}. Novým sdílením je nahradíte.
        </p>
      )}
      {servers.map(({ url }) => (
        <div key={url} className="flex items-center gap-2">
          <Checkbox
            id={`${id}-${url}`}
            checked={isChosen(url)}
            onCheckedChange={(isChecked) =>
              setChoices((earlier) => ({
                ...earlier,
                [url]: isChecked === true
              }))
            }
          />
          <Label htmlFor={`${id}-${url}`} className="break-all">
            Sdílet {url}
          </Label>
        </div>
      ))}
      <Button
        type="submit"
        variant="outline"
        disabled={!relay || chosen.length === 0 || isStarting || !!move}
      >
        Sdílet servery
      </Button>
      <p className="text-sm text-fg-subtle">
        Číslo společného nastavení:{' '}
        <span
          className="font-mono break-all select-all"
          data-testid="shared-number"
        >
          {number}
        </span>
      </p>
    </form>
  )
}
