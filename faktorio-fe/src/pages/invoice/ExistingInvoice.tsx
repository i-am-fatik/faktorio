import type { ReactNode } from 'react'
import { useParams } from 'wouter'
import { MissingPage } from '@/components/MissingPage'
import { SpinnerContainer } from '@/components/SpinnerContainer'
import { trpcClient } from '@/lib/trpcClient'

export const ExistingInvoice = ({ children }: { children: ReactNode }) => {
  const { invoiceId = '' } = useParams()
  const { isPending, isLoadingError, error } =
    trpcClient.invoices.getById.useQuery(
      { id: invoiceId },
      { trpc: { context: { explainsMissing: true } } }
    )
  if (isPending) {
    return <SpinnerContainer loading={true} />
  }
  if (isLoadingError && error.message === `Invoice ${invoiceId} not found`) {
    return (
      <MissingPage
        title="Faktura neexistuje"
        href="/invoices"
        offer="Přejít na faktury"
      />
    )
  }
  return children
}
