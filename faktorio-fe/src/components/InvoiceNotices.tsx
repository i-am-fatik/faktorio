import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { formatMoney } from '@/lib/formatMoney'
import { useInvoiceNotices } from '@/lib/local-db/useInvoiceNotices'
import { filter, groupBy, map } from 'lodash-es'
import { Link } from 'wouter'

export const InvoiceNotices = () => {
  const { localDatabase, conflicts } = useInvoiceNotices()
  if (!localDatabase) {
    return null
  }

  return (
    <div className="m-4 flex flex-col gap-2 empty:hidden">
      {conflicts?.map(({ originalId, distinctVersions: [shown] }) => (
        <Alert key={originalId} className="border-warning-line">
          <AlertTitle>
            Faktura {shown.document.number} má víc různých verzí
          </AlertTitle>
          <AlertDescription>
            <Link href={`/invoices/${originalId}`} className="underline">
              Porovnat verze faktury {shown.document.number}
            </Link>
          </AlertDescription>
        </Alert>
      ))}
      <SharedNumbers />
    </div>
  )
}

export const SharedNumbers = ({ number }: { number?: string }) => {
  const { localDatabase, sharedNumbers, store, isStoring } = useInvoiceNotices()
  if (!localDatabase) {
    return null
  }

  const shown = number ? filter(sharedNumbers, { number }) : sharedNumbers
  return (
    <>
      {map(groupBy(shown, 'number'), (invoices, number) => {
        const freeNumbers = invoices.map(({ taxable_fulfillment_due }) =>
          localDatabase.nextFreeNumber(taxable_fulfillment_due)
        )
        return (
          <Alert key={number} className="border-warning-line">
            <AlertTitle>Číslo {number} má víc faktur</AlertTitle>
            <AlertDescription>
              {invoices.map(({ id, client_name, total, currency }, index) => (
                <div key={id} className="flex flex-wrap items-center gap-2">
                  <Link href={`/invoices/${id}`} className="underline">
                    {client_name}, {formatMoney(total, currency)}
                  </Link>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isStoring}
                    onClick={() =>
                      store(() =>
                        localDatabase.renumber(id, freeNumbers[index])
                      )
                    }
                  >
                    Přečíslovat na {freeNumbers[index]}
                  </Button>
                </div>
              ))}
            </AlertDescription>
          </Alert>
        )
      })}
    </>
  )
}
