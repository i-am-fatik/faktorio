import {
  createQueryBuilder,
  RelayUrl,
  type SqliteBoolean,
  sqliteFalse,
  sqliteTrue
} from '@evolu/common'
import { compact } from 'lodash-es'
import { evoluSchema, type LocalEvolu } from './evoluSchema'
import { type Change, storeTogether } from './storedChanges'

const mainServerFirst = createQueryBuilder(evoluSchema)((db) =>
  db
    .selectFrom('sync_server as server')
    .leftJoin('main_sync_server as main', 'main.address', 'server.address')
    .select(['server.address', 'server.isDeleted'])
    .orderBy((eb) =>
      eb.or([
        eb('server.isDeleted', 'is', sqliteTrue),
        eb('main.address', 'is', null)
      ])
    )
    .orderBy('server.createdAt')
    .orderBy('server.id')
)

type ServerRow = { address: string | null; isDeleted: SqliteBoolean | null }

const isNotRemoved = ({ isDeleted }: ServerRow) => isDeleted !== sqliteTrue

const addressesIn = (rows: readonly ServerRow[]) => {
  const notRemoved = rows.filter(isNotRemoved)
  const oldestRemoved = rows.slice(0, 1)
  return compact(
    (notRemoved.length > 0 ? notRemoved : oldestRemoved).map(({ address }) =>
      RelayUrl.orNull(address ?? '')
    )
  )
}

const loadRows = (evolu: LocalEvolu) =>
  evolu.loadQuery(mainServerFirst, { cache: false })

export const loadServers = async (evolu: LocalEvolu) =>
  addressesIn(await loadRows(evolu))

export const hasListedServers = async (evolu: LocalEvolu) =>
  (await loadRows(evolu)).some(isNotRemoved)

export const subscribeToServers = (
  evolu: LocalEvolu,
  onChanged: (servers: RelayUrl[]) => void
) => {
  const unsubscribe = evolu.subscribeQuery(mainServerFirst)(() =>
    onChanged(addressesIn(evolu.getQueryRows(mainServerFirst)))
  )
  void evolu.loadQuery(mainServerFirst)
  return unsubscribe
}

const serverChange = (address: RelayUrl, isDeleted: SqliteBoolean): Change => ({
  table: 'sync_server',
  key: address,
  values: { address, isDeleted }
})
export const storeServer = (evolu: LocalEvolu, address: RelayUrl) =>
  storeTogether(evolu, [serverChange(address, sqliteFalse)])

export const removeStoredServer = (evolu: LocalEvolu, address: RelayUrl) =>
  storeTogether(evolu, [serverChange(address, sqliteTrue)])

export const storeMainServer = (evolu: LocalEvolu, address: RelayUrl) =>
  storeTogether(evolu, [
    { table: 'main_sync_server', key: 'main', values: { address } }
  ])
