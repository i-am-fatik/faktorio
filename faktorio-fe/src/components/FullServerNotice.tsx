import { useSyncExternalStore } from 'react'
import { Link } from 'wouter'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import type { LocalDatabase } from '@/lib/local-db/localDatabases'
import { isServerFull } from '@/lib/local-db/useSyncStatus'

export const FullServerNotice = ({ sync }: Pick<LocalDatabase, 'sync'>) => {
  const servers = useSyncExternalStore(sync.servers.subscribe, sync.servers.get)
  const [main] = servers
  const synced = servers.filter(({ status }) => status.type === 'Synced')

  return servers
    .filter(({ status }) => isServerFull(status))
    .map(({ url }) => (
      <Alert key={url} className="mb-2 border-warning-line">
        <AlertTitle className="line-clamp-none break-all">
          Server {url} je plný
        </AlertTitle>
        <AlertDescription>
          <p>
            Nové změny na něj neodcházejí a změny z ostatních zařízení přes něj
            nemusí přijít. V tomto zařízení zůstávají uložené.
          </p>
          {synced.length > 0 && (
            <p className="break-all">
              Kam změny dál odcházejí: {synced.map(({ url }) => url).join(', ')}
              .
            </p>
          )}
          {url === main.url && (
            <p>
              Je to hlavní server, takže nová čísla faktur jsou prozatímní.{' '}
              <Link href="/local-dbs" className="underline">
                {servers.length > 1
                  ? 'Zvolte jiný hlavní server'
                  : 'Přidejte další server a zvolte ho jako hlavní'}
              </Link>
              .
            </p>
          )}
        </AlertDescription>
      </Alert>
    ))
}
