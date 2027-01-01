import {
  type Browser,
  expect as playwrightExpect,
  type Page,
  test
} from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { connect, createServer, type Socket } from 'node:net'
import type { PreviewServer } from 'vite'
import {
  findFreePort,
  openTestRelay
} from '../../src/lib/local-db/openTestRelay'
import {
  client,
  contact,
  createDatabase,
  databaseMenu,
  openButton,
  createInvoice,
  createOldDatabase,
  defaultServerPort,
  exportDatabase,
  fillNewDatabase,
  fillRestore,
  importDatabase,
  leaveOldDatabase,
  measureScreen,
  noisePicture,
  openForm,
  origin,
  savePrice,
  serveFrontend,
  startChoice,
  stayOnDevice,
  thisYear,
  today
} from './localDatabasePages'

const expect = playwrightExpect.configure({ timeout: 15_000 })

let server: PreviewServer
let relay: Awaited<ReturnType<typeof openTestRelay>>

const wordsOf = (text: string) => text.toLowerCase().replace(/[^a-z]+/g, ' ')

const openDevice = async (browser: Browser) => {
  const context = await browser.newContext()
  const written: string[] = await stayOnDevice(context)
  const page = await context.newPage()
  page.on('console', (message) => written.push(message.text()))
  page.on('request', (request) => written.push(request.url()))
  const readWritten = async () =>
    [
      ...written,
      page.url(),
      await page.evaluate(() =>
        JSON.stringify([{ ...localStorage }, { ...sessionStorage }])
      )
    ].join('\n')
  return { page, written, readWritten }
}

const phraseReminder = 'Uložte si obnovovací frázi'
const serverHeldNothing = 'Server pro tuto frázi a heslo nic neměl.'
const phraseRestoresFromServer =
  'Přidáte s ní databázi na dalším zařízení a po ztrátě zařízení vrátíte data ze synchronizačního serveru.'

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })

const invoice = (page: Page, number: string) =>
  page.getByRole('link', { name: number }).first()

const provisional = (page: Page) =>
  page.getByText('prozatímní').filter({ visible: true })

const lastSyncedWriteTime = (page: Page) =>
  page.evaluate(() => {
    const [, timestamp = '0'] =
      Object.entries(localStorage).find(([key]) =>
        key.startsWith('faktorio_last_synced_write_')
      ) ?? []
    return parseInt(timestamp.slice(0, 12), 16)
  })

const syncChange = async (page: Page, change: () => Promise<unknown>) => {
  const startedAt = Date.now()
  await change()
  await expect
    .poll(() => lastSyncedWriteTime(page))
    .toBeGreaterThanOrEqual(startedAt)
}

const readSharedRows = async (page: Page) => {
  const database = await exportDatabase(page)
  const tables = database
    .exec("SELECT name FROM sqlite_master WHERE type = 'table'")[0]
    .values.flat()
    .filter((table) => table !== 'users')
  return tables.flatMap((table) =>
    database
      .exec(`SELECT '${table}', * FROM "${table}"`)
      .flatMap(({ values }) => values.map((row) => JSON.stringify(row)))
      .sort()
  )
}

const shareDatabase = async (page: Page, address: string = relay.url) => {
  await page.goto(`${origin}/local-dbs`)
  await page
    .getByRole('textbox', { name: 'Adresa synchronizačního serveru' })
    .first()
    .fill(address)
  await page.getByRole('button', { name: 'Zapnout synchronizaci' }).click()
  return page.getByTestId('recovery-phrase').innerText()
}

const addSharedDatabase = async (
  page: Page,
  name: string,
  phrase: string,
  address: string = relay.url,
  password = ''
) => {
  await page.goto(`${origin}/start/restore`)
  await page.getByLabel('Název v tomto zařízení').fill(name)
  await fillRestore(page, phrase, password, address)
}

const restoreDatabase = async (
  page: Page,
  name: string,
  phrase: string,
  address: string = relay.url,
  password = ''
) => {
  await addSharedDatabase(page, name, phrase, address, password)
  await page.waitForURL(({ pathname }) => pathname !== '/start/restore')
  await page.goto(`${origin}/local-dbs`)
}

const addContact = (page: Page, name: string) =>
  syncChange(page, async () => {
    await page.goto(`${origin}/contacts/new`)
    await page.getByLabel('Jméno').fill(name)
    await button(page, 'Přidat kontakt').click()
    await page.waitForURL(`${origin}/contacts`)
  })

const waitForEmptyServerCheck = async (page: Page) => {
  const isWaiting = () =>
    page.evaluate(() =>
      Object.keys(localStorage).some((key) =>
        key.startsWith('faktorio_restored_')
      )
    )
  await expect.poll(isWaiting).toBe(false)
  await page.waitForTimeout(1000)
}

const openSharedDatabase = async (page: Page, phrase: string) => {
  await restoreDatabase(page, 'druhe', phrase)
  await expect(page.getByText('Otevřená databáze:')).toBeVisible()
}

const serverRow = (page: Page, address: string) =>
  page
    .getByRole('listitem')
    .filter({ hasText: address })
    .filter({ hasText: 'Stav:' })

const openSyncSettings = async (page: Page) => {
  const settings = page.locator('details')
  await expect(settings).toBeVisible()
  if (
    !(await settings.evaluate((element: HTMLDetailsElement) => element.open))
  ) {
    await page.getByText('Nastavení synchronizace').click()
  }
}

const turnSyncOff = async (page: Page) => {
  await openSyncSettings(page)
  await button(page, 'Vypnout synchronizaci').click()
}

const addServer = async (page: Page, address: string) => {
  await page.goto(`${origin}/local-dbs`)
  await openSyncSettings(page)
  await page.getByLabel('Adresa dalšího serveru').fill(address)
  await button(page, 'Přidat server').click()
  await expect(serverRow(page, address)).toContainText('Stav: synchronizováno')
}

