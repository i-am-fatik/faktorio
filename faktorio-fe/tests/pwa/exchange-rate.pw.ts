import { expect, type Page, type Route, test } from '@playwright/test'
import {
  client,
  contact,
  createInvoice,
  createOldDatabase,
  exportDatabase,
  leaveOldDatabase,
  origin,
  serveFrontend,
  stayOnDevice
} from './localDatabasePages'

let server: Awaited<ReturnType<typeof serveFrontend>>
let askedFor: string[]
test.beforeAll(async () => {
  server = await serveFrontend()
})
test.describe.configure({ timeout: 60_000 })
test.afterAll(() => server.close())
test.beforeEach(async ({ context, page }) => {
  askedFor = []
  await stayOnDevice(context)
  await leaveOldDatabase(page, await createOldDatabase())
})

const publishedDay = '2026-12-30'
const dayWithoutAnswer = '2026-12-29'
const rates = `30.12.2026 #251
země|měna|množství|kód|kurz
EMU|euro|1|EUR|24,490
USA|dolar|1|USD|23,108
`
const askForRate = 'Vyplňte kurz.'

const field = (page: Page, name: string) =>
  page.getByLabel(name, { exact: true })
const rate = (page: Page) => field(page, 'Kurz')
const createButton = (page: Page) =>
  page.getByRole('button', { name: 'Vytvořit fakturu' })
const saveButton = (page: Page) =>
  page.getByRole('button', { name: 'Uložit změny' })

const answerRates = (page: Page, released: Promise<void> = Promise.resolve()) =>
  page.route('**/cnb-rates*', async (route: Route) => {
    const request = route.request()
    askedFor.push(
      request.url().slice(origin.length) + (request.postData() ?? '')
    )
    await released
    return request.url().endsWith('date=30.12.2026')
      ? route.fulfill({ contentType: 'text/plain', body: rates })
      : route.fulfill({ status: 502 })
  })

const holdRates = async (page: Page) => {
  const { promise, resolve } = Promise.withResolvers<void>()
  await answerRates(page, promise)
  return resolve
}

const chooseCurrency = async (page: Page, currency: string) => {
  await field(page, 'Měna').click()
  await page.getByRole('option', { name: currency }).first().click()
  await expect(field(page, 'Měna')).toContainText(currency)
}

const setSupplyDate = (page: Page, date: string) =>
  field(page, 'Datum zdanitelného plnění').fill(date)

const openNewInvoice = async (page: Page, date: string) => {
  await page.goto(`${origin}/new-invoice`)
  await expect(page.getByTestId('contact-combobox')).toContainText(client)
  await setSupplyDate(page, date)
  await field(page, 'Cena/jedn.').fill('100')
}

const createEuroInvoice = async (page: Page) => {
  await openNewInvoice(page, dayWithoutAnswer)
  await chooseCurrency(page, 'EUR')
  await rate(page).fill('25')
  await createButton(page).click()
  await page.waitForURL(/\/invoices\/.+/)
}

const openStoredInvoice = async (page: Page, date: string) => {
  await page.goto(`${origin}/invoices?year=all`)
  await page.getByRole('button', { name: 'Akce pro fakturu' }).click()
  await page.getByRole('menuitem', { name: 'Editovat' }).click()
  await expect(page.getByPlaceholder('Cena/jedn.')).toBeVisible()
  await setSupplyDate(page, date)
}

const save = async (page: Page) => {
  await saveButton(page).click()
  await page.waitForURL(/\/invoices\/[^/]+$/)
}

const expectStored = async (page: Page, currency: string, rate: number) => {
  const database = await exportDatabase(page)
  expect(
    database.exec('SELECT currency, exchange_rate FROM invoice')[0].values
  ).toEqual([[currency, rate]])
}

const expectRateAskedFor = async (page: Page) => {
  await expect(rate(page)).toHaveValue('')
  await expect(page.getByText(askForRate)).toBeVisible()
}

test('reaches no bank when a test does not answer for it', async ({ page }) => {
  await page.goto(origin)
  const answer = await page.evaluate(async () =>
    (await fetch('/cnb-rates?date=30.12.2026')).text()
  )
  expect(answer).toContain('<div id="root"')
})

test('a new invoice gets the rate of its day and the request carries only the date', async ({
  page
}) => {
  await answerRates(page)
  await openNewInvoice(page, publishedDay)
  await chooseCurrency(page, 'EUR')
  await expect(rate(page)).toHaveValue('24.49')
  await expect(page.getByText(askForRate)).toBeHidden()
  expect(askedFor).toEqual(['/cnb-rates?date=30.12.2026'])

  await setSupplyDate(page, dayWithoutAnswer)
  await expectRateAskedFor(page)
  await expect(createButton(page)).toBeDisabled()
})

test('a new invoice waits for a rate that did not load', async ({ page }) => {
  await answerRates(page)
  await openNewInvoice(page, publishedDay)
  await chooseCurrency(page, 'JPY')
  await expectRateAskedFor(page)
  await setSupplyDate(page, dayWithoutAnswer)
  await chooseCurrency(page, 'EUR')
  await expectRateAskedFor(page)
  await expect(createButton(page)).toBeDisabled()

  await chooseCurrency(page, 'CZK')
  await expect(page.getByText(askForRate)).toBeHidden()
  await expect(createButton(page)).toBeEnabled()

  await chooseCurrency(page, 'EUR')
  await rate(page).fill('0')
  await expect(page.getByText('Kurz musí být větší než nula.')).toBeVisible()
  await expect(createButton(page)).toBeDisabled()
  await rate(page).fill('24,5')
  await expect(page.getByText('Kurz musí být')).toBeHidden()
  await createButton(page).click()
  await page.waitForURL(/\/invoices\/.+/)
  await expectStored(page, 'EUR', 24.5)
})

