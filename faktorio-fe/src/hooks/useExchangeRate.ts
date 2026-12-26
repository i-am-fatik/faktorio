import { useEffect, useRef } from 'react'
import { UseFormReturn } from 'react-hook-form'
import { trpcClient } from '@/lib/trpcClient'
import { djs } from 'faktorio-shared/src/djs'

interface UseExchangeRateProps {
  currency: string
  taxableFulfillmentDue: string
  form: UseFormReturn<any>
  isRateTyped?: boolean
}

export const useExchangeRate = ({
  currency,
  taxableFulfillmentDue,
  form,
  isRateTyped = false
}: UseExchangeRateProps) => {
  const utils = trpcClient.useUtils()

  const keepsRate = useRef(isRateTyped)
  useEffect(() => {
    if (keepsRate.current) {
      keepsRate.current = false
      return
    }
    if (!currency || currency.length !== 3) {
      return
    }

    if (currency === 'CZK') {
      form.setValue('exchange_rate', 1)
      return
    }

    let cancelled = false
    const fetchRate = async () => {
      try {
        const rate = await utils.invoices.getExchangeRate.fetch({
          currency: currency,
          date: djs(taxableFulfillmentDue).format('YYYY-MM-DD')
        })
        if (!cancelled && rate !== null) {
          form.setValue('exchange_rate', rate)
        }
      } catch (error) {
        console.error('Failed to fetch exchange rate:', error)
      }
    }
    fetchRate()
    return () => {
      cancelled = true
    }
  }, [currency, taxableFulfillmentDue, form, utils.invoices.getExchangeRate])
}