test.beforeAll(async () => {
  server = await serveFrontend()
})
test.describe.configure({ timeout: 60_000 })
test.afterAll(() => server.close())
test.beforeEach(async () => {
  relay = await openTestRelay(await findFreePort())
})
test.afterEach(() => relay.stop())

test('shows the records of a database added with its phrase', async ({
  browser
}) => {
  const [first, second] = [await openDevice(browser), await openDevice(browser)]
  await leaveOldDatabase(first.page, await createOldDatabase(['2026-001']))
  const phrase = await shareDatabase(first.page)
  await openSharedDatabase(second.page, ` ${phrase.toUpperCase()} `)
  await expect(button(second.page, 'Zobrazit obnovovací frázi')).toBeVisible()
  await waitForEmptyServerCheck(second.page)
  await expect(second.page.getByText(serverHeldNothing)).toBeHidden()
  await second.page.goto(`${origin}/contacts`)
  await expect(contact(second.page, client)).toBeVisible()
  await expect(second.page.getByText(phraseReminder)).toBeHidden()
  await expect(first.page.getByTestId('recovery-phrase')).toHaveText(phrase)
  await second.page.goto(`${origin}/invoices`)
  await expect(invoice(second.page, '2026-001')).toBeVisible()

  await createInvoice(first.page, '2026-002')
  await expect(invoice(second.page, '2026-002')).toBeVisible()
  await createInvoice(second.page, '2026-003')
  await first.page.goto(`${origin}/invoices`)
  await expect(invoice(first.page, '2026-003')).toBeVisible()

  expect(await readSharedRows(second.page)).toEqual(
    await readSharedRows(first.page)
  )

  for (const { page, readWritten } of [first, second]) {
    expect(wordsOf(await readWritten())).not.toContain(phrase)
    await page.context().close()
  }
  expect(wordsOf(relay.readStored())).not.toContain(phrase)
})

test('adds a database with its phrase next to an open one', async ({
  browser
}) => {
  const [first, second] = [await openDevice(browser), await openDevice(browser)]
  await leaveOldDatabase(first.page, await createOldDatabase(['2026-001']))
  const phrase = await shareDatabase(first.page)
  await leaveOldDatabase(second.page, await createOldDatabase(['2026-777']))
  await second.page.goto(`${origin}/invoices`)
  await expect(invoice(second.page, '2026-777')).toBeVisible()
  await openSharedDatabase(second.page, phrase)
  await second.page.goto(`${origin}/invoices`)
  await expect(invoice(second.page, '2026-001')).toBeVisible()
  await second.page.goto(`${origin}/local-dbs`)
  await openButton(second.page, 'firma').click()
  await expect(invoice(second.page, '2026-777')).toBeVisible()
  await expect(invoice(second.page, '2026-001')).toBeHidden()
})

test('opens an empty database with a notice for a phrase the server does not know', async ({
  browser
}) => {
  const { page: first } = await openDevice(browser)
  await leaveOldDatabase(first, await createOldDatabase())
  await first.goto(`${origin}/local-dbs`)
  const phrase = await first.getByTestId('recovery-phrase').innerText()
  const { page: second } = await openDevice(browser)
  await openSharedDatabase(second, phrase)
  await expect(second.getByText(serverHeldNothing)).toBeVisible()
  await expect(second.getByText('Otevřená databáze: druhe')).toBeVisible()
  await second.goto(`${origin}/contacts`)
  await expect(second.getByText('Zatím tu nejsou žádné kontakty.')).toBeVisible()
  await expect(second.getByText(client)).toBeHidden()
})

test('offers the relay of the application', async ({ browser }) => {
  const { page } = await openDevice(browser)
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/local-dbs`)
  await expect(
    page.getByRole('textbox', { name: 'Adresa synchronizačního serveru' })
  ).toHaveValue(`ws://localhost:${defaultServerPort}/`)

  await shareDatabase(page)
  await page.reload()
  await expect(serverRow(page, relay.url)).toContainText('Hlavní')
  await page.context().close()
})

test('syncs a created database through the default server from the start', async ({
  browser
}) => {
  const defaultServer = await openTestRelay(defaultServerPort)
  const { page } = await openDevice(browser)
  await createDatabase(page, 'nova')
  const row = serverRow(page, defaultServer.url)
  await expect(row).toContainText('Hlavní')
  await expect(row).toContainText('Stav: synchronizováno')
  await expect(button(page, 'Vypnout synchronizaci')).toBeHidden()
  await openSyncSettings(page)
  await expect(button(page, 'Vypnout synchronizaci')).toBeVisible()
  await expect(page.getByText(phraseRestoresFromServer)).toBeVisible()
  await page.goto(`${origin}/contacts`)
  await expect(
    page.getByText('Bez ní vám po ztrátě zařízení data nikdo neobnoví.')
  ).toBeVisible()
  await expect(button(page, 'Synchronizovat se serverem')).toBeHidden()
  await page.context().close()
  await defaultServer.stop()
})

test('syncs a database created offline once the device connects', async ({
  browser
}) => {
  const { page } = await openDevice(browser)
  await page.goto(`${origin}/local-dbs`)
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  await expect(startChoice(page)).toBeVisible()
  await page.context().setOffline(true)
  await page.waitForFunction(() => !navigator.onLine)
  await createDatabase(page, 'nova')
  const defaultServer = await openTestRelay(defaultServerPort)
  const row = serverRow(page, defaultServer.url)
  await expect(row).toContainText('Hlavní')
  await expect(row).not.toContainText('Stav: synchronizováno')
  await page.context().setOffline(false)
  await expect(row).toContainText('Stav: synchronizováno', { timeout: 30_000 })
  await page.context().close()
  await defaultServer.stop()
})

