import type { StoredInvoice } from './invoiceVersions'
import type { LocalDatabase } from './localDatabases'

export type LocalWriteContext = {
  seenInvoices?: StoredInvoice[]
  composeInput?: () => Promise<unknown>
}

export const seenInvoicesContext = (
  localDatabase: LocalDatabase | null
): { context: LocalWriteContext } => ({
  context: { seenInvoices: localDatabase?.storedInvoices() }
})
