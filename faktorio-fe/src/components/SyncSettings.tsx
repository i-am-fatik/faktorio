import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { OwnerSyncStatus } from '@evolu/common/local-first'
import { type FormEvent, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { FullServerNotice } from '@/components/FullServerNotice'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { LocalDatabase } from '@/lib/local-db/localDatabases'
import { defaultRelay } from '@/lib/local-db/sync'
import { isServerFull } from '@/lib/local-db/useSyncStatus'

const stateLabels = {
  Synced: 'synchronizováno',
  Syncing: 'synchronizuji',
  Disconnected: 'nedostupný, nebo odmítá přístup',
  Error: 'synchronizace selhala',
  NoRelays: 'nepřipojeno'
}

const describeState = (status: OwnerSyncStatus) => {
  if (isServerFull(status)) {
    return 'plný, nepřijímá nové změny'
  }
  const reason = status.type === 'Error' ? ` (${status.error.type})` : ''
  return stateLabels[status.type] + reason
}

const formatTime = (time: number) =>
  new Date(time).toLocaleString('cs-CZ', {
    dateStyle: 'medium',
    timeStyle: 'short'
  })

const formatSpace = (bytes: number) => {
  const megabytes = bytes / 1024 / 1024
  return megabytes < 0.1
    ? 'méně než 0,1 MB'
    : `${megabytes.toLocaleString('cs-CZ', { maximumFractionDigits: 1 })} MB`
}

const succeeds = async (change: () => unknown) => {
  try {
    await change()
    return true
  } catch (error) {
    toast.error((error as Error).message)
    return false
  }
}

const ServerForm = ({
  label,
  action,
  initialAddress = '',
  onSubmit
}: {
  label: string
  action: string
  initialAddress?: string
  onSubmit: (address: string) => unknown
}) => {
  const [address, setAddress] = useState(initialAddress)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (await succeeds(() => onSubmit(address.trim()))) {
      setAddress(initialAddress)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-2">
      <Label htmlFor="server">{label}</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="server"
          type="url"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder="wss://"
          autoComplete="off"
          className="grow basis-60"
        />
        <Button type="submit" variant="outline" disabled={!address.trim()}>
          {action}
        </Button>
      </div>
    </form>
  )
}

const ServerStates = ({ sync }: Pick<LocalDatabase, 'sync'>) => {
  const servers = useSyncExternalStore(sync.servers.subscribe, sync.servers.get)
  const [main] = servers

  return (
    <ul className="divide-y">
      {servers.map(({ url, status, syncedAt }) => (
        <li key={url} className="block py-2">
          <p className="font-mono break-all">
            {url}
            {url === main.url && (
              <span className="ml-2 px-2 py-0.5 bg-info-subtle text-info-strong text-xs rounded-full">
                Hlavní
              </span>
            )}
          </p>
          <p className="text-sm text-fg-subtle">
            Stav: {describeState(status)}
            {syncedAt && `, poslední synchronizace ${formatTime(syncedAt)}`}
          </p>
        </li>
      ))}
    </ul>
  )
}

const UsedSpace = ({
  sync,
  databaseNumber
}: Pick<LocalDatabase, 'sync'> & { databaseNumber: string }) => {
  const servers = useSyncExternalStore(sync.servers.subscribe, sync.servers.get)
  const { data: usedSpace } = useQuery({
    queryKey: ['usedSpace', databaseNumber, servers],
    queryFn: sync.loadUsedSpace,
    placeholderData: keepPreviousData
  })
  return usedSpace === undefined ? null : (
    <p className="text-sm text-fg-subtle">
      Obsazené místo na každém serveru: {formatSpace(usedSpace)}
    </p>
  )
}

const ServerControls = ({ sync }: Pick<LocalDatabase, 'sync'>) => {
  const servers = useSyncExternalStore(sync.servers.subscribe, sync.servers.get)
  const [main] = servers

  const remove = (url: typeof main.url) =>
    succeeds(() =>
      sync.removeServer(url, (unsynced) => {
        const warning =
          unsynced.length > 0
            ? `Zařízení není synchronizované s ${unsynced.join(', ')}. Změny uložené jen tam se mohou ztratit. `
            : ''
        return confirm(
          `${warning}Odebrat server ${url}? Zašifrovaná data na něm zůstanou, dokud je nesmaže jeho provozovatel. Nechte ho běžet, dokud se nesynchronizují všechna vaše zařízení.`
        )
      })
    )

  const chooseMain = (url: typeof main.url) =>
    succeeds(() =>
      sync.chooseMainServer(url, () =>
        confirm(
          'Zařízení není synchronizované se všemi servery. Zařízení, které se o změně nedozví včas, může vystavit stejné číslo faktury. Změnit hlavní server přesto?'
        )
      )
    )

  return servers.length < 2 ? null : (
    <ul className="divide-y">
      {servers.map(({ url }) => (
        <li
          key={url}
          className="py-2 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="font-mono break-all">{url}</span>
          <div className="flex flex-wrap gap-2">
            {url !== main.url && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => chooseMain(url)}
              >
                Zvolit jako hlavní
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => remove(url)}>
              Odebrat
            </Button>
          </div>
        </li>
      ))}
    </ul>
  )
}