test('leaves an imported database without sync until the user turns it on', async ({
  browser
}) => {
  const defaultServer = await openTestRelay(defaultServerPort)
  const { page } = await openDevice(browser)
  await importDatabase(page, 'import.sqlite', await createOldDatabase())
  const notSynced = page.getByText(
    'Databáze se nesynchronizuje, takže fráze obnoví jen to, co se dostalo na synchronizační server.'
  )
  await expect(notSynced).toBeVisible()
  await page.goto(`${origin}/local-dbs`)
  await expect(button(page, 'Zapnout synchronizaci')).toBeVisible()

  await page.goto(`${origin}/contacts`)
  await expect(notSynced).toBeVisible()
  await button(page, 'Synchronizovat se serverem').click()
  await expect(
    page.getByText('Bez ní vám po ztrátě zařízení data nikdo neobnoví.')
  ).toBeVisible()
  await page.goto(`${origin}/local-dbs`)
  await expect(serverRow(page, defaultServer.url)).toContainText(
    'Stav: synchronizováno'
  )
  await turnSyncOff(page)
  await expect(notSynced).toBeVisible()
  await button(page, 'Synchronizovat se serverem').click()
  await expect(page.getByText(phraseRestoresFromServer)).toBeVisible()
  await page.context().close()
  await defaultServer.stop()
})

test('restores a database with a password only from its phrase and password', async ({
  browser
}) => {
  const defaultServer = await openTestRelay(defaultServerPort)
  const password = 'louka sponka baterie kun dlouha cesta'
  const first = await openDevice(browser)
  await createDatabase(first.page, 'nova', password)
  await expect(
    first.page.getByText('Bez ní a bez hesla vám data nikdo neobnoví.')
  ).toBeVisible()
  const phrase = await first.page.getByTestId('recovery-phrase').innerText()
  await addContact(first.page, client)

  const second = await openDevice(browser)
  await restoreDatabase(
    second.page,
    'druhe',
    phrase,
    defaultServer.url,
    password
  )
  await waitForEmptyServerCheck(second.page)
  await expect(second.page.getByText(serverHeldNothing)).toBeHidden()
  await button(second.page, 'Zobrazit obnovovací frázi').click()
  await expect(second.page.getByTestId('recovery-phrase')).toHaveText(phrase)
  await second.page.goto(`${origin}/contacts`)
  await expect(contact(second.page, client)).toBeVisible()
  await first.page.goto(`${origin}/local-dbs`)
  await expect(first.page.getByTestId('recovery-phrase')).toHaveText(phrase)

  const third = await openDevice(browser)
  await restoreDatabase(third.page, 'treti', phrase, defaultServer.url)
  await expect(third.page.getByText(serverHeldNothing)).toBeVisible()
  await third.page.goto(`${origin}/contacts`)
  await expect(third.page.getByText('Zatím tu nejsou žádné kontakty.')).toBeVisible()
  await expect(contact(third.page, client)).toBeHidden()

  for (const { page, readWritten } of [first, second, third]) {
    const written = wordsOf(await readWritten())
    expect(written).not.toContain(phrase)
    expect(written).not.toContain(password)
    await page.context().close()
  }
  expect(wordsOf(defaultServer.readStored())).not.toContain(phrase)
  expect(wordsOf(defaultServer.readStored())).not.toContain(password)
  await defaultServer.stop()
})

for (const password of ['louka sponka baterie', '']) {
  test(`restores an imported file ${password ? 'only from its phrase and password' : 'from its phrase alone'}`, async ({
    browser
  }) => {
    const first = await openDevice(browser)
    const content = await createOldDatabase([`${thisYear}-001`])
    await importDatabase(first.page, 'zaloha.sqlite', content, password)
    await first.page.waitForURL(`${origin}/start/phrase`)
    await expect(
      first.page.getByText('Bez ní a bez hesla vám data nikdo neobnoví.')
    ).toBeVisible({ visible: Boolean(password) })
    await first.page.goto(`${origin}/contacts`)
    await expect(contact(first.page, client)).toBeVisible()
    await first.page.goto(`${origin}/invoices`)
    await expect(invoice(first.page, `${thisYear}-001`)).toBeVisible()
    const phrase = await shareDatabase(first.page)
    await expect(serverRow(first.page, relay.url)).toContainText(
      'Stav: synchronizováno'
    )

    const second = await openDevice(browser)
    await restoreDatabase(second.page, 'druhe', phrase, relay.url, password)
    await second.page.goto(`${origin}/invoices`)
    await expect(invoice(second.page, `${thisYear}-001`)).toBeVisible()
    await second.page.goto(`${origin}/contacts`)
    await expect(contact(second.page, client)).toBeVisible()

    if (password) {
      const third = await openDevice(browser)
      await restoreDatabase(third.page, 'treti', phrase)
      await expect(third.page.getByText(serverHeldNothing)).toBeVisible()
      await third.page.goto(`${origin}/contacts`)
      await expect(
        third.page.getByText('Zatím tu nejsou žádné kontakty.')
      ).toBeVisible()
      await third.page.context().close()
    }
    await first.page.context().close()
    await second.page.context().close()
  })
}

test('gives each password of one phrase its own database', async ({
  browser
}) => {
  const defaultServer = await openTestRelay(defaultServerPort)
  const { page: first } = await openDevice(browser)
  await first.goto(`${origin}/start/new`)
  await fillNewDatabase(first, 'nova', 'alfa louka', 'alfa louky')
  await expect(first.getByText('Hesla se liší.')).toBeVisible()
  await fillNewDatabase(first, 'nova', 'alfa loukač'.normalize('NFD'))
  await expect(
    first.getByText('Heslo musí mít alespoň 12 znaků.')
  ).toBeVisible()
  await first.goto(`${origin}/local-dbs`)
  await expect(startChoice(first)).toBeVisible()
  await createDatabase(first, 'nova', 'alfa loukabc')
  const phrase = await first.getByTestId('recovery-phrase').innerText()
  await addContact(first, client)

  const { page: second } = await openDevice(browser)
  await restoreDatabase(second, 'beta', phrase, defaultServer.url, 'b')
  await expect(second.getByText(serverHeldNothing)).toBeVisible()
  await addContact(second, 'Odběratel Beta')
  await expect(contact(second, client)).toBeHidden()

  const { page: third } = await openDevice(browser)
  await restoreDatabase(
    third,
    'alfa',
    phrase,
    defaultServer.url,
    'alfa loukabc'
  )
  await expect(serverRow(third, defaultServer.url)).toContainText(
    'Stav: synchronizováno'
  )
  await third.goto(`${origin}/contacts`)
  await expect(contact(third, client)).toBeVisible()
  await expect(contact(third, 'Odběratel Beta')).toBeHidden()

  const { page: fourth } = await openDevice(browser)
  await restoreDatabase(fourth, 'beta', phrase, defaultServer.url, 'b')
  await expect(serverRow(fourth, defaultServer.url)).toContainText(
    'Stav: synchronizováno'
  )
  await fourth.goto(`${origin}/contacts`)
  await expect(contact(fourth, 'Odběratel Beta')).toBeVisible()
  await defaultServer.stop()
})

