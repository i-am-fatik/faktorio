import {
  type Browser,
  expect as playwrightExpect,
  type Page,
  test
} from '@playwright/test'
import { createServer } from 'node:net'
import {
  findFreePort,
  openTestRelay
} from '../../src/lib/local-db/openTestRelay'
import {
  createFirstDatabase,
  defaultServerPort,
  fillNewDatabase,
  origin,
  registeredCompany,
  serveFrontend,
  stayOnDevice
} from './localDatabasePages'

const expect = playwrightExpect.configure({ timeout: 15_000 })

let server: Awaited<ReturnType<typeof serveFrontend>>

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })

const startWithDatabase = async (page: Page) => {
  await page.goto(`${origin}/start/new`)
  await fillNewDatabase(page, 'firma')
  await page.waitForURL(`${origin}/start/phrase`)
}

const answerFromRegistry = (page: Page, company: object | undefined) =>
  page.route('https://ares.gov.cz/**', (route) =>
    company ? route.fulfill({ json: company }) : route.abort()
  )

const openDevice = async (browser: Browser) => {
  const context = await browser.newContext()
  await stayOnDevice(context)
  return context.newPage()
}

test.beforeAll(async () => {
  server = await serveFrontend()
})
test.describe.configure({ timeout: 60_000 })
test.afterAll(() => server.close())

test('syncs a new database through the server the user entered', async ({
  browser
}) => {
  const ownServer = await openTestRelay(await findFreePort())
  let connections = 0
  const defaultServer = createServer(() => connections++).listen(
    defaultServerPort
  )
  const page = await openDevice(browser)
  await page.goto(`${origin}/start/new`)
  await page.getByLabel('Vlastní server').click()
  await page.getByLabel('Adresa vlastního serveru').fill('server')
  await fillNewDatabase(page, 'nova')
  await expect(page.getByText('má začínat wss://')).toBeVisible()
  await page.goto(`${origin}/local-dbs`)
  await expect(page.getByText('nova.sqlite')).toBeHidden()

  await page.goto(`${origin}/start/new`)
  await page.getByLabel('Vlastní server').click()
  await page.getByLabel('Adresa vlastního serveru').fill(ownServer.url)
  await fillNewDatabase(page, 'nova')
  await page.waitForURL(`${origin}/start/phrase`)
  await page.goto(`${origin}/local-dbs`)
  const main = page.getByRole('listitem').filter({ hasText: 'Hlavní' })
  await expect(main).toContainText(ownServer.url)
  await expect(main).toContainText('Stav: synchronizováno')
  expect(connections).toBe(0)
  defaultServer.close()
  await ownServer.stop()
})

test('refuses a second database of the same name', async ({ browser }) => {
  const page = await openDevice(browser)
  await createFirstDatabase(page, 'firma')
  await page.goto(`${origin}/start/new`)
  await fillNewDatabase(page, 'firma')
  await expect(page.getByText("'firma.sqlite' již existuje")).toBeVisible()
})

test('asks to save the phrase and lets the user leave it for later', async ({
  browser
}) => {
  const page = await openDevice(browser)
  await startWithDatabase(page)
  const phrase = page.getByTestId('recovery-phrase')
  const words = await phrase.innerText()
  await page.reload()
  await expect(phrase).toHaveText(words)
  const reminder = page.getByText('Uložte si obnovovací frázi')
  await expect(reminder).toBeHidden()

  await button(page, 'Později').click()
  await expect(page).toHaveURL(`${origin}/start/details`)
  await expect(reminder).toBeVisible()
  await page.goBack()
  await button(page, 'Frázi mám uloženou').click()
  await expect(page).toHaveURL(`${origin}/start/details`)
  await expect(page.getByLabel('IČO')).toBeVisible()
  await expect(reminder).toBeHidden()
  await button(page, 'Přeskočit').click()
  await expect(page).toHaveURL(`${origin}/invoices`)
  await expect(page.getByLabel('Rok')).toBeVisible()
})

for (const [title, dic] of [
  ['a VAT payer', 'CZ12345678'],
  ['a company without a VAT number', undefined]
]) {
  test(`stores the details of ${title} and opens a new invoice`, async ({
    browser
  }) => {
    const page = await openDevice(browser)
    await answerFromRegistry(page, { ...registeredCompany, dic })
    await startWithDatabase(page)
    await button(page, 'Frázi mám uloženou').click()
    await page.getByLabel('IČO').fill('123 45 678')
    await button(page, 'Načíst z ARES').click()
    await expect(page.getByText('Registr s.r.o.')).toBeVisible()
    await expect(page.getByLabel('Jsem plátce DPH')).toBeChecked({
      checked: dic !== undefined
    })
    await button(page, 'Uložit a vystavit fakturu').click()
    await expect(page).toHaveURL(`${origin}/new-invoice`)
    await expect(page.getByText('aspoň jeden kontakt')).toBeVisible()

    await page.goto(`${origin}/my-details`)
    await expect(page.getByLabel('IČO', { exact: true })).toHaveValue(
      '12345678'
    )
    await expect(page.getByLabel('Jméno')).toHaveValue('Registr s.r.o.')
    await expect(
      page.getByRole('checkbox', { name: 'Plátce DPH' })
    ).toBeChecked({ checked: dic !== undefined })
    await page.goto(`${origin}/start/details`)
    await expect(page).toHaveURL(`${origin}/invoices`)
  })
}

test('offers the full form when ARES does not answer', async ({ browser }) => {
  const page = await openDevice(browser)
  await answerFromRegistry(page, undefined)
  await startWithDatabase(page)
  await button(page, 'Později').click()
  await page.getByLabel('IČO').fill('123')
  await button(page, 'Načíst z ARES').click()
  await expect(page.getByText('IČO má osm číslic.')).toBeVisible()
  await page.getByLabel('IČO').fill('12345678')
  await button(page, 'Načíst z ARES').click()
  await expect(page.getByText('Údaje se z ARES nenačetly.')).toBeVisible()
  await page.getByRole('link', { name: 'Vyplnit ručně' }).click()
  await expect(page.getByLabel('Jméno')).toBeVisible()
})

test('leads away from a step that needs a database', async ({ browser }) => {
  const page = await openDevice(browser)
  for (const step of ['phrase', 'details']) {
    await page.goto(`${origin}/start/${step}`)
    await expect(page).toHaveURL(`${origin}/local-dbs`)
  }
})
