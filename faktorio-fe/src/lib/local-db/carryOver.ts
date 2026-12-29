import { sqliteFalse } from '@evolu/common'
import { last, partition } from 'lodash-es'
import type { Database } from 'sql.js'
import type { LocalEvolu } from './evoluSchema'
import { readRowsToStore, storedTables } from './inMemoryDatabase'
import { changesForInvoice, newInvoice } from './invoiceVersions'
import { storeTogether } from './storedChanges'

export const carryOver = async (
  oldDatabase: Database,
  evolu: LocalEvolu,
  oldUserId?: string
) => {
  const [invoicingDetails, records] = partition(
    readRowsToStore(oldDatabase, storedTables),
    ({ table }) => table === 'user_invoicing_detail'
  )
  const ownDetails =
    invoicingDetails.find(({ key }) => key === oldUserId) ??
    last(invoicingDetails)
  if (ownDetails) {
    records.push({ ...ownDetails, key: evolu.appOwner.id })
  }
  await storeTogether(
    evolu,
    records.map(({ table, key, row }) => ({
      table,
      key,
      values:
        table === 'invoice'
          ? changesForInvoice(row, {
              stored: newInvoice(key),
              seen: newInvoice(key)
            })
          : { ...row, isDeleted: sqliteFalse }
    }))
  )
}
