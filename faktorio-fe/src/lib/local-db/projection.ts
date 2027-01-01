import { createQueryBuilder, sqliteTrue } from '@evolu/common'
import type { invoicesTb, UserSelectType } from 'faktorio-db/schema'
import { compact, difference, isEmpty, without, zipObject } from 'lodash-es'
import type { Database } from 'sql.js'
import { nextInvoiceNumber } from 'faktorio-api/src/routers/invoices/invoiceNumber'
import { evoluSchema, type LocalEvolu, type Row } from './evoluSchema'
import {
  prepareDatabase,
  readRowsToStore,
  select,
  type StoredTable,
  storedTables
} from './inMemoryDatabase'
import {
  applyChanges,
  changesForCopy,
  changesForKept,
  changesReplacingSeen,
  changesForInvoice,
  distinctVersions,
  type InvoiceVersion,
  loadInvoices,
  newInvoice,
  shownRows,
  type StoredInvoice
} from './invoiceVersions'
import { changesForRecord } from './recordChanges'
import {
  type Change,
  numberOfStoredWrites,
  refuseClockSetBack,
  storeTogether
} from './storedChanges'

const otherTables = without(storedTables, 'invoice')

const createQuery = createQueryBuilder(evoluSchema)
const loadRows = async (evolu: LocalEvolu, table: StoredTable) =>
  (await evolu.loadQuery(
    createQuery((db) =>
      db
        .selectFrom(table)
        .selectAll()
        .where('isDeleted', 'is not', sqliteTrue)
        .orderBy('createdAt')
    ),
    { cache: false }
  )) as unknown as Row[]

type SharedNumber = Pick<
  typeof invoicesTb.$inferSelect,
  | 'id'
  | 'number'
  | 'client_name'
  | 'total'
  | 'currency'
  | 'taxable_fulfillment_due'
>

