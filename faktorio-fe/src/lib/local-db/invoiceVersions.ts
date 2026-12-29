import {
  createQueryBuilder,
  type IdBytes,
  idBytesToId,
  sqliteFalse,
  sqliteTrue,
  type TimestampBytes
} from '@evolu/common'
import { createId } from '@paralleldrive/cuid2'
import { getTableColumns } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'
import { invoiceItemsTb, invoicesTb } from 'faktorio-db/schema'
import {
  compact,
  findLast,
  groupBy,
  intersection,
  isEqual,
  omit,
  pick,
  pickBy,
  union,
  uniqWith
} from 'lodash-es'
import type { SqlValue } from 'sql.js'
import { evoluSchema, type LocalEvolu, type Row } from './evoluSchema'

export type InvoiceVersion = {
  revision: string
  isDeleted: boolean
  document: Row
}

export type StoredInvoice = {
  originalId: string
  currentVersions: InvoiceVersion[]
  state: Row
}

const stateColumns = [
  'paid_on',
  'paid_amount',
  'remaining_amount',
  'remaining_native_amount',
  'sent_at',
  'reminder_sent_at',
  'cancelled_at',
  'published_at',
  'private_note',
  'tags',
  'updated_at'
]
const documentColumns = Object.keys(
  omit(evoluSchema.invoice, [
    'id',
    'originalId',
    'revision',
    'basedOn',
    'deletedState',
    ...stateColumns
  ])
)
const itemColumns = Object.values(getTableColumns(invoiceItemsTb))
  .map(({ name }) => name)
  .filter(
    (name) => !['id', 'invoice_id', 'created_at', 'updated_at'].includes(name)
  )

export const defaultsOf = (table: SQLiteTable): Row =>
  Object.fromEntries(
    Object.values(getTableColumns(table))
      .filter((column) =>
        ['string', 'number', 'boolean'].includes(typeof column.default)
      )
      .map((column) => [
        column.name,
        column.mapToDriverValue(column.default) as SqlValue
      ])
  )
const invoiceDefaults = defaultsOf(invoicesTb)
const itemDefaults = defaultsOf(invoiceItemsTb)

const valuesOf = (
  columns: string[],
  row: Row,
  defaults = invoiceDefaults
): Row =>
  Object.fromEntries(
    columns.map((column) => [column, row[column] ?? defaults[column] ?? null])
  )

const toVersion = (revision: string, row: Row): InvoiceVersion => {
  const isDeleted = row.isDeleted === sqliteTrue
  return {
    revision,
    isDeleted,
    document: isDeleted ? {} : valuesOf(documentColumns, row)
  }
}

const createQuery = createQueryBuilder(evoluSchema)

const invoiceRows = createQuery((db) =>
  db.selectFrom('invoice').selectAll().orderBy('createdAt')
)

const writtenVersions = createQuery((db) =>
  db
    .selectFrom('evolu_history as revision')
    .innerJoin('evolu_history as basedOn', (join) =>
      join
        .onRef('basedOn.ownerId', '=', 'revision.ownerId')
        .onRef('basedOn.table', '=', 'revision.table')
        .onRef('basedOn.id', '=', 'revision.id')
        .onRef('basedOn.timestamp', '=', 'revision.timestamp')
    )
    .innerJoin('evolu_history as deletedState', (join) =>
      join
        .onRef('deletedState.ownerId', '=', 'revision.ownerId')
        .onRef('deletedState.table', '=', 'revision.table')
        .onRef('deletedState.id', '=', 'revision.id')
        .onRef('deletedState.timestamp', '=', 'revision.timestamp')
    )
    .where('revision.table', '=', 'invoice')
    .where('revision.column', '=', 'revision')
    .where('basedOn.column', '=', 'basedOn')
    .where('deletedState.column', '=', 'deletedState')
    .select([
      'revision.id',
      'revision.timestamp',
      'revision.value as revision',
      'basedOn.value as basedOn',
      'deletedState.value as deletedState'
    ])
    .orderBy('revision.timestamp')
)

const loadWrittenRow = async (
  evolu: LocalEvolu,
  { id, timestamp }: { id: IdBytes; timestamp: TimestampBytes }
): Promise<Row> => {
  const columns = await evolu.loadQuery(
    createQuery((db) =>
      db
        .selectFrom('evolu_history')
        .select(['column', 'value'])
        .where('table', '=', 'invoice')
        .where('id', '=', id)
        .where('timestamp', '=', timestamp)
    ),
    { cache: false }
  )
  return Object.fromEntries(columns.map(({ column, value }) => [column, value]))
}

type WrittenVersion = typeof writtenVersions.Row

const sawState = ({ deletedState }: WrittenVersion, state: Row) =>
  isEqual(
    omit(
      valuesOf(stateColumns, JSON.parse(String(deletedState))),
      'updated_at'
    ),
    omit(state, 'updated_at')
  )

const isDeletion = ({ deletedState }: WrittenVersion) => deletedState !== null
const revisionsItReplaces = ({ basedOn }: WrittenVersion): string[] =>
  JSON.parse(String(basedOn))

const notReplaced = (versions: WrittenVersion[]) => {
  const replaced = new Set(versions.flatMap(revisionsItReplaces))
  return versions.filter(({ revision }) => !replaced.has(String(revision)))
}

