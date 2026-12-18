import {
  createIdFromString,
  createQueryBuilder,
  ownerIdToOwnerIdBytes,
  timestampBytesToTimestamp
} from '@evolu/common'
import {
  defaultTimestampMaxDrift,
  maxMutationSize
} from '@evolu/common/local-first'
import { evoluSchema, type LocalEvolu, type Row } from './evoluSchema'
import type { StoredTable } from './inMemoryDatabase'

const createQuery = createQueryBuilder(evoluSchema)

export const newestWrites = ({ appOwner }: LocalEvolu) =>
  createQuery((db) =>
    db
      .selectFrom('evolu_history')
      .select('timestamp')
      .where('ownerId', '=', ownerIdToOwnerIdBytes(appOwner.id))
      .orderBy('timestamp', 'desc')
      .limit(1)
  )

export const findNewestWrite = async (evolu: LocalEvolu) => {
  const [newest] = await evolu.loadQuery(newestWrites(evolu), { cache: false })
  return newest && timestampBytesToTimestamp(newest.timestamp)
}

export const refuseClockSetBack = async (evolu: LocalEvolu) => {
  const { millis = 0 } = (await findNewestWrite(evolu)) ?? {}
  if (millis > Date.now() + defaultTimestampMaxDrift) {
    throw new Error(
      `Změnu nelze uložit, hodiny zařízení ukazují dřívější čas než poslední uložená změna (${new Date(millis).toLocaleString('cs')}).`
    )
  }
}

export type Change = { table: StoredTable; key: string; values: Row }

export const storeTogether = async (evolu: LocalEvolu, changes: Change[]) => {
  const mutations = changes.map(({ table, key, values }) => ({
    table,
    values: {
      ...values,
      id: evoluSchema[table].id.orThrow(createIdFromString(`${table}:${key}`))
    }
  }))
  for (const { table, values } of mutations) {
    if (evolu.getMutationSize(table, values) > maxMutationSize) {
      throw new Error('Změnu nelze uložit, jeden ze záznamů je příliš velký.')
    }
  }
  await Promise.all(
    mutations.map(
      ({ table, values }) =>
        new Promise<void>((onSuccess, onError) => {
          evolu.upsert(table, values, { onSuccess, onError })
        })
    )
  )
}
