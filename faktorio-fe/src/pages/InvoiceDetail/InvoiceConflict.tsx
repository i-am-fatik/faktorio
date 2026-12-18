import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import { formatMoney } from '@/lib/formatMoney'
import type { InvoiceVersion } from '@/lib/local-db/invoiceVersions'
import { useInvoiceNotices } from '@/lib/local-db/useInvoiceNotices'
import { uniq } from 'lodash-es'
import { useLocation } from 'wouter'

const labels = {
  number: 'Číslo faktury',
  client_name: 'Odběratel',
  client_registration_no: 'IČO odběratele',
  client_vat_no: 'DIČ odběratele',
  client_street: 'Ulice odběratele',
  client_street2: 'Druhý řádek adresy',
  client_city: 'Město odběratele',
  client_zip: 'PSČ odběratele',
  client_country: 'Země odběratele',
  issued_on: 'Datum vystavení',
  taxable_fulfillment_due: 'Datum zdanitelného plnění',
  due_on: 'Splatnost',
  payment_method: 'Způsob platby',
  bank_account: 'Číslo účtu',
  iban: 'IBAN',
  swift_bic: 'SWIFT/BIC',
  currency: 'Měna',
  exchange_rate: 'Kurz',
  language: 'Jazyk',
  footer_note: 'Poznámka',
  items: 'Položky',
  total: 'Celkem'
}
type Field = keyof typeof labels
const fields = Object.keys(labels) as Field[]
const alwaysListed: Field[] = ['number', 'client_name', 'total']

type Item = {
  description: string | null
  quantity: number
  unit: string | null
  unit_price: number
  vat_rate: number
}

const textOf = ({ document }: InvoiceVersion, field: Field) => {
  const currency = String(document.currency)
  if (field === 'items') {
    return JSON.parse(String(document.items))
      .map(
        ({ description, quantity, unit, unit_price, vat_rate }: Item) =>
          `${description ?? ''}: ${quantity} ${unit ?? ''} × ${formatMoney(unit_price, currency)}, DPH ${vat_rate} %`
      )
      .join('\n')
  }
  return field === 'total'
    ? formatMoney(Number(document.total), currency)
    : String(document[field] ?? '')
}

export const InvoiceConflict = ({ invoiceId }: { invoiceId: string }) => {
  const { localDatabase, conflicts, store, isStoring } = useInvoiceNotices()
  const [, navigate] = useLocation()
  const conflict = conflicts?.find(({ originalId }) => originalId === invoiceId)
  if (!localDatabase || !conflict) {
    return null
  }

  const { distinctVersions } = conflict
  const [shown] = distinctVersions
  const documents = distinctVersions.filter(({ isDeleted }) => !isDeleted)
  const canKeepBoth = documents.length === distinctVersions.length
  const isDifferent = (field: Field) =>
    uniq(documents.map((version) => textOf(version, field))).length > 1

  const pick = async (version: InvoiceVersion) => {
    await store(() => localDatabase.resolveConflict(conflict, version))
    if (version.isDeleted) {
      navigate('/invoices')
    }
  }

  return (
    <Alert className="mb-6 border-warning-line">
      <AlertTitle>Tato faktura má víc různých verzí</AlertTitle>
      <AlertDescription>
        <p>
          Upravila se na více místech najednou. Vyberte platnou verzi
          {canKeepBoth &&
            ', nebo nechte obě jako dvě faktury. Oddělená faktura začíná jako nezaplacená'}
          .
        </p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead />
              {distinctVersions.map(({ revision, isDeleted }, index) => (
                <TableHead key={revision}>
                  Verze {index + 1}
                  {index === 0 && ' (zobrazená)'}
                  {isDeleted && ' (smazaná)'}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {fields
              .filter(
                (field) => alwaysListed.includes(field) || isDifferent(field)
              )
              .map((field) => (
                <TableRow
                  key={field}
                  className={isDifferent(field) ? 'bg-warning-subtle' : ''}
                >
                  <TableHead scope="row">{labels[field]}</TableHead>
                  {distinctVersions.map((version) => (
                    <TableCell
                      key={version.revision}
                      className="whitespace-pre-line"
                    >
                      {version.isDeleted ? '—' : textOf(version, field)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            <TableRow>
              <TableHead />
              {distinctVersions.map((version, index) => (
                <TableCell key={version.revision}>
                  <div className="flex flex-col items-start gap-2">
                    <Button
                      size="sm"
                      variant={version.isDeleted ? 'destructive' : 'default'}
                      disabled={isStoring}
                      onClick={() => pick(version)}
                    >
                      {version.isDeleted
                        ? 'Smazat fakturu'
                        : `Platí verze ${index + 1}`}
                    </Button>
                    {canKeepBoth && version !== shown && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isStoring}
                        onClick={() =>
                          store(() =>
                            localDatabase.keepBothVersions(conflict, {
                              kept: shown,
                              separated: version
                            })
                          )
                        }
                      >
                        Nechat obě, verze {index + 1} dostane číslo{' '}
                        {localDatabase.nextFreeNumber(
                          String(version.document.taxable_fulfillment_due)
                        )}
                      </Button>
                    )}
                  </div>
                </TableCell>
              ))}
            </TableRow>
          </TableBody>
        </Table>
      </AlertDescription>
    </Alert>
  )
}
