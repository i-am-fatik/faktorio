import {
  type Browser,
  expect as playwrightExpect,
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
  serveFrontend,
  stayOnDevice
} from './localDatabasePages'

const expect = playwrightExpect.configure({ timeout: 15_000 })

let server: Awaited<ReturnType<typeof serveFrontend>>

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
