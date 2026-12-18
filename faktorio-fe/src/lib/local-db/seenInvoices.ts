import type { StoredInvoice } from './invoiceVersions'
import type { LocalDatabase } from './localDatabases'

type SeenInvoices = { seenInvoices?: StoredInvoice[] }

export const seenInvoicesContext = (
  localDatabase: LocalDatabase | null
): { context: SeenInvoices } => ({
  context: { seenInvoices: localDatabase?.storedInvoices() }
})

export const readSeenInvoices = (context: SeenInvoices) => context.seenInvoices
