import type { UserSelectType } from 'faktorio-db/schema'
import { isNil, omit } from 'lodash-es'
import type { Database, SqlValue } from 'sql.js'
import { invoicingTables, type Row } from './evoluSchema'

export type StoredTable = keyof typeof invoicingTables

const keyColumns: Record<StoredTable, string> = {
  contact: 'id',
  user_bank_account: 'id',
  user_invoicing_detail: 'user_id',
  invoice: 'id',
  received_invoice: 'id',
  invoice_template: 'name'
}
export const storedTables = Object.keys(keyColumns) as StoredTable[]

export const select = (
  database: Database,
  sql: string,
  params: SqlValue[] = []
) => {
  const statement = database.prepare(sql, params)
  const rows: Row[] = []
  while (statement.step()) {
    rows.push(statement.getAsObject())
  }
  statement.free()
  return rows
}

const itemsOf = ({ originalId, items }: Row): Row[] =>
  JSON.parse(String(items ?? '[]')).map((item: Row) => ({
    ...item,
    invoice_id: originalId
  }))

const insertRowsSkippingIncomplete = (
  database: Database,
  table: string,
  rows: Row[]
) => {
  const columns = select(database, 'SELECT name FROM pragma_table_info(?)', [
    table
  ]).map(({ name }) => String(name))
  for (const row of rows) {
    const filled = columns.filter((column) => !isNil(row[column]))
    database.run(
      `INSERT OR IGNORE INTO "${table}" (${filled.map((name) => `"${name}"`)})
       VALUES (${filled.map(() => '?')})`,
      filled.map((column) => row[column])
    )
  }
}

const tablesThatCanReceiveDuplicates = [
  'contact',
  'invoice',
  'received_invoice'
]
const itemIdsPerFill = 1_000_000

type UniqueIndex = {
  name: string
  table: string
  columns: string[]
  sql: string
}

const findUniqueIndexes = (database: Database): UniqueIndex[] =>
  select(
    database,
    `SELECT name, tbl_name, sql FROM sqlite_master
     WHERE type = 'index' AND sql LIKE 'CREATE UNIQUE%'
       AND tbl_name IN (${tablesThatCanReceiveDuplicates.map(() => '?')})`,
    tablesThatCanReceiveDuplicates
  ).map(({ name, tbl_name, sql }) => ({
    name: String(name),
    table: String(tbl_name),
    columns: select(database, 'SELECT name FROM pragma_index_info(?)', [
      name
    ]).map((column) => String(column.name)),
    sql: String(sql)
  }))

const refuseNewDuplicates = (
  database: Database,
  { name, table, columns }: UniqueIndex
) => {
  const valuesIn = (row: string) =>
    `(${columns.map((column) => `${row}."${column}"`)})`
  const refuse = (event: string, condition: string) =>
    database.run(
      `CREATE TEMP TRIGGER "${name}_${event}"
       BEFORE ${event} ON main."${table}"
       WHEN ${condition} AND EXISTS (
         SELECT 1 FROM main."${table}" AS other
         WHERE other.id <> NEW.id AND ${valuesIn('other')} = ${valuesIn('NEW')}
       )
       BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: ${columns
         .map((column) => `${table}.${column}`)
         .join(', ')}'); END`
    )
  refuse('INSERT', 'TRUE')
  refuse('UPDATE', `${valuesIn('NEW')} IS NOT ${valuesIn('OLD')}`)
}

const trackChangedRows = (database: Database) => {
  const track = (source: string, keyColumn: string, storedIn: StoredTable) => {
    for (const [event, rowAliases] of [
      ['INSERT', ['NEW']],
      ['UPDATE', ['OLD', 'NEW']],
      ['DELETE', ['OLD']]
    ] as const) {
      const inserts = rowAliases.map(
        (row) =>
          `INSERT INTO changed_row VALUES ('${storedIn}', ${row}."${keyColumn}");`
      )
      database.run(
        `CREATE TEMP TRIGGER "track_${source}_${event}"
         AFTER ${event} ON main."${source}" BEGIN ${inserts.join(' ')} END`
      )
    }
  }
  for (const table of storedTables) {
    track(table, keyColumns[table], table)
  }
  track('invoice_item', 'invoice_id', 'invoice')
}

