import { expect, type Page, test } from '@playwright/test'
import {
  askToDelete,
  client,
  contact,
  createDatabase,
  createOldDatabase,
  databaseMenu,
  databaseName,
  deleteDatabase,
  importDatabase,
  leaveOldDatabase,
  measureScreen,
  openButton,
  openDatabaseHeading,
  origin,
  reach,
  serveFrontend,
  stayOnDevice,
  waitForClosedMenu
} from './localDatabasePages'

let server: Awaited<ReturnType<typeof serveFrontend>>
test.beforeAll(async () => {
  server = await serveFrontend()
})
test.describe.configure({ timeout: 60_000 })
test.afterAll(() => server.close())
test.beforeEach(({ context }) => stayOnDevice(context))

const otherName = 'druha'
const typedName = (page: Page) =>
  page.getByLabel('Pro smazání napište její název')
const deleteButton = (page: Page) =>
  page.getByRole('button', { name: 'Smazat', exact: true })
const closeOpenDatabase = (page: Page) =>
  page.getByRole('button', { name: 'Zavřít' }).click()

const openTwoDatabases = async (page: Page, name = otherName) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/contacts`)
  await expect(contact(page, client)).toBeVisible()
  await createDatabase(page, name)
}

test('shows the open database first and opens another one at its invoices', async ({
  page
}) => {
  await openTwoDatabases(page)
  await expect(page.locator('main h1, main h2')).toHaveText([
    'Lokální databáze',
    `Otevřená databáze: ${otherName}`,
    'Obnovovací fráze',
    'Synchronizace mezi zařízeními',
    'Další databáze'
  ])
  await expect(
    page.locator('main input').filter({ visible: true })
  ).toHaveCount(0)
  await openButton(page, databaseName).click()
  await expect(page).toHaveURL(`${origin}/invoices`)
  await page.goBack()
  await expect(openDatabaseHeading(page, databaseName)).toBeVisible()
  await page.goto(`${origin}/contacts`)
  await expect(contact(page, client)).toBeVisible()
})

test('keeps the records of a closed database', async ({ page }) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/local-dbs`)
  await closeOpenDatabase(page)
  await expect(openDatabaseHeading(page, databaseName)).toBeHidden()
  await expect(page.locator('main input')).toHaveCount(0)
  await page.reload()
  await openButton(page, databaseName).click()
  await expect(page).toHaveURL(`${origin}/invoices`)
  await page.goto(`${origin}/contacts`)
  await expect(contact(page, client)).toBeVisible()
})

test('deletes a database only after its name is typed', async ({ page }) => {
  await openTwoDatabases(page)
  await askToDelete(page, databaseName)
  const dialog = page.getByRole('dialog', {
    name: `Smazat databázi ${databaseName}?`
  })
  await expect(dialog).toContainText('Vrátí ji jen exportovaný soubor')
  await expect(deleteButton(page)).toBeDisabled()
  await typedName(page).fill(otherName)
  await expect(deleteButton(page)).toBeDisabled()
  await typedName(page).press('Enter')
  await expect(dialog).toBeVisible()

  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Nejdřív exportovat' }).click()
  ])
  expect(file.suggestedFilename()).toBe(`${databaseName}.sqlite`)
  await typedName(page).fill(databaseName)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(databaseMenu(page, databaseName)).toBeVisible()
  await askToDelete(page, databaseName)
  await expect(typedName(page)).toHaveValue('')
  await page.keyboard.press('Escape')

  await deleteDatabase(page)
  await expect(databaseMenu(page, databaseName)).toBeHidden()
  await page.reload()
  await expect(openDatabaseHeading(page, otherName)).toBeVisible()
  await expect(databaseMenu(page, databaseName)).toBeHidden()
})