const versionsToDecide = (written: WrittenVersion[], state: Row) => {
  const current = notReplaced(written)
  const isDeleted =
    current.every(isDeletion) &&
    current.some((version) => sawState(version, state))
  const documents = written.filter((version) => !isDeletion(version))
  return isDeleted
    ? current
    : intersection(written, [...notReplaced(documents), ...current])
}

export const loadInvoices = async (
  evolu: LocalEvolu
): Promise<StoredInvoice[]> => {
  const [rows, written] = await Promise.all([
    evolu.loadQuery(invoiceRows, { cache: false }),
    evolu.loadQuery(writtenVersions, { cache: false })
  ])
  const writtenById = groupBy(written, ({ id }) => idBytesToId(id))
  return Promise.all(
    rows.map(async (row) => {
      const state = valuesOf(stateColumns, row)
      const versions = versionsToDecide(writtenById[row.id] ?? [], state)
      return {
        originalId: String(row.originalId),
        currentVersions: await Promise.all(
          versions.map(async (version) =>
            toVersion(
              String(version.revision),
              version.revision === row.revision
                ? row
                : await loadWrittenRow(evolu, version)
            )
          )
        ),
        state
      }
    })
  )
}

const comparable = ({ items, ...document }: Row) => ({
  ...document,
  items: JSON.parse(String(items)).map((item: Row) =>
    valuesOf(itemColumns, item, itemDefaults)
  )
})

type Content = Omit<InvoiceVersion, 'revision'>

const haveSameContent = (one: Content, other: Content) =>
  one.isDeleted || other.isDeleted
    ? one.isDeleted === other.isDeleted
    : isEqual(comparable(one.document), comparable(other.document))

const shownVersion = ({ currentVersions }: StoredInvoice) =>
  findLast(currentVersions, ({ isDeleted }) => !isDeleted)

export const distinctVersions = (invoice: StoredInvoice) =>
  uniqWith(
    union(compact([shownVersion(invoice)]), invoice.currentVersions),
    haveSameContent
  )

export const shownRows = (invoice: StoredInvoice): Row[] => {
  const shown = shownVersion(invoice)
  return shown
    ? [{ ...shown.document, ...invoice.state, originalId: invoice.originalId }]
    : []
}

const revisionsLike = (
  { currentVersions }: StoredInvoice,
  content: Content | undefined
) =>
  currentVersions
    .filter((version) => content && haveSameContent(version, content))
    .map(({ revision }) => revision)

const changesForVersion = (
  { isDeleted, document }: Content,
  basedOn: string[],
  seenState: Row
): Row => ({
  ...document,
  isDeleted: isDeleted ? sqliteTrue : sqliteFalse,
  revision: createId(),
  basedOn: JSON.stringify(basedOn),
  deletedState: isDeleted ? JSON.stringify(seenState) : null
})

export const changesReplacingSeen = (seen: StoredInvoice, content: Content) =>
  changesForVersion(
    content,
    seen.currentVersions.map(({ revision }) => revision),
    seen.state
  )

export const changesForKept = (
  seen: StoredInvoice,
  kept: InvoiceVersion,
  separated: InvoiceVersion
) =>
  changesForVersion(
    kept,
    [...revisionsLike(seen, kept), ...revisionsLike(seen, separated)],
    seen.state
  )

export const changesForCopy = (
  { revision, document }: InvoiceVersion,
  number: string
): Row => ({
  originalId: revision,
  ...changesForVersion(
    { isDeleted: false, document: { ...document, number } },
    [],
    {}
  )
})

export const newInvoice = (originalId: string): StoredInvoice => ({
  originalId,
  currentVersions: [],
  state: {}
})

export const changesForInvoice = (
  row: Row | undefined,
  { stored, seen }: { stored: StoredInvoice; seen: StoredInvoice }
): Row => {
  if (!row) {
    return changesReplacingSeen(seen, { isDeleted: true, document: {} })
  }
  const shown = shownVersion(seen)
  const rowWithDroppedColumns = { ...shown?.document, ...stored.state, ...row }
  const edited = {
    isDeleted: false,
    document: valuesOf(documentColumns, rowWithDroppedColumns)
  }
  const isDeletionUndecided = seen.currentVersions.some(
    ({ isDeleted }) => isDeleted
  )
  const version =
    shown && haveSameContent(edited, shown) && !isDeletionUndecided
      ? {}
      : {
          originalId: stored.originalId,
          ...changesForVersion(edited, revisionsLike(seen, shown), seen.state)
        }
  const state = pickBy(
    valuesOf(stateColumns, rowWithDroppedColumns),
    (value, column) => value !== (stored.state[column] ?? null)
  )
  return { ...version, ...state }
}

export const applyChanges = (
  invoice: StoredInvoice,
  changes: Row
): StoredInvoice => {
  const replaced = JSON.parse(String(changes.basedOn ?? '[]'))
  return {
    originalId: invoice.originalId,
    currentVersions: [
      ...invoice.currentVersions.filter(
        ({ revision }) => !replaced.includes(revision)
      ),
      ...(changes.revision
        ? [toVersion(String(changes.revision), changes)]
        : [])
    ],
    state: { ...invoice.state, ...pick(changes, stateColumns) }
  }
}