const readRowToStore = (
  database: Database,
  table: StoredTable,
  key: string
): Row | undefined => {
  const [row] = select(
    database,
    `SELECT * FROM "${table}" WHERE "${keyColumns[table]}" = ?`,
    [key]
  )
  if (!row) {
    return undefined
  }
  const values = {
    ...omit(row, ['id', 'user_id']),
    originalId: row.id ?? null
  }
  if (table !== 'invoice') {
    return values
  }
  const items = select(
    database,
    'SELECT * FROM invoice_item WHERE invoice_id = ? ORDER BY "order"',
    [key]
  ).map((item) => omit(item, ['id', 'invoice_id']))
  return { ...values, items: JSON.stringify(items) }
}

export const readRowsToStore = (database: Database, tables: StoredTable[]) =>
  tables.flatMap((table) =>
    select(
      database,
      `SELECT "${keyColumns[table]}" AS key FROM "${table}" ORDER BY rowid`
    )
      .map(({ key }) => String(key))
      .map((key) => ({ table, key, row: readRowToStore(database, table, key) }))
  )

const forgetDeletedDefaultAccount = (database: Database) =>
  database.run(
    `CREATE TEMP TRIGGER forget_deleted_default_account
     BEFORE DELETE ON main.user_bank_account BEGIN
       UPDATE user_invoicing_detail SET default_bank_account_id = NULL
       WHERE default_bank_account_id = OLD.id;
     END`
  )

const dropTriggers = (database: Database) => {
  for (const { name } of select(
    database,
    "SELECT name FROM temp.sqlite_master WHERE type = 'trigger'"
  )) {
    database.run(`DROP TRIGGER temp."${name}"`)
  }
}

const takeIbanFromDefaultAccount = (database: Database) =>
  database.run(
    `UPDATE user_invoicing_detail
     SET (default_bank_account_id, iban, swift_bic) = (
       SELECT id, iban, swift_bic FROM user_bank_account
       ORDER BY id IS default_bank_account_id DESC, "order" LIMIT 1
     )
     WHERE default_bank_account_id IS NOT NULL
       OR EXISTS (SELECT 1 FROM user_bank_account)`
  )

export const prepareDatabase = (
  database: Database,
  user: Pick<UserSelectType, 'id' | 'email' | 'name'>
) => {
  const uniqueIndexes = findUniqueIndexes(database)
  for (const { name } of uniqueIndexes) {
    database.run(`DROP INDEX "${name}"`)
  }
  insertRowsSkippingIncomplete(database, 'users', [user])
  database.run('CREATE TEMP TABLE changed_row (table_name TEXT, key TEXT)')

  let firstItemId = 1
  const replaceRows = (stored: Record<StoredTable, Row[]>) => {
    const items = stored.invoice
      .flatMap(itemsOf)
      .map((item, index) => ({ ...item, id: firstItemId + index }))
    firstItemId += itemIdsPerFill
    database.run('DELETE FROM invoice_item')
    insertRowsSkippingIncomplete(database, 'invoice_item', items)
    for (const table of storedTables) {
      database.run(`DELETE FROM "${table}"`)
      insertRowsSkippingIncomplete(
        database,
        table,
        stored[table].map((row) => ({
          ...row,
          id: row.originalId,
          user_id: user.id
        }))
      )
    }
  }

  const fill = (stored: Record<StoredTable, Row[]>) => {
    dropTriggers(database)
    database.run('PRAGMA foreign_keys = OFF')
    replaceRows(stored)
    takeIbanFromDefaultAccount(database)
    database.run('PRAGMA foreign_keys = ON')
    for (const unique of uniqueIndexes) {
      refuseNewDuplicates(database, unique)
    }
    trackChangedRows(database)
    forgetDeletedDefaultAccount(database)
    database.run('DELETE FROM changed_row')
  }

  const takeChangedRows = () => {
    const changed = select(
      database,
      'SELECT DISTINCT table_name, key FROM changed_row'
    ) as { table_name: StoredTable; key: string }[]
    database.run('DELETE FROM changed_row')
    return changed.map(({ table_name: table, key }) => ({
      table,
      key,
      row: readRowToStore(database, table, key)
    }))
  }

  const restoreUniqueIndexes = () => {
    for (const { name, sql } of uniqueIndexes) {
      try {
        database.run(sql)
      } catch (error) {
        console.warn(`${name} left out, the data have duplicates`, error)
      }
    }
  }

  return { fill, takeChangedRows, restoreUniqueIndexes }
}