test('refuses a wrong phrase and a database that is already there', async ({
  browser
}) => {
  const { page } = await openDevice(browser)
  await leaveOldDatabase(page, await createOldDatabase())
  await addSharedDatabase(page, 'druhe', 'abandon abandon abandon')
  await expect(page.getByText('Obnovovací fráze není platná')).toBeVisible()

  const phrase = await shareDatabase(page)
  await addSharedDatabase(page, 'druhe', phrase)
  await expect(page.getByText("pod názvem 'firma'")).toBeVisible()
  await page.goto(`${origin}/local-dbs`)
  await expect(databaseMenu(page, 'firma')).toBeVisible()
  await expect(databaseMenu(page, 'druhe')).toBeHidden()
})

test('says whether the device is synced', async ({ browser }) => {
  const port = await findFreePort()
  const { page } = await openDevice(browser)
  await leaveOldDatabase(page, await createOldDatabase())
  const status = page.getByRole('status')
  const restartRelay = async (isOwnerWithinQuota?: () => boolean) => {
    await relay.stop()
    await expect(status).toHaveText('Server nedostupný')
    relay = await openTestRelay(Number(new URL(relay.url).port), {
      isOwnerWithinQuota
    })
  }
  await page.goto(`${origin}/local-dbs`)
  await expect(page.getByText('Otevřená databáze:')).toBeVisible()
  await expect(status).toBeHidden()

  const silentServer = createServer().listen(port)
  await shareDatabase(page, `ws://localhost:${port}`)
  await expect(status).toHaveText('Synchronizuji')
  await turnSyncOff(page)
  await expect(status).toBeHidden()
  silentServer.close()

  await shareDatabase(page)
  await expect(status).toHaveText('Synchronizováno')
  await restartRelay()
  await expect(status).toHaveText('Synchronizováno', { timeout: 30_000 })
  await restartRelay(() => false)
  await expect(status).toHaveText('Server je plný', { timeout: 30_000 })
})

const usedSpace = (page: Page) => page.getByText('Obsazené místo')