test('neither deletes during an export nor leaves the dialog while deleting', async ({
  context,
  page
}) => {
  await openTwoDatabases(page)
  const other = await context.newPage()
  await other.goto(`${origin}/robots.txt`)
  const holdDatabases = () =>
    other.evaluate(
      () =>
        new Promise<void>((isHeld) => {
          void navigator.locks.request('faktorio-local-databases', () => {
            isHeld()
            return new Promise<void>((release) =>
              addEventListener('release', () => release(), { once: true })
            )
          })
        })
    )
  const releaseDatabases = () =>
    other.evaluate(() => void dispatchEvent(new Event('release')))

  await askToDelete(page, databaseName)
  await typedName(page).fill(databaseName)
  await holdDatabases()
  const exported = page.waitForEvent('download')
  const exportFirst = page.getByRole('button', { name: 'Nejdřív exportovat' })
  await exportFirst.click()
  await expect(exportFirst).toBeDisabled()
  await expect(deleteButton(page)).toBeDisabled()
  await releaseDatabases()
  await exported
  await expect(deleteButton(page)).toBeEnabled()

  await holdDatabases()
  await deleteButton(page).click()
  await expect(page.getByRole('button', { name: 'Mažu...' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeVisible()
  await releaseDatabases()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(databaseMenu(page, databaseName)).toBeHidden()
})

test('deletes a database whose file name was written differently', async ({
  page
}) => {
  const name = 'Účetnictví'
  await importDatabase(
    page,
    `${name.normalize('NFD')} .sqlite`,
    await createOldDatabase()
  )
  await page.waitForURL(`${origin}/start/phrase`)
  await page.goto(`${origin}/local-dbs`)
  await page.getByRole('button', { name: 'Další akce pro' }).click()
  await page.getByRole('menuitem', { name: 'Smazat' }).click()
  await waitForClosedMenu(page)
  await typedName(page).fill(name)
  await deleteButton(page).click()
  await expect(page.getByRole('link', { name: 'Začít nově' })).toBeVisible()
})

test('offers the choices after a damaged database is deleted', async ({
  page
}) => {
  await leaveOldDatabase(page, [1, 2, 3])
  await page.goto(`${origin}/invoices`)
  await page.getByRole('button', { name: 'Přejít na seznam databází' }).click()
  await openButton(page, databaseName).click()
  const error = page.getByText('Chyba při načítání databáze')
  await expect(error).toBeVisible()
  await deleteDatabase(page)
  await expect(page.getByRole('link', { name: 'Začít nově' })).toBeVisible()
  await expect(error).toBeHidden()
})

test('shows the remaining database after the open one is deleted', async ({
  page
}) => {
  await openTwoDatabases(page)
  await deleteDatabase(page, otherName)
  await expect(openButton(page, databaseName)).toBeVisible()
  await expect(openDatabaseHeading(page, otherName)).toBeHidden()
})

test('folds the server controls only while the database syncs', async ({
  page
}) => {
  await createDatabase(page, databaseName)
  const turnOff = page.getByRole('button', { name: 'Vypnout synchronizaci' })
  await expect(page.getByText('Stav:')).toBeVisible()
  await expect(turnOff).toBeHidden()
  await page.getByText('Nastavení synchronizace').click()
  await turnOff.click()
  const turnOn = page.getByRole('button', { name: 'Zapnout synchronizaci' })
  await expect(turnOn).toBeVisible()
  await page.reload()
  await expect(turnOn).toBeVisible()
})

for (const width of [375, 1280]) {
  test(`fits the page in ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    const longName = 'firma-s-velmi-dlouhym-nazvem-spolecnosti'
    const expectFit = async (mainActions: number) =>
      expect(await measureScreen(page)).toEqual({
        overflow: 0,
        cutTexts: 0,
        mainActions,
        fieldsWithoutLabel: 0
      })
    await openTwoDatabases(page, longName)
    await expectFit(1)
    await page.getByRole('button', { name: 'Frázi mám uloženou' }).click()
    await expectFit(0)
    await page.getByText('Nastavení synchronizace').click()
    await expectFit(0)
    await askToDelete(page, longName)
    await expect(typedName(page)).toBeVisible()
    await expectFit(0)
    await page.keyboard.press('Escape')
    await closeOpenDatabase(page)
    await expect(openButton(page, longName)).toBeVisible()
    await expectFit(0)
    await deleteDatabase(page, longName)
    await expect(databaseMenu(page, longName)).toBeHidden()
    await expectFit(1)
  })
}

test('opens, exports and deletes a database with a keyboard only', async ({
  page
}) => {
  await openTwoDatabases(page)
  const menu = databaseMenu(page, databaseName)
  const chooseFromMenu = async (action: string) => {
    await reach(page, menu)
    await page.keyboard.press('Enter')
    const item = page.getByRole('menuitem', { name: action })
    await expect(page.getByRole('menuitem').first()).toBeFocused()
    if (action === 'Smazat') {
      await page.keyboard.press('ArrowDown')
    }
    await expect(item).toBeFocused()
    await page.keyboard.press('Enter')
    await waitForClosedMenu(page)
  }
  const exported = page.waitForEvent('download')
  await chooseFromMenu('Exportovat')
  await exported

  await chooseFromMenu('Smazat')
  await expect(typedName(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toBeFocused()

  await page.keyboard.press('Shift+Tab')
  await expect(openButton(page, databaseName)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${origin}/invoices`)
  await expect(page.getByRole('heading', { name: 'Faktury' })).toBeVisible()

  await page.goto(`${origin}/local-dbs`)
  await expect(openDatabaseHeading(page, databaseName)).toBeVisible()
  await chooseFromMenu('Smazat')
  await page.keyboard.type(databaseName)
  await page.keyboard.press('Enter')
  await expect(openButton(page, otherName)).toBeVisible()
  await expect(menu).toBeHidden()
})