test('a typed rate stays until the currency changes', async ({ page }) => {
  const release = await holdRates(page)
  await openNewInvoice(page, publishedDay)
  await chooseCurrency(page, 'EUR')
  await expect.poll(() => askedFor).toHaveLength(1)
  await rate(page).fill('24.5')
  const answered = page.waitForResponse(/cnb-rates/)
  release()
  await answered
  await field(page, 'Poznámka').fill('Děkujeme')
  await expect(rate(page)).toHaveValue('24.5')

  await setSupplyDate(page, '2026-12-28')
  await page.getByRole('link', { name: 'Nový kontakt' }).click()
  await expect(page.getByRole('dialog', { name: 'Nový kontakt' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(field(page, 'Poznámka')).toHaveValue('Děkujeme')
  await setSupplyDate(page, publishedDay)
  await expect(rate(page)).toHaveValue('24.5')
  expect(askedFor).toHaveLength(1)

  await chooseCurrency(page, 'USD')
  await expect(rate(page)).toHaveValue('23.108')
})

test('a change stored in another tab does not stop the loading of a rate', async ({
  context,
  page
}) => {
  const release = await holdRates(page)
  await openNewInvoice(page, publishedDay)
  await chooseCurrency(page, 'EUR')
  await expect.poll(() => askedFor).toHaveLength(1)

  const other = await context.newPage()
  await other.goto(`${origin}/contacts/new`)
  await field(other, 'Jméno').fill('Odběratel Beta')
  await other.getByRole('button', { name: 'Přidat kontakt' }).click()
  await expect(contact(other, 'Odběratel Beta')).toBeVisible()
  await page.getByTestId('contact-combobox').click()
  await expect(
    page.getByRole('option', { name: 'Odběratel Beta' })
  ).toBeVisible({ timeout: 15_000 })
  await page.keyboard.press('Escape')

  await expect(rate(page)).toHaveValue('')
  release()
  await expect(rate(page)).toHaveValue('24.49')
})

test('a duplicated invoice does not keep the rate of the old one', async ({
  page
}) => {
  await createEuroInvoice(page)
  await page.getByRole('button', { name: 'Duplikovat', exact: true }).click()
  await expect(field(page, 'Měna')).toContainText('EUR')
  await expectRateAskedFor(page)
  await expect(createButton(page)).toBeDisabled()
})

test('a stored invoice gets a rate when its currency changes', async ({
  page
}) => {
  await answerRates(page)
  await createInvoice(page, '2026-001')
  await openStoredInvoice(page, dayWithoutAnswer)
  await chooseCurrency(page, 'EUR')
  await expectRateAskedFor(page)
  await expect(saveButton(page)).toBeDisabled()

  await setSupplyDate(page, publishedDay)
  await expect(rate(page)).toHaveValue('24.49')
  await chooseCurrency(page, 'USD')
  await expect(rate(page)).toHaveValue('23.108')
  await save(page)
  await expectStored(page, 'USD', 23.108)
})

test('an open invoice keeps its rate when its currency changes elsewhere', async ({
  context,
  page
}) => {
  await createEuroInvoice(page)
  await answerRates(page)
  await openStoredInvoice(page, publishedDay)
  const other = await context.newPage()
  await openStoredInvoice(other, publishedDay)
  await chooseCurrency(other, 'CZK')
  await save(other)
  await page.waitForTimeout(3000)
  await page.getByPlaceholder('Cena/jedn.').fill('200')
  await expect(rate(page)).toHaveValue('25')
  expect(askedFor).toEqual([])
})

test('a stored invoice keeps its rate and gets it back with its currency', async ({
  page
}) => {
  await createEuroInvoice(page)
  await answerRates(page)
  await openStoredInvoice(page, publishedDay)
  await page.getByPlaceholder('Cena/jedn.').fill('200')
  await save(page)
  await expectStored(page, 'EUR', 25)
  expect(askedFor).toEqual([])

  await openStoredInvoice(page, publishedDay)
  await rate(page).fill('')
  await expectRateAskedFor(page)
  await expect(saveButton(page)).toBeDisabled()

  const asksForDollar = async () => {
    await chooseCurrency(page, 'USD')
    await expect(rate(page)).toHaveValue('23.108')
    return askedFor.length
  }
  const askedOnce = await asksForDollar()
  await chooseCurrency(page, 'EUR')
  await expect(rate(page)).toHaveValue('25')
  expect(askedFor).toHaveLength(askedOnce)

  const askedTwice = await asksForDollar()
  await page.getByRole('button', { name: 'Zrušit změny' }).click()
  await expect(field(page, 'Měna')).toContainText('EUR')
  await expect(rate(page)).toHaveValue('25')
  await expect(saveButton(page)).toBeDisabled()
  expect(askedFor).toHaveLength(askedTwice)

  await chooseCurrency(page, 'CZK')
  await save(page)
  await expectStored(page, 'CZK', 1)
})