export const openProjection = async (
  database: Database,
  evolu: LocalEvolu,
  user: Pick<UserSelectType, 'id' | 'email' | 'name'>
) => {
  const { fill, takeChangedRows, restoreUniqueIndexes } = prepareDatabase(
    database,
    user
  )
  let invoices = new Map<string, StoredInvoice>()
  let storedRows = new Map<string, Row | undefined>()
  let matchesStore = false
  const refillListeners = new Set<() => void>()

  const refill = async () => {
    matchesStore = false
    const [loadedInvoices, ...otherRows] = await Promise.all([
      loadInvoices(evolu),
      ...otherTables.map((table) => loadRows(evolu, table))
    ])
    fill({
      ...(zipObject(otherTables, otherRows) as Record<StoredTable, Row[]>),
      invoice: loadedInvoices.flatMap(shownRows)
    })
    invoices = new Map(
      loadedInvoices.map((invoice) => [invoice.originalId, invoice])
    )
    storedRows = new Map(
      readRowsToStore(database, otherTables).map(({ table, key, row }) => [
        `${table}:${key}`,
        row
      ])
    )
    matchesStore = true
    refillListeners.forEach((onRefilled) => onRefilled())
  }
  await refill()

  let lastOperation: Promise<unknown> = Promise.resolve()
  const runAfterEarlierOnes = <Answer>(operation: () => Promise<Answer>) => {
    const answer = lastOperation.then(operation)
    lastOperation = answer.catch(() => undefined)
    return answer
  }

  const write = <Answer>(operation: () => Promise<Answer>) =>
    runAfterEarlierOnes(async () => {
      if (!matchesStore) {
        await refill()
      }
      await refuseClockSetBack(evolu)
      matchesStore = false
      try {
        return await operation()
      } finally {
        if (!matchesStore) {
          await refill().catch(() => undefined)
        }
      }
    })

  const storedInvoice = (originalId: string) =>
    invoices.get(originalId) ?? newInvoice(originalId)

  const change = <Answer>(
    mutate: () => Promise<Answer>,
    seen?: StoredInvoice[]
  ) =>
    write(async () => {
      const seenInvoices = seen ?? [...invoices.values()]
      const answer = await mutate()
      const changedRows = takeChangedRows()
      const changedInvoices = compact(
        changedRows.map(({ key }) => invoices.get(key))
      )
      const areSeenLatest = isEmpty(difference(changedInvoices, seenInvoices))
      const changes = changedRows
        .map(({ table, key, row }) => ({
          table,
          key,
          values:
            table === 'invoice'
              ? changesForInvoice(row, {
                  stored: storedInvoice(key),
                  seen:
                    seenInvoices.find(({ originalId }) => originalId === key) ??
                    newInvoice(key)
                })
              : changesForRecord(table, row, storedRows.get(`${table}:${key}`))
        }))
        .filter(({ values }) => !isEmpty(values))
      await storeTogether(evolu, changes)
      for (const { table, key, values } of changes) {
        if (table === 'invoice') {
          invoices.set(key, applyChanges(storedInvoice(key), values))
        }
      }
      for (const { table, key, row } of changedRows) {
        storedRows.set(`${table}:${key}`, row)
      }
      matchesStore = areSeenLatest
      return answer
    })

  const resolveConflict = (seen: StoredInvoice, picked: InvoiceVersion) =>
    write(() =>
      storeTogether(evolu, [
        {
          table: 'invoice',
          key: seen.originalId,
          values: changesReplacingSeen(seen, picked)
        }
      ])
    )

  const takeBackDeletion = (seen: StoredInvoice, deleted: StoredInvoice) => {
    const seenWithDeletion = {
      ...seen,
      currentVersions: [
        ...seen.currentVersions,
        ...deleted.currentVersions.filter(({ isDeleted }) => isDeleted)
      ]
    }
    return write(() =>
      storeTogether(
        evolu,
        seen.currentVersions.map((version) => ({
          table: 'invoice',
          key: seen.originalId,
          values: changesReplacingSeen(seenWithDeletion, version)
        }))
      )
    )
  }

  const nextFreeNumber = (supplyDate: string) => {
    const [details] = select(
      database,
      'SELECT invoice_number_format FROM user_invoicing_detail'
    )
    return nextInvoiceNumber(
      details?.invoice_number_format as string | null | undefined,
      supplyDate,
      [...invoices.values()].flatMap(({ currentVersions }) =>
        currentVersions.map(({ document }) => String(document.number))
      )
    )
  }

  const findConflicts = () =>
    [...invoices.values()]
      .map((invoice) => ({
        ...invoice,
        distinctVersions: distinctVersions(invoice)
      }))
      .filter((invoice) => invoice.distinctVersions.length > 1)

  const findSharedNumbers = () =>
    select(
      database,
      `SELECT id, number, client_name, total, currency, taxable_fulfillment_due
       FROM invoice
       WHERE number IN (
         SELECT number FROM invoice GROUP BY number HAVING count(*) > 1
       ) ORDER BY number`
    ) as SharedNumber[]

  const renumber = (id: string, number: string) =>
    change(async () => {
      database.run('UPDATE invoice SET number = ? WHERE id = ?', [number, id])
    })

  const keepBothVersions = (
    seen: StoredInvoice,
    { kept, separated }: { kept: InvoiceVersion; separated: InvoiceVersion }
  ) =>
    write(() => {
      const copy = changesForCopy(
        separated,
        nextFreeNumber(String(separated.document.taxable_fulfillment_due))
      )
      const copyId = String(copy.originalId)
      const copies: Change[] = invoices.has(copyId)
        ? []
        : [{ table: 'invoice', key: copyId, values: copy }]
      return storeTogether(evolu, [
        ...copies,
        {
          table: 'invoice',
          key: seen.originalId,
          values: changesForKept(seen, kept, separated)
        }
      ])
    })

  const refresh = () => runAfterEarlierOnes(refill)

  const subscribe = (onRefilled: () => void) => {
    refillListeners.add(onRefilled)
    const ignoreStore = evolu.subscribeQuery(numberOfStoredWrites)(() => {
      refresh().catch(console.error)
    })
    void evolu.loadQuery(numberOfStoredWrites)
    return () => {
      refillListeners.delete(onRefilled)
      ignoreStore()
    }
  }

  const exportAndClose = () => {
    restoreUniqueIndexes()
    const file = database.export()
    database.close()
    return file
  }

  return {
    change,
    refresh,
    subscribe,
    storedInvoices: () => [...invoices.values()],
    findConflicts,
    findSharedNumbers,
    resolveConflict,
    takeBackDeletion,
    nextFreeNumber,
    keepBothVersions,
    renumber,
    exportAndClose
  }
}
