import { Button, ButtonProps } from '@/components/ui/button'
import { trpcClient } from '@/lib/trpcClient'
import { generateIsdocXml } from '@/lib/isdoc/generateIsdocXml'
import { useHandOver } from '@/lib/local-db/useHandOver'
import { snakeCase } from 'lodash-es'
import { useState } from 'react'
import { toast } from 'sonner'

interface IsdocDownloadButtonProps extends ButtonProps {
  invoiceId: string
  variant?: 'default' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link'
  size?: 'default' | 'sm' | 'lg' | 'icon'
  children?: React.ReactNode
}

export function IsdocDownloadButton({
  invoiceId,
  variant = 'outline',
  size = 'default',
  children,
  ...props
}: IsdocDownloadButtonProps) {
  const [isDownloading, setIsDownloading] = useState(false)
  const utils = trpcClient.useUtils()
  const { loadForHandOver } = useHandOver()
  
  // Pre-fetch invoice data for better UX
  const { data: invoice } = trpcClient.invoices.getById.useQuery(
    { id: invoiceId },
    { enabled: !!invoiceId }
  )
  
  const handleDownload = async () => {
    if (isDownloading) return
    
    setIsDownloading(true)
    try {
      const checkedInvoice = await loadForHandOver(() =>
        utils.invoices.getById.fetch({ id: invoiceId })
      )
      if (!checkedInvoice) return
      const invoicingDetails = await utils.invoicingDetails.fetch()

      // Use a safe check for vat_payer property
      const isVatPayer = Boolean(invoicingDetails && 'vat_payer' in invoicingDetails ? invoicingDetails.vat_payer : false)
      const xml = generateIsdocXml(checkedInvoice, isVatPayer)
      
      // Create filename for download
      const baseFileName = `${snakeCase(checkedInvoice.your_name ?? '')}-${checkedInvoice.number}`
      const fileName = `${baseFileName}.isdoc`
      
      // Create a blob and trigger download
      const blob = new Blob([xml], { type: 'application/xml' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      URL.revokeObjectURL(url)
      document.body.removeChild(a)
    } catch (error) {
      console.error('Error downloading ISDOC:', error)
      toast.error('Chyba při generování ISDOC souboru')
    } finally {
      setIsDownloading(false)
    }
  }
  
  return (
    <Button 
      variant={variant} 
      size={size} 
      onClick={handleDownload}
      disabled={isDownloading || !invoice}
      {...props}
    >
      {isDownloading ? 'Stahování...' : children || 'Stáhnout ISDOC'}
    </Button>
  )
}
