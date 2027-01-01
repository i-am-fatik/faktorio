import { djs } from 'faktorio-shared/src/djs'

const dailyRatesUrl =
  'https://www.cnb.cz/cs/financni_trhy/devizovy_trh/kurzy_devizoveho_trhu/denni_kurz.txt'
const listHeading = 'země|měna|množství|kód|kurz'

export async function getCNBExchangeRate(params: {
  currency: string
  date?: string | null
  ratesUrl?: string
}): Promise<number | null> {
  const { currency, date, ratesUrl = dailyRatesUrl } = params
  if (currency === 'CZK') {
    return 1
  }

  const today = djs()
  const day = date && djs(date).isBefore(today) ? djs(date) : today
  const response = await fetch(`${ratesUrl}?date=${day.format('DD.MM.YYYY')}`)
  const lines = (await response.text()).split('\n')
  if (response.status !== 200 || lines[1]?.trim() !== listHeading) {
    throw new Error('Kurz ČNB se nepodařilo načíst.')
  }
  // skip first two lines - they are headers
  const currencyLine = lines.slice(2).find((line) => {
    const parts = line.split('|')
    return parts[3] === currency
  })
  if (!currencyLine) {
    return null
  }
  const parts = currencyLine.split('|')
  const rate = parseFloat(parts[4].replace(',', '.'))
  const amount = parseFloat(parts[2].replace(',', '.'))
  return rate / amount
}
