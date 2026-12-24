import { Button } from '@/components/ui/button'
import {
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuContent,
  DropdownMenu
} from '@/components/ui/dropdown-menu'
import {
  FileArchiveIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  DownloadIcon,
  Loader2Icon
} from 'lucide-react'
import Papa from 'papaparse'
import { trpcClient, type RouterOutputs } from '@/lib/trpcClient'
import { downloadBlob } from '@/lib/downloadBlob'
import { useHandOver } from '@/lib/local-db/useHandOver'
import { snakeCase } from 'lodash-es'
import { useState, type ReactElement } from 'react'
import { resolveLogoForDisplay } from '@/lib/invoiceLogoStorage'
import { toast } from 'sonner'

type DownloadFormat = 'csv' | 'pdf' | 'zip'

export function InvoicesDownloadButton({
  invoices,
  year,
  search,
  contactId,
  disabled = false
}: {
  invoices: RouterOutputs['invoices']['listInvoices']
  year?: number | null
  search?: string
  contactId?: string
  disabled?: boolean
}) {
  const [generating, setGenerating] = useState<DownloadFormat | null>(null)
  const utils = trpcClient.useUtils()
  const { loadForHandOver } = useHandOver()

  const generateDownload = async (format: DownloadFormat) => {
    if (generating) return
    setGenerating(format)

    try {
      const invoicesWithItems: RouterOutputs['invoices']['getById'][] = []
      const allInvoices = await loadForHandOver(async () => {
        // Export the entire filtered result, including invoices beyond the table limit.
        const listedInvoices = await utils.invoices.listInvoices.fetch({
          filter: search,
          year,
          ...(contactId ? { contactId } : {}),
          limit: null
        })
        if (format !== 'csv') {
          for (const { id } of listedInvoices) {
            invoicesWithItems.push(await utils.invoices.getById.fetch({ id }))
          }
        }
        return listedInvoices
      })
      if (!allInvoices) {
        return
      }
      if (allInvoices.length === 0) {
        toast.info('Žádné faktury ke stažení.')
        return
      }

      const firstInvoice = allInvoices[0]
      const lastInvoice = allInvoices[allInvoices.length - 1]
      const fileName = `invoices_${lastInvoice.number}_${firstInvoice.number}.${format}`

      if (format === 'csv') {
        downloadBlob(
          new Blob([Papa.unparse(allInvoices)], { type: 'text/csv' }),
          fileName
        )
        return
      }

      // Load PDF, QR code and archive libraries only when they are needed.
      const [
        { Document, pdf },
        { BlobWriter, ZipWriter },
        { CzechInvoicePDF, CzechInvoicePDFPage },
        { EnglishInvoicePDF, EnglishInvoicePDFPage },
        { createPdfProps }
      ] = await Promise.all([
        import('@react-pdf/renderer'),
        import('@zip.js/zip.js'),
        import('../InvoiceDetail/CzechInvoicePDF'),
        import('../InvoiceDetail/EnglishInvoicePDF'),
        import('../InvoiceDetail/createPdfProps')
      ])

      const invoicingDetails = await utils.invoicingDetails.fetch()
      const logoUrl = await resolveLogoForDisplay(
        invoicingDetails?.logo_url
      ).catch(() => null)
      const zipWriter =
        format === 'zip'
          ? new ZipWriter(new BlobWriter('application/zip'))
          : undefined
      const pages: ReactElement[] = []

      for (const invoiceWithItems of invoicesWithItems) {
        const props = await createPdfProps(
          invoiceWithItems,
          invoicingDetails,
          logoUrl
        )

        if (zipWriter) {
          const PdfComponent =
            invoiceWithItems.language === 'en'
              ? EnglishInvoicePDF
              : CzechInvoicePDF
          const pdfBlob = await pdf(<PdfComponent {...props} />).toBlob()
          const baseName = `${snakeCase(invoiceWithItems.your_name ?? '')}-${invoiceWithItems.number}`
          await zipWriter.add(`${baseName}.pdf`, pdfBlob.stream())
        } else {
          const PdfPage =
            invoiceWithItems.language === 'en'
              ? EnglishInvoicePDFPage
              : CzechInvoicePDFPage
          pages.push(
            <PdfPage key={invoiceWithItems.id} {...props} singlePage />
          )
        }
      }

      const blob = zipWriter
        ? await zipWriter.close()
        : await pdf(<Document>{pages}</Document>).toBlob()
      downloadBlob(blob, fileName)
    } catch (error) {
      console.error(`Error generating ${format.toUpperCase()}:`, error)
      toast.error(`Chyba při generování ${format.toUpperCase()} souboru`)
    } finally {
      setGenerating(null)
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          disabled={disabled || invoices.length === 0 || generating !== null}
        >
          {generating ? (
            <Loader2Icon className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <DownloadIcon className="mr-2 h-4 w-4" />
          )}
          {generating ? 'Generuji...' : 'Stáhnout'}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => generateDownload('csv')}>
          <FileSpreadsheetIcon className="mr-2 h-4 w-4" />
          CSV
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => generateDownload('pdf')}>
          <FileTextIcon className="mr-2 h-4 w-4" />
          PDF – všechny faktury
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => generateDownload('zip')}>
          <FileArchiveIcon className="mr-2 h-4 w-4" />
          ZIP
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