test('shows the used space once, the same for one server and for two', async ({
  browser
}) => {
  const { page } = await openDevice(browser)
  await page.setViewportSize({ width: 375, height: 800 })
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/local-dbs`)
  await expect(page.getByText('Otevřená databáze:')).toBeVisible()
  await expect(usedSpace(page)).toHaveCount(0)
  await shareDatabase(page)
  await expect(usedSpace(page)).toHaveText(
    'Obsazené místo na každém serveru: méně než 0,1 MB'
  )

  await page.goto(`${origin}/my-details`)
  const picture = await noisePicture(page, 225, 225)
  await page.getByLabel('Nahrát logo na fakturu').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: Buffer.from(picture, 'base64')
  })
  await expect(page.getByText('Logo bylo úspěšně nahráno')).toBeVisible()
  await syncChange(page, () => button(page, 'Uložit').click())
  await page.goto(`${origin}/local-dbs`)
  await expect(usedSpace(page)).toHaveText(
    /^Obsazené místo na každém serveru: 0,[1-9] MB$/
  )

  const backup = await openTestRelay(await findFreePort())
  await addServer(page, backup.url)
  await expect(usedSpace(page)).toHaveCount(1)
  expect((await measureScreen(page)).overflow).toBe(0)
  await turnSyncOff(page)
  await expect(usedSpace(page)).toHaveCount(0)
  await backup.stop()
})

const openLimitedRelay = async () => {
  const space = { limit: Infinity }
  const limited = await openTestRelay(await findFreePort(), {
    isOwnerWithinQuota: (_, bytes) => bytes <= space.limit
  })
  return { limited, space }
}

const fullServer = (page: Page, address: string) =>
  page.getByRole('alert').filter({ hasText: `Server ${address} je plný` })

test('names a full main server and sends the change once there is space', async ({
  browser
}) => {
  const { limited, space } = await openLimitedRelay()
  const { page: first } = await openDevice(browser)
  const { page: second } = await openDevice(browser)
  await first.setViewportSize({ width: 375, height: 800 })
  await leaveOldDatabase(first, await createOldDatabase())
  const phrase = await shareDatabase(first, limited.url)
  await restoreDatabase(second, 'druhe', phrase, limited.url)
  await expect(serverRow(second, limited.url)).toContainText(
    'Stav: synchronizováno'
  )

  space.limit = 0
  await createInvoice(first, '2026-001')
  await first.goto(`${origin}/invoices`)
  const notice = fullServer(first, limited.url)
  await expect(notice).toContainText('Nové změny na něj neodcházejí')
  await expect(notice).toContainText('nová čísla faktur jsou prozatímní')
  await expect(notice).not.toContainText('Kam změny dál odcházejí')
  await expect(invoice(first, '2026-001')).toBeVisible()
  expect((await measureScreen(first)).overflow).toBe(0)
  await notice.getByRole('link', { name: 'Přidejte další server' }).click()
  await expect(first.getByLabel('Adresa dalšího serveru')).toBeVisible()
  await expect(serverRow(first, limited.url)).toContainText('Stav: plný')
  await expect(notice).toBeVisible()
  expect((await measureScreen(first)).overflow).toBe(0)

  await second.reload()
  await expect(serverRow(second, limited.url)).toContainText(
    'Stav: synchronizováno'
  )
  await expect(fullServer(second, limited.url)).toHaveCount(0)

  space.limit = Infinity
  await first.goto(`${origin}/invoices`)
  await expect(first.getByRole('status')).toHaveText('Synchronizováno')
  await expect(notice).toHaveCount(0)
  await second.goto(`${origin}/invoices`)
  await expect(invoice(second, '2026-001')).toBeVisible()
  await limited.stop()
})

test('says that another server still takes the changes', async ({
  browser
}) => {
  const { limited, space } = await openLimitedRelay()
  const { page } = await openDevice(browser)
  await leaveOldDatabase(page, await createOldDatabase())
  await shareDatabase(page)
  await addServer(page, limited.url)
  space.limit = 0
  await createInvoice(page, '2026-001')
  await page.goto(`${origin}/invoices`)
  const notice = fullServer(page, limited.url)
  await expect(notice).toContainText(`Kam změny dál odcházejí: ${relay.url}`)
  await expect(notice).not.toContainText('hlavní server')
  await expect(page.getByRole('status')).toHaveText('Synchronizováno')

  space.limit = Infinity
  await page.goto(`${origin}/local-dbs`)
  await expect(serverRow(page, limited.url)).toContainText(
    'Stav: synchronizováno'
  )
  await openSyncSettings(page)
  await page
    .getByRole('listitem')
    .filter({ hasText: limited.url })
    .getByRole('button', { name: 'Zvolit jako hlavní' })
    .click()
  await expect(serverRow(page, limited.url)).toContainText('Hlavní')
  space.limit = 0
  await createInvoice(page, '2026-002')
  await page.goto(`${origin}/invoices`)
  await notice.getByRole('link', { name: 'Zvolte jiný hlavní server' }).click()
  await expect(button(page, 'Zvolit jako hlavní')).toBeVisible()
  await limited.stop()
})

test('marks a number as provisional until the device syncs', async ({
  browser
}) => {
  const [first, second] = [await openDevice(browser), await openDevice(browser)]
  const { page } = first
  const mark = provisional(page)
  await leaveOldDatabase(page, await createOldDatabase())
  const phrase = await shareDatabase(page)
  await openSharedDatabase(second.page, phrase)
  await createInvoice(page, '2026-001')
  await syncChange(page, () => createInvoice(page, '2026-002'))

  await relay.stop()
  await expect(page.getByRole('status')).toHaveText('Server nedostupný')
  await createInvoice(page, '2026-003')
  await expect(mark).toHaveCount(1)
  await page.goto(`${origin}/invoices`)
  await expect(invoice(page, '2026-001')).toBeVisible()
  await expect(mark).toHaveCount(1)

  await openForm(page, '2026-002')
  await page.getByLabel('Číslo faktury').fill('2026-004')
  await savePrice(page, '2000')
  await page.goto(`${origin}/invoices`)
  await expect(mark).toHaveCount(2)
  await openForm(page, '2026-001')
  await savePrice(page, '2000')
  await page.goto(`${origin}/invoices`)
  await expect(mark).toHaveCount(2)

  relay = await openTestRelay(Number(new URL(relay.url).port))
  await expect(page.getByRole('status')).toHaveText('Synchronizováno', {
    timeout: 30_000
  })
  await expect(mark).toHaveCount(0)
  await second.page.goto(`${origin}/invoices`)
  await expect(invoice(second.page, '2026-003')).toBeVisible({
    timeout: 30_000
  })
})

const heldDevice = { name: 'device', value: 'held' }

const openGate = async (target: string = relay.url, admittedPath = '') => {
  const port = await findFreePort()
  const requests: string[] = []
  const sockets: Socket[] = []
  const heldPaths: [fromRelay: Socket, toDevice: Socket][] = []
  let isHeld = false
  const watch = (socket: Socket) => {
    sockets.push(socket)
    socket.on('error', () => socket.destroy())
  }
  const gate = createServer((device) => {
    watch(device)
    device.once('data', (handshake) => {
      requests.push(handshake.toString())
      if (!handshake.includes(`GET /${admittedPath}`)) {
        device.end('HTTP/1.1 404 Not Found\r\n\r\n')
        return
      }
      const fromRelay = connect(Number(new URL(target).port), 'localhost')
      watch(fromRelay)
      fromRelay.write(handshake)
      device.pipe(fromRelay)
      const canBeHeld = handshake.includes(
        `${heldDevice.name}=${heldDevice.value}`
      )
      if (!isHeld || !canBeHeld) {
        fromRelay.pipe(device)
      }
      if (canBeHeld) {
        heldPaths.push([fromRelay, device])
      }
    })
  }).listen(port)
  return {
    url: `ws://localhost:${port}/`,
    requests,
    hold: () => {
      isHeld = true
      heldPaths.forEach(([fromRelay, device]) => fromRelay.unpipe(device))
    },
    release: () => {
      isHeld = false
      heldPaths.forEach(([fromRelay, device]) => fromRelay.pipe(device))
    },
    close: () => {
      gate.close()
      sockets.forEach((socket) => socket.destroy())
    }
  }
}

const openSharingDevices = async (browser: Browser) => {
  const gate = await openGate()
  const [{ page: first }, { page: second }] = [
    await openDevice(browser),
    await openDevice(browser)
  ]
  await first.context().addCookies([{ ...heldDevice, url: origin }])
  await leaveOldDatabase(first, await createOldDatabase())
  await openSharedDatabase(second, await shareDatabase(first, gate.url))
  await second.goto(`${origin}/contacts`)
  await expect(contact(second, client)).toBeVisible()
  const downloads: string[] = []
  first.on('download', (file) => downloads.push(file.suggestedFilename()))
  return { first, second, gate, downloads }
}

