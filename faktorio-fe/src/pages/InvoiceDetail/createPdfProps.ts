import { getPrimaryBankAccount } from '@/lib/getPrimaryBankAccount'
import {
  generateQrPaymentString,
  getQrPaymentAccountNumber
} from '@/lib/qrCodeGenerator'
import type { RouterOutputs } from '@/lib/trpcClient'
import QRCode from 'qrcode'

export const createPdfProps = async (
  invoice: RouterOutputs['invoices']['getById'],
  invoicingDetails: RouterOutputs['invoicingDetails'],
  logoUrl: string | null
) => {
  const vatPayer = invoicingDetails?.vat_payer
  const invoiceTotal = invoice.items.reduce(
    (acc, item) => acc + (item.quantity ?? 0) * (item.unit_price ?? 0),
    0
  )
  const taxTotal = invoice.items.reduce((acc, item) => {
    const total = (item.quantity ?? 0) * (item.unit_price ?? 0)
    return acc + total * ((vatPayer ? (item.vat_rate ?? 0) : 0) / 100)
  }, 0)
  const generatedQrString = generateQrPaymentString({
    accountNumber: getQrPaymentAccountNumber(invoice),
    amount: invoiceTotal + taxTotal,
    currency: invoice.currency,
    variableSymbol: invoice.number.replace('-', ''),
    message: 'Faktura ' + invoice.number
  })
  const qrPaymentString =
    getPrimaryBankAccount(invoicingDetails).qrcode_decoded || generatedQrString
  return {
    invoiceData: invoice,
    qrCodeBase64: qrPaymentString
      ? await QRCode.toDataURL(qrPaymentString)
      : undefined,
    vatPayer,
    logoUrl
  }
}
