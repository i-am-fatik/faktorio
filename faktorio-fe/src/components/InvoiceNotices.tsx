import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { formatMoney } from '@/lib/formatMoney'
import { useInvoiceNotices } from '@/lib/local-db/useInvoiceNotices'
import { groupBy, map } from 'lodash-es'
import { Link } from 'wouter'

export const InvoiceNotices = () => {
  const { localDatabase, conflicts, sharedNumbers, store, isStoring } =
    useInvoiceNotices()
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
      {map(groupBy(sharedNumbers, 'number'), (invoices, number) => {
        const freeNumber = localDatabase.nextFreeNumber(number)
        return (
          <Alert key={number} className="border-warning-line">
            <AlertTitle>Číslo {number} má víc faktur</AlertTitle>
            <AlertDescription>
              {invoices.map(({ id, client_name, total, currency }) => (
                <div key={id} className="flex flex-wrap items-center gap-2">
                  <Link href={`/invoices/${id}`} className="underline">
                    {client_name}, {formatMoney(total, currency)}
                  </Link>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isStoring}
                    onClick={() =>
                      store(() => localDatabase.renumber(id, freeNumber))
                    }
                  >
                    Přečíslovat na {freeNumber}
                  </Button>
                </div>
              ))}
            </AlertDescription>
          </Alert>
        )
      })}
    </div>
  )
}