const download = async (page: Page, name: string) => {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    button(page, name).click()
  ])
  return readFile(await file.path(), 'utf8')
}

const downloadAll = async (page: Page, format: string) => {
  await button(page, 'Stáhnout').click()
  await page.getByRole('menuitem', { name: format, exact: true }).click()
}

test('hands over an invoice as another device has just saved it', async ({
  browser
}) => {
  const { first, second, gate, downloads } = await openSharingDevices(browser)
  await createInvoice(first, '2026-001')
  await download(first, 'PDF')
  expect(downloads).toEqual(['jan_novak-2026-001.pdf'])

  await openForm(second, '2026-001')
  gate.hold()
  await syncChange(second, () => savePrice(second, '2000'))
  const isdoc = download(first, 'ISDOC')
  await expect(button(first, 'Stahování...')).toBeVisible()
  gate.release()
  expect(await isdoc).toContain('<UnitPrice>2000')
  expect(await isdoc).toContain('<VATApplicable>true')

  await second.goto(`${origin}/my-details`)
  await second.getByRole('checkbox', { name: 'Plátce DPH' }).click()
  gate.hold()
  await syncChange(second, () => button(second, 'Uložit').click())
  const withoutVat = download(first, 'ISDOC')
  await expect(button(first, 'Stahování...')).toBeVisible()
  gate.release()
  expect(await withoutVat).not.toContain('<VATApplicable>true')
  gate.close()
})

test('stops when the number is used on another device', async ({ browser }) => {
  const { first, second, gate, downloads } = await openSharingDevices(browser)
  gate.hold()
  await syncChange(second, () =>
    createInvoice(second, `${thisYear}-001`)
  )
  await createInvoice(first, `${thisYear}-001`)
  await button(first, 'PDF').click()
  await expect(button(first, 'PDF')).toBeDisabled()
  gate.release()

  await expect(first.getByText('Nejdřív jednu z nich')).toBeVisible()
  const renumber = button(
    first,
    `Přečíslovat na ${thisYear}-002`
  ).first()
  await expect(renumber).toBeInViewport()
  await button(first, 'ISDOC').click()
  await expect(first.getByText('Nejdřív jednu z nich')).toHaveCount(2)
  expect(downloads).toEqual([])

  await renumber.click()
  await expect(renumber).toBeHidden()
  await download(first, 'PDF')
  gate.close()
})

test('offers the next number of the day when the number is used on another device', async ({
  browser
}) => {
  const { first, second, gate } = await openSharingDevices(browser)
  await first.goto(`${origin}/my-details`)
  await first.getByLabel('Formát čísla faktury').fill('{YYYY}-{MM}-{DD}-{N}')
  await button(first, 'Uložit').click()
  await expect(first.getByText('Údaje byly úspěšně uloženy')).toBeVisible()
  await first.goto(`${origin}/new-invoice`)
  await first.getByLabel('Datum zdanitelného plnění').fill(today)
  const offered = first.getByLabel('Číslo faktury')
  await expect(offered).toHaveValue(`${today}-1`)
  const number = await offered.inputValue()
  gate.hold()
  await syncChange(second, () => createInvoice(second, number))
  await createInvoice(first, number)
  gate.release()

  const nextOfTheDay = number.replace(/1$/, '2')
  await expect(
    button(first, `Přečíslovat na ${nextOfTheDay}`).first()
  ).toBeVisible()
  gate.close()
})

test('stops when the invoice was edited on another device', async ({
  browser
}) => {
  const { first, second, gate, downloads } = await openSharingDevices(browser)
  await createInvoice(first, '2026-002')
  await createInvoice(first, '2026-001')
  await openForm(second, '2026-001')
  gate.hold()
  await syncChange(second, () => savePrice(second, '3000'))
  await openForm(first, '2026-001')
  await savePrice(first, '2000')
  await button(first, 'PDF').click()
  await expect(button(first, 'PDF')).toBeDisabled()
  gate.release()

  const stopped = first.getByText('Nejdřív vyberte platnou')
  await expect(stopped).toBeVisible()
  await first.goto(`${origin}/invoices`)
  await first.getByPlaceholder('Hledat faktury').fill('2026-002')
  await expect(first.getByRole('link', { name: '2026-001' })).toHaveCount(1)
  await downloadAll(first, 'CSV')
  await expect(stopped).toBeVisible()
  expect(downloads).toEqual([])
  await first.getByRole('link', { name: 'Porovnat verze' }).click()
  const pick = button(first, 'Platí verze 2')
  await expect(pick).toBeInViewport()
  await pick.click()
  await expect(pick).toBeHidden()
  await download(first, 'PDF')
  gate.close()
})

const openExportOfThisMonth = async (page: Page) => {
  const quarter = Math.floor(new Date().getMonth() / 3) + 1
  await page.goto(`${origin}/xml-export`)
  for (const [filter, value] of [
    ['Rok', thisYear],
    ['Kvartál', `Q${quarter}`]
  ]) {
    await page.getByRole('combobox', { name: filter }).click()
    await page.getByRole('option', { name: value }).click()
  }
}

const saveTaxNumber = async (page: Page, taxNumber: string) => {
  await page.goto(`${origin}/my-details`)
  await page.getByLabel('DIČ').fill(taxNumber)
  await syncChange(page, () => button(page, 'Uložit').click())
}

