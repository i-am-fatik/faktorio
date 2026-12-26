import { PageHeading } from '@/components/PageHeading'
import React, { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { IsdocDownloadButton } from '@/components/IsdocDownloadButton'
import { useParams } from 'wouter'
import { trpcClient } from '@/lib/trpcClient'
import { generateIsdocXml } from '@/lib/isdoc/generateIsdocXml'

/**
 * Page component for exporting invoice data as ISDOC XML format
 * ISDOC is a Czech standard for electronic invoicing
 */
export const IsdocExportPage = () => {
  const { invoiceId } = useParams()
  const [xmlContent, setXmlContent] = useState<string>('')

  // Fetch invoice data
  const invoiceQuery = trpcClient.invoices.getById.useSuspenseQuery({
    id: invoiceId || ''
  })
  const [invoice] = invoiceQuery
  
  // Fetch invoicing details to determine if user is VAT payer
  const [invoicingDetails] = trpcClient.invoicingDetails.useSuspenseQuery()
  
  useEffect(() => {
    if (invoice) {
      // Generate ISDOC XML
      // Use a safe check for vat_payer property
      const isVatPayer = Boolean(invoicingDetails && 'vat_payer' in invoicingDetails ? invoicingDetails.vat_payer : false)
      const xml = generateIsdocXml(invoice, isVatPayer)
      setXmlContent(xml)
    }
  }, [invoice, invoicingDetails])

  // Function to display XML content
  const displayXml = () => {
    if (!xmlContent) return null
    
    return (
      <pre
        tabIndex={0}
        aria-label="Náhled ISDOC XML"
        className="bg-surface-muted p-4 rounded-md overflow-auto max-h-[500px] text-xs"
      >
        {xmlContent}
      </pre>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeading title="ISDOC Export" className="mb-6" />
      
      {invoice ? (
        <>
          <div className="mb-6">
            <h2 className="text-xl mb-2">Invoice: {invoice.number}</h2>
            <p className="text-fg-subtle">
              Client: {invoice.client_name}<br />
              Issued on: {invoice.issued_on}<br />
              Due on: {invoice.due_on}
            </p>
          </div>
          
          <div className="mb-6 flex flex-wrap gap-3">
            <IsdocDownloadButton invoiceId={invoice.id} variant="default">
              Download ISDOC XML
            </IsdocDownloadButton>
            <Button variant="outline" onClick={() => window.history.back()}>
              Back to Invoice
            </Button>
          </div>
          
          <div className="mt-8">
            <h3 className="text-lg font-semibold mb-2">XML Preview</h3>
            {displayXml()}
          </div>
        </>
      ) : (
        <p>Loading invoice data...</p>
      )}
    </div>
  )
}

export default IsdocExportPage