export const SyncSettings = ({
  sync,
  databaseNumber
}: Pick<LocalDatabase, 'sync'> & { databaseNumber: string }) => {
  const relay = useSyncExternalStore(sync.relay.subscribe, sync.relay.get)
  const servers = useSyncExternalStore(sync.servers.subscribe, sync.servers.get)
  const [main] = servers
  const isAnyFull = servers.some(({ status }) => isServerFull(status))
  const restore = useSyncExternalStore(sync.restore.subscribe, sync.restore.get)

  return (
    <div className="space-y-2 p-4 bg-surface-subtle rounded-lg border">
      <h2 className="text-xl">Synchronizace mezi zařízeními</h2>
      {restore === 'empty' && (
        <p className="font-bold">
          Server pro tuto frázi a heslo nic neměl. Heslo může být překlepnuté,
          nebo se databáze nikdy nesynchronizovala.
        </p>
      )}
      <FullServerNotice sync={sync} />
      <ServerStates sync={sync} />
      {relay && <UsedSpace sync={sync} databaseNumber={databaseNumber} />}
      <details open={!relay || isAnyFull}>
        <summary className="cursor-pointer py-1 font-medium">
          Nastavení synchronizace
        </summary>
        <div className="space-y-4 pt-2">
          <p className="text-sm text-fg-subtle">
            Server dostává data jen zašifrovaná a nemůže je číst. Vidí číslo
            databáze, časy a velikost změn a IP adresy vašich zařízení.
          </p>
          <p className="text-sm text-fg-subtle">
            Číslo databáze:{' '}
            <span
              className="font-mono break-all select-all"
              data-testid="database-number"
            >
              {databaseNumber}
            </span>
          </p>
          {main ? (
            <>
              <p className="text-sm text-fg-subtle">
                Servery v seznamu používají všechna vaše zařízení. Podle
                hlavního se pozná, jestli je zařízení synchronizované.
              </p>
              <ServerControls sync={sync} />
              <ServerForm
                label="Adresa dalšího serveru"
                action="Přidat server"
                onSubmit={sync.addServer}
              />
              {relay ? (
                <Button variant="outline" onClick={sync.turnOff}>
                  Vypnout synchronizaci
                </Button>
              ) : (
                <Button variant="outline" onClick={() => sync.turnOn(main.url)}>
                  Zapnout synchronizaci
                </Button>
              )}
            </>
          ) : (
            <ServerForm
              label="Adresa synchronizačního serveru"
              action="Zapnout synchronizaci"
              initialAddress={defaultRelay}
              onSubmit={sync.turnOn}
            />
          )}
        </div>
      </details>
    </div>
  )
}
