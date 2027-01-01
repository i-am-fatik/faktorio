import { useEffect, useRef } from 'react'
import { UseFormReturn } from 'react-hook-form'
import { trpcClient } from '@/lib/trpcClient'
import { djs } from 'faktorio-shared/src/djs'

interface UseExchangeRateProps {
  currency: string
  taxableFulfillmentDue: string
  form: UseFormReturn<any>
  startsWithTypedRate?: boolean
  stored?: { currency?: string; exchange_rate?: number | null }
}

export const whyRateIsMissing = (currency: string, rate?: number | null) => {
  if (currency === 'CZK' || (rate && rate > 0)) {
    return ''
  }
  return rate == null ? 'Vyplňte kurz.' : 'Kurz musí být větší než nula.'
}

export const useExchangeRate = ({
  currency,
  taxableFulfillmentDue,
  form,
  startsWithTypedRate = false,
  stored
}: UseExchangeRateProps) => {
  const { client } = trpcClient.useUtils()
  const storedCurrency = stored?.currency
  const storedRate = stored?.exchange_rate

  const lastCurrency = useRef(storedCurrency)
  const currencyOfTypedRate = useRef(startsWithTypedRate ? currency : undefined)
  useEffect(() => {
    const isCurrencyChanged = lastCurrency.current !== currency
    lastCurrency.current = currency
    const isStoredCurrency = currency === storedCurrency
    const keepsStoredRate = isStoredCurrency && !isCurrencyChanged
    const keepsTypedRate = currencyOfTypedRate.current === currency
    if (currency?.length !== 3 || keepsTypedRate || keepsStoredRate) {
      return
    }
    currencyOfTypedRate.current = undefined

    const fillRate = (rate?: number | null) =>
      form.setValue('exchange_rate', rate, {
        shouldDirty: storedCurrency !== undefined
      })
    if (currency === 'CZK') {
      fillRate(1)
      return
    }
    if (isStoredCurrency) {
      fillRate(storedRate)
      return
    }

    fillRate(null)
    if (!taxableFulfillmentDue) {
      return
    }
    let cancelled = false
    const fetchRate = async () => {
      try {
        const rate = await client.invoices.getExchangeRate.query({
          currency: currency,
          date: djs(taxableFulfillmentDue).format('YYYY-MM-DD')
        })
        if (!cancelled && currencyOfTypedRate.current !== currency) {
          fillRate(rate)
        }
      } catch (error) {
        console.error('Failed to fetch exchange rate:', error)
      }
    }
    fetchRate()
    return () => {
      cancelled = true
    }
  }, [
    currency,
    taxableFulfillmentDue,
    form,
    client,
    storedCurrency,
    storedRate
  ])

  return {
    isRateTyped: () => currencyOfTypedRate.current === currency,
    markRateTyped: (rate?: number | null) => {
      currencyOfTypedRate.current = rate == null ? undefined : currency
    }
  }
}
