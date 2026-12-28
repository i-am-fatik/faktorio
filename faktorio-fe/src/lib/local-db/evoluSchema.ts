import {
  type AppOwnerEvolu,
  FiniteNumber,
  id,
  nullOr,
  String as EvoluString
} from '@evolu/common'
import { getTableColumns } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'
import {
  contactTb,
  invoicesTb,
  invoiceTemplatesTb,
  receivedInvoiceTb,
  userBankAccountsTb,
  userInvoicingDetailsTb
} from 'faktorio-db/schema'
import type { SqlValue } from 'sql.js'

const text = nullOr(EvoluString)
const number = nullOr(FiniteNumber)

type Columns<Table extends SQLiteTable> = Table['_']['columns']
type StoredColumns<Table extends SQLiteTable> = {
  [
    Key in keyof Columns<Table> as Exclude<
      Columns<Table>[Key]['_']['name'],
      'id' | 'user_id'
    >
  ]: Columns<Table>[Key]['_']['columnType'] extends `SQLiteText${string}`
    ? typeof text
    : typeof number
}

const columnsOf = <Table extends SQLiteTable>(table: Table) => ({
  originalId: text,
  ...(Object.fromEntries(
    Object.values(getTableColumns(table))
      .filter(({ name }) => name !== 'id' && name !== 'user_id')
      .map((column) => [
        column.name,
        column.getSQLType().startsWith('text') ? text : number
      ])
  ) as StoredColumns<Table>)
})

export const invoicingTables = {
  contact: { id: id('Contact'), ...columnsOf(contactTb) },
  user_bank_account: {
    id: id('UserBankAccount'),
    ...columnsOf(userBankAccountsTb)
  },
  user_invoicing_detail: {
    id: id('UserInvoicingDetail'),
    ...columnsOf(userInvoicingDetailsTb)
  },
  invoice: {
    id: id('Invoice'),
    ...columnsOf(invoicesTb),
    items: text,
    revision: text,
    basedOn: text,
    deletedState: text
  },
  received_invoice: {
    id: id('ReceivedInvoice'),
    ...columnsOf(receivedInvoiceTb)
  },
  invoice_template: {
    id: id('InvoiceTemplate'),
    ...columnsOf(invoiceTemplatesTb)
  }
}

export const evoluSchema = {
  ...invoicingTables,
  sync_server: { id: id('SyncServer'), address: text },
  main_sync_server: { id: id('MainSyncServer'), address: text },
  shared_settings_use: {
    id: id('SharedSettingsUse'),
    state: text,
    servers: text,
    leaving: text
  },
  _recovery_phrase: { id: id('RecoveryPhrase'), words: text }
}

export type LocalEvolu = AppOwnerEvolu<typeof evoluSchema>
export type Row = Record<string, SqlValue>
