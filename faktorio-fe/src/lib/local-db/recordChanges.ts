import { sqliteFalse, sqliteTrue } from '@evolu/common'
import { getTableColumns } from 'drizzle-orm'
import { userInvoicingDetailsTb } from 'faktorio-db/schema'
import { isEmpty, isEqual, omit, omitBy } from 'lodash-es'
import type { Row } from './evoluSchema'
import type { StoredTable } from './inMemoryDatabase'
import { defaultsOf } from './invoiceVersions'

const optionalDetails = Object.values(
  getTableColumns(userInvoicingDetailsTb)
).filter(({ notNull }) => !notNull)
const detailsBeforeFirstSave: Row = {
  ...Object.fromEntries(optionalDetails.map(({ name }) => [name, null])),
  ...defaultsOf(userInvoicingDetailsTb)
}

const emptyAsNull = (value: unknown) => (value === '' ? null : value)

export const changesForRecord = (
  table: StoredTable,
  row: Row | undefined,
  stored: Row | undefined
): Row => {
  if (!row) {
    return { isDeleted: sqliteTrue }
  }
  const isOwnDetails = table === 'user_invoicing_detail'
  const before = stored ?? (isOwnDetails ? detailsBeforeFirstSave : {})
  const changed = omit(
    omitBy(row, (value, column) =>
      isEqual(emptyAsNull(value), emptyAsNull(before[column]))
    ),
    'updated_at'
  )
  if (isEmpty(omit(changed, 'order'))) {
    return changed
  }
  return { ...(isOwnDetails ? changed : row), isDeleted: sqliteFalse }
}