test('checks the invoices before the tax XML and the bulk download', async ({
  browser
}) => {
  const { first, second, gate, downloads } = await openSharingDevices(browser)
  await createInvoice(first, `${thisYear}-001`)
  await second.goto(`${origin}/invoices`)
  await expect(invoice(second, `${thisYear}-001`)).toBeVisible()
  await openExportOfThisMonth(first)
  await expect(invoice(first, `${thisYear}-001`)).toBeVisible()
  gate.hold()
  await createInvoice(second, `${thisYear}-002`)
  await saveTaxNumber(second, 'CZ87654321')
  const taxReturn = download(first, 'XML Daňové přiznání')
  await expect(button(first, 'XML Daňové přiznání')).toBeDisabled()
  gate.release()
  expect(await taxReturn).toContain('obrat23="2000"')
  expect(await taxReturn).toContain('dic="87654321"')

  gate.hold()
  await syncChange(second, () =>
    createInvoice(second, `${thisYear}-003`)
  )
  await createInvoice(first, `${thisYear}-003`)
  await first.goto(`${origin}/invoices`)
  await downloadAll(first, 'CSV')
  await expect(button(first, 'Generuji...')).toBeDisabled()
  gate.release()
  const stopped = first.getByText('Nejdřív jednu z nich')
  await expect(stopped).toBeVisible()

  await openExportOfThisMonth(first)
  await button(first, 'XML Kontrolní hlášení').click()
  await expect(stopped).toBeVisible()
  expect(downloads).toHaveLength(1)
  await button(first, `Přečíslovat na ${thisYear}-004`).first().click()
  await expect(
    button(first, `Přečíslovat na ${thisYear}-004`)
  ).toHaveCount(0)
  await download(first, 'XML Kontrolní hlášení')

  await first.goto(`${origin}/invoices`)
  const [archive] = await Promise.all([
    first.waitForEvent('download'),
    downloadAll(first, 'ZIP')
  ])
  const content = await readFile(await archive.path(), 'latin1')
  for (const number of ['001', '002', '003', '004']) {
    expect(content).toContain(`jan_novak-${thisYear}-${number}.pdf`)
  }

  await openExportOfThisMonth(first)
  downloads.length = 0
  gate.hold()
  await saveTaxNumber(second, '')
  await button(first, 'XML Kontrolní hlášení').click()
  gate.release()
  await expect(button(first, 'XML Kontrolní hlášení')).toHaveCount(0)
  await expect(
    first.getByText('Export pro finanční úřad potřebuje').first()
  ).toBeVisible()
  expect(downloads).toEqual([])
  gate.close()
})

test('hands over without a finished sync only when the user agrees', async ({
  browser
}) => {
  const { first, gate, downloads } = await openSharingDevices(browser)
  await createInvoice(first, '2026-001')
  const refuseWarning = async () => {
    await expect(button(first, 'PDF')).toBeEnabled()
    const asked = first.waitForEvent('dialog')
    const pressed = button(first, 'PDF').click()
    const warning = await asked
    expect(warning.message()).toContain('může být použité na jiném')
    await warning.dismiss()
    await pressed
    await expect(button(first, 'PDF')).toBeEnabled()
    expect(downloads).toEqual([])
  }

  gate.hold()
  await refuseWarning()
  gate.close()
  await expect(first.getByRole('status')).toHaveText('Server nedostupný')
  await refuseWarning()

  first.once('dialog', (warning) => warning.accept())
  await download(first, 'PDF')
  expect(downloads).toEqual(['jan_novak-2026-001.pdf'])

  downloads.length = 0
  const invoiceUrl = first.url()
  await first.goto(`${origin}/local-dbs`)
  await turnSyncOff(first)
  await first.goto(invoiceUrl)
  await refuseWarning()
  await createInvoice(first, '2026-002')
  await expect(provisional(first)).toHaveCount(1)
})

test('counts a database added with a phrase as shared before its first sync', async ({
  browser
}) => {
  const { page: first } = await openDevice(browser)
  await leaveOldDatabase(first, await createOldDatabase())
  const phrase = await shareDatabase(first)
  const { page: second } = await openDevice(browser)
  const unreachable = `ws://localhost:${await findFreePort()}`
  await restoreDatabase(second, 'druhe', phrase, unreachable)
  await turnSyncOff(second)

  await second.goto(`${origin}/my-details`)
  for (const [label, value] of [
    ['IČO', '12345678'],
    ['Jméno', 'Jan Novák'],
    ['Ulice', 'Dlouhá 1'],
    ['Město', 'Praha'],
    ['Poštovní směrovací číslo', '11000']
  ]) {
    await second.getByLabel(label, { exact: true }).fill(value)
  }
  await button(second, 'Uložit').click()
  await expect(second.getByText('Údaje byly úspěšně uloženy')).toBeVisible()
  await second.goto(`${origin}/contacts/new`)
  await second.getByLabel('Jméno').fill(client)
  await button(second, 'Přidat kontakt').click()
  await second.waitForURL(`${origin}/contacts`)
  await createInvoice(second, '2026-001')
  await expect(provisional(second)).toHaveCount(1)
})

test('puts a logo uploaded on one device on the invoices of another', async ({
  browser
}) => {
  const { first, second, gate } = await openSharingDevices(browser)
  await second.goto(`${origin}/my-details`)
  const picture = await noisePicture(second, 3000, 1000)
  await second.getByLabel('Nahrát logo na fakturu').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: Buffer.from(picture, 'base64')
  })
  await expect(second.getByText('Logo bylo úspěšně nahráno')).toBeVisible()
  await createInvoice(first, '2026-001')
  expect(await download(first, 'PDF')).not.toContain('/Subtype /Image')

  gate.hold()
  await syncChange(second, () => button(second, 'Uložit').click())
  const pdf = download(first, 'PDF')
  await expect(button(first, 'PDF')).toBeDisabled()
  gate.release()
  expect(await pdf).toContain('/Width 300\n/Height 100')

  await first.goto(`${origin}/invoices`)
  const [allInOne] = await Promise.all([
    first.waitForEvent('download'),
    downloadAll(first, 'PDF – všechny faktury')
  ])
  expect(await readFile(await allInOne.path(), 'latin1')).toContain(
    '/Width 300\n/Height 100'
  )
  gate.close()
})

