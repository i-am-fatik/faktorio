import type { RelayUrl } from '@evolu/common'
import { useId, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { focusPageHeading } from '@/components/PageHeading'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import type { LocalDatabase } from '@/lib/local-db/localDatabases'
import type { Offer } from '@/lib/local-db/sharedSettings'
import { describeState } from '@/lib/local-db/useSyncStatus'
import { succeedsOrToasts } from '@/lib/succeedsOrToasts'

type Sync = LocalDatabase['sync']

export const ServerNames = ({
  label,
  servers
}: {
  label: string
  servers: RelayUrl[]
}) =>
  servers.length === 0 ? null : (
    <p>
      {label} <span className="font-mono break-all">{servers.join(', ')}</span>
    </p>
  )

const answer = async (
  change: () => Promise<unknown>,
  confirmation?: string
) => {
  if (await succeedsOrToasts(change)) {
    if (!document.activeElement?.matches('input, textarea')) {
      focusPageHeading()
    }
    if (confirmation) {
      toast.success(confirmation)
    }
  }
}

export const StayingServers = ({
  servers,
  left,
  onChange
}: {
  servers: RelayUrl[]
  left: RelayUrl[]
  onChange: (left: RelayUrl[]) => void
}) => {
  const id = useId()
  return servers.map((url) => (
    <div key={url} className="flex items-center gap-2">
      <Checkbox
        id={`${id}-${url}`}
        checked={left.includes(url)}
        onCheckedChange={(isChecked) =>
          onChange(
            isChecked === true
              ? [...left, url]
              : left.filter((server) => server !== url)
          )
        }
      />
      <Label htmlFor={`${id}-${url}`} className="break-all">
        Odebrat i můj server {url}
      </Label>
    </div>
  ))
}

const SettingsOffer = ({
  sync,
  offer,
  silentMain
}: {
  sync: Sync
  offer: Offer
  silentMain?: RelayUrl
}) => {
  const [alsoLeft, setAlsoLeft] = useState<RelayUrl[]>([])
  const [isTaking, setIsTaking] = useState(false)

  const take = async () => {
    setIsTaking(true)
    await answer(() => sync.settings.take(offer.servers, alsoLeft))
    setIsTaking(false)
  }

  return (
    <Alert
      className={
        offer.isKept && !silentMain ? 'mb-2' : 'mb-2 border-warning-line'
      }
    >
      <AlertTitle className="line-clamp-none break-all">
        {silentMain
          ? `Hlavní server ${silentMain} neodpovídá a ostatní používají jiný`
          : offer.isKept
            ? 'Necháváte si své servery, ostatní používají jiné'
            : 'Ostatní s vaší frází používají jiné servery'}
      </AlertTitle>
      <AlertDescription>
        <ServerNames label="Nové servery:" servers={offer.added} />
        <ServerNames label="Odebrané servery:" servers={offer.removed} />
        {offer.changesMain && (
          <ServerNames
            label="Hlavní server:"
            servers={offer.servers.slice(0, 1)}
          />
        )}
        <p>
          Převezměte jen servery, které od ostatních čekáte. Data dostanou jen
          zašifrovaná.
        </p>
        {offer.removed.length + offer.staying.length > 0 && (
          <p>
            Na odebraném serveru zašifrovaná data zůstanou, dokud je nesmaže
            jeho provozovatel. Nechte ho běžet, dokud se nesynchronizují všechna
            vaše zařízení.
          </p>
        )}
        <StayingServers
          servers={offer.staying}
          left={alsoLeft}
          onChange={setAlsoLeft}
        />
        <div className="flex flex-wrap gap-2 pt-1">
          <Button size="sm" disabled={isTaking} onClick={take}>
            {isTaking ? 'Přebírám...' : 'Převzít nastavení'}
          </Button>
          {!offer.isKept && (
            <Button
              size="sm"
              variant="outline"
              disabled={isTaking}
              onClick={() =>
                answer(
                  () => sync.settings.keep(offer.servers),
                  'Necháváte si své servery.'
                )
              }
            >
              Nechat moje
            </Button>
          )}
        </div>
      </AlertDescription>
    </Alert>
  )
}

const WaitingMove = ({
  sync,
  servers: newServers,
  unsynced
}: {
  sync: Sync
  servers: RelayUrl[]
  unsynced: RelayUrl[]
}) => {
  const servers = useSyncExternalStore(sync.servers.subscribe, sync.servers.get)
  return (
    <Alert className="mb-2 border-warning-line">
      <AlertTitle className="line-clamp-none">
        {unsynced.length > 0
          ? 'Přechod na nové servery čeká na vás'
          : 'Přecházíte na nové servery'}
      </AlertTitle>
      <AlertDescription>
        {unsynced.length > 0 ? (
          <>
            <ServerNames label="Nesynchronizováno:" servers={unsynced} />
            <p>
              Změny uložené jen tam se mohou ztratit. Zařízení, které se o změně
              nedozví, může vystavit stejné číslo faktury.
            </p>
          </>
        ) : (
          <>
            <p>
              Dosavadní servery zůstávají, dokud se zařízení nesynchronizuje se
              všemi novými.
            </p>
            {servers
              .filter(({ url }) => newServers.includes(url))
              .map(({ url, status }) => (
                <p key={url}>
                  <span className="font-mono break-all">{url}</span>:{' '}
                  {describeState(status)}
                </p>
              ))}
          </>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          {unsynced.length > 0 && (
            <Button
              size="sm"
              onClick={() => answer(sync.settings.continueMove)}
            >
              Přejít i tak
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              answer(
                () => sync.settings.keep(newServers),
                'Přechod je zrušený.'
              )
            }
          >
            Zrušit přechod
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  )
}

export const SharedSettingsNotice = ({
  sync,
  showsKept = false
}: {
  sync: Sync
  showsKept?: boolean
}) => {
  const { subscribe, get } = sync.settings.state
  const { offer, move, isMainSilent, leftovers } = useSyncExternalStore(
    subscribe,
    get
  )
  const [main] = useSyncExternalStore(sync.servers.subscribe, sync.servers.get)
  const silentMain = isMainSilent && offer?.changesMain ? main?.url : undefined

  return (
    <>
      {move && <WaitingMove sync={sync} {...move} />}
      {leftovers.length > 0 && (
        <Alert className="mb-2">
          <AlertTitle className="line-clamp-none">
            Seznam serverů se ještě upraví
          </AlertTitle>
          <AlertDescription>
            <ServerNames
              label="Odebere se, až odpoví hlavní server:"
              servers={leftovers}
            />
          </AlertDescription>
        </Alert>
      )}
      {offer && (showsKept || !offer.isKept || silentMain) && (
        <SettingsOffer
          key={offer.servers.join()}
          sync={sync}
          offer={offer}
          silentMain={silentMain}
        />
      )}
    </>
  )
}
