import type { ReactNode } from 'react'
import { useParams } from 'wouter'
import { MissingPage } from '@/components/MissingPage'
import { SpinnerContainer } from '@/components/SpinnerContainer'
import { isMissingRecord } from '@/lib/errorToastLink'
import { trpcClient } from '@/lib/trpcClient'

export const MissingInvoice = () => (
  <MissingPage
    title="Faktura neexistuje"
    href="/invoices"
    offer="Přejít na faktury"
  />
)

export const ExistingInvoice = ({ children }: { children: ReactNode }) => {
  const { invoiceId = '' } = useParams()
  const { isPending, isLoadingError, error } =
    trpcClient.invoices.getById.useQuery(
      { id: invoiceId },
      {
        trpc: { context: { explainsMissing: true } },
        retry: (failures, error) => !isMissingRecord(error) && failures < 3
      }
    )
  if (isPending) {
    return <SpinnerContainer loading={true} />
  }
  return isLoadingError && isMissingRecord(error) ? (
    <MissingInvoice />
  ) : (
    children
  )
}