const openDevicesWithTwoServers = async (browser: Browser) => {
  const [{ page: first }, { page: second }] = [
    await openDevice(browser),
    await openDevice(browser)
  ]
  await leaveOldDatabase(first, await createOldDatabase())
  const phrase = await shareDatabase(first)
  await openSharedDatabase(second, phrase)
  const backup = await openTestRelay(await findFreePort())
  await addServer(first, backup.url)
  await expect(serverRow(second, backup.url)).toContainText(
    'Stav: synchronizováno'
  )
  return { first, second, phrase, backup }
}

test('syncs through another server while the main one is down', async ({
  browser
}) => {
  const { first, second, phrase, backup } =
    await openDevicesWithTwoServers(browser)
  await relay.stop()
  await expect(first.getByRole('status')).toHaveText('Server nedostupný')
  await expect(serverRow(first, relay.url)).toContainText(
    /nedostupný, nebo odmítá přístup, poslední synchronizace \d/
  )
  await createInvoice(first, '2026-001')
  await expect(provisional(first)).toHaveCount(1)
  await second.goto(`${origin}/invoices`)
  await expect(invoice(second, '2026-001')).toBeVisible()

  const { page: third } = await openDevice(browser)
  await restoreDatabase(third, 'treti', phrase, backup.url)
  await expect(third.getByText('Otevřená databáze:')).toBeVisible()
  await third.goto(`${origin}/start/sync`)
  await expect(third).toHaveURL(`${origin}/invoices`)
  await expect(invoice(third, '2026-001')).toBeVisible()
  await backup.stop()
})

test('uses the chosen main server and forgets a removed one on every device', async ({
  browser
}) => {
  const { first, second, backup } = await openDevicesWithTwoServers(browser)
  const status = first.getByRole('status')
  const press = async (page: Page, address: string, name: string) => {
    await openSyncSettings(page)
    await page
      .getByRole('listitem')
      .filter({ hasText: address })
      .getByRole('button', { name })
      .click()
  }
  await press(second, backup.url, 'Zvolit jako hlavní')
  await expect(serverRow(first, backup.url)).toContainText('Hlavní')
  await press(first, backup.url, 'Odebrat')
  await expect(
    first.getByText('Nejdřív zvolte jiný hlavní server.')
  ).toBeVisible()

  await relay.stop()
  await expect(serverRow(first, relay.url)).toContainText('nedostupný')
  await expect(status).toHaveText('Synchronizováno')
  await createInvoice(first, '2026-001')
  await expect(button(first, 'PDF')).toBeEnabled()
  await expect(provisional(first)).toHaveCount(0)
  await download(first, 'PDF')

  await first.goto(`${origin}/local-dbs`)
  await turnSyncOff(first)
  await expect(status).toBeHidden()
  await expect(serverRow(first, backup.url)).toContainText('nepřipojeno')
  await expect(serverRow(second, backup.url)).toContainText(
    'Stav: synchronizováno'
  )
  await button(first, 'Zapnout synchronizaci').click()
  await expect(status).toHaveText('Synchronizováno')
  await expect(serverRow(first, backup.url)).toContainText(
    'Stav: synchronizováno'
  )
  first.once('dialog', (warning) => {
    expect(warning.message()).toContain('uložené jen tam se mohou ztratit')
    void warning.dismiss()
  })
  await press(first, relay.url, 'Odebrat')
  await expect(serverRow(first, relay.url)).toBeVisible()
  first.once('dialog', (warning) => {
    expect(warning.message()).toContain('může vystavit stejné číslo faktury')
    void warning.dismiss()
  })
  await press(first, relay.url, 'Zvolit jako hlavní')
  await expect(first.getByText('Hlavní server změníte')).toBeVisible()
  await expect(serverRow(first, backup.url)).toContainText('Hlavní')
  relay = await openTestRelay(Number(new URL(relay.url).port))
  await expect(serverRow(first, relay.url)).toContainText(
    'Stav: synchronizováno',
    { timeout: 30_000 }
  )

  const asked = first.waitForEvent('dialog')
  const pressed = press(first, relay.url, 'Odebrat')
  const question = await asked
  expect(question.message()).toContain('Zašifrovaná data na něm zůstanou')
  await question.accept()
  await pressed
  for (const page of [first, second]) {
    await expect(serverRow(page, relay.url)).toBeHidden()
    await expect(serverRow(page, backup.url)).toBeVisible()
    await expect(button(page, 'Odebrat')).toBeHidden()
  }
  await backup.stop()
})

test('uses a server behind a secret path and tells the path to nobody else', async ({
  browser
}) => {
  const path = randomBytes(32).toString('hex')
  const hidden = await openTestRelay(await findFreePort())
  const guard = await openGate(hidden.url, `${path}?`)
  const open = await openGate()
  const [first, second, third] = [
    await openDevice(browser),
    await openDevice(browser),
    await openDevice(browser)
  ]
  await leaveOldDatabase(first.page, await createOldDatabase())
  const phrase = await shareDatabase(first.page, open.url)
  await addServer(first.page, guard.url + path)

  await restoreDatabase(second.page, 'druhe', phrase, guard.url + path)
  await expect(serverRow(second.page, open.url)).toContainText(
    'Stav: synchronizováno'
  )
  await second.page.goto(`${origin}/contacts`)
  await expect(contact(second.page, client)).toBeVisible()

  await restoreDatabase(third.page, 'treti', phrase, guard.url)
  await expect(serverRow(third.page, guard.url)).toContainText(
    'nedostupný, nebo odmítá přístup'
  )
  await expect(serverRow(third.page, open.url)).toBeHidden()

  const requests = open.requests.join('\n')
  await openSyncSettings(first.page)
  const number = await first.page.getByTestId('database-number').innerText()
  expect(requests).toContain(`ownerId=${number}`)
  for (const { page, written } of [first, second]) {
    expect([...written, page.url()].join('\n')).not.toContain(path)
  }
  expect(requests).not.toContain(path)
  expect(relay.readStored()).not.toContain(path)
  open.close()
  guard.close()
  await hidden.stop()
})
