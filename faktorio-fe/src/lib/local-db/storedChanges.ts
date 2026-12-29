import {
  createIdFromString,
  createQueryBuilder,
  ownerIdToOwnerIdBytes,
  type TimestampBytes,
  timestampBytesToTimestamp
} from '@evolu/common'
import {
  defaultTimestampMaxDrift,
  maxMutationSize
} from '@evolu/common/local-first'
import { evoluSchema, type LocalEvolu, type Row } from './evoluSchema'

const createQuery = createQueryBuilder(evoluSchema)

export const numberOfStoredWrites = createQuery((db) =>
  db
    .selectFrom('evolu_history')
    .select(({ fn }) => fn.countAll<number>().as('count'))
)

export const invoiceNumbersFirstWrittenAfter = (timestamp: TimestampBytes) =>
  createQuery((db) =>
    db
      .selectFrom('evolu_history as number')
      .innerJoin('evolu_history as original', (join) =>
        join
          .onRef('original.ownerId', '=', 'number.ownerId')
          .onRef('original.table', '=', 'number.table')
          .onRef('original.id', '=', 'number.id')
      )
      .where('number.table', '=', 'invoice')
      .where('number.column', '=', 'number')
      .where('original.column', '=', 'originalId')
      .groupBy(['original.value', 'number.value'])
      .having(({ fn }) => fn.min('number.timestamp'), '>', timestamp)
      .select(['original.value as id', 'number.value as number'])
  )

const newestWrite = ({ appOwner }: LocalEvolu) =>
  createQuery((db) =>
    db
      .selectFrom('evolu_history')
      .select('timestamp')
      .where('ownerId', '=', ownerIdToOwnerIdBytes(appOwner.id))
      .orderBy('timestamp', 'desc')
      .limit(1)
  )

export const findNewestWrite = async (evolu: LocalEvolu) => {
  const [newest] = await evolu.loadQuery(newestWrite(evolu), { cache: false })
  return newest && timestampBytesToTimestamp(newest.timestamp)
}

const postponedChanges = ({ appOwner }: LocalEvolu) =>
  createQuery((db) =>
    db
      .selectFrom('evolu_message_quarantine')
      .select('timestamp')
      .where('ownerId', '=', ownerIdToOwnerIdBytes(appOwner.id))
      .limit(1)
  )

export const hasPostponedChanges = async (evolu: LocalEvolu) =>
  (await evolu.loadQuery(postponedChanges(evolu), { cache: false })).length > 0

export const holdsNothing = async (evolu: LocalEvolu) =>
  (await findNewestWrite(evolu)) === undefined &&
  !(await hasPostponedChanges(evolu))

export const refuseClockSetBack = async (evolu: LocalEvolu) => {
  const { millis = 0 } = (await findNewestWrite(evolu)) ?? {}
  if (millis > Date.now() + defaultTimestampMaxDrift) {
    throw new Error(
      `Změnu nelze uložit, hodiny zařízení ukazují dřívější čas než poslední uložená změna (${new Date(millis).toLocaleString('cs')}).`
    )
  }
}

export type Change = {
  table: keyof typeof evoluSchema
  key: string
  values: Row
}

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
        new Promise<void>((onSuccess, reject) => {
          const onError = (error: unknown) => {
            console.error(error)
            reject(
              new Error(
                'Změnu se nepodařilo uložit. Uvolněte v zařízení místo, nebo zavřete všechny karty s Faktoriem, a zkuste to znovu.'
              )
            )
          }
          evolu.upsert(table, values, { onSuccess, onError })
        })
    )
  )
}
