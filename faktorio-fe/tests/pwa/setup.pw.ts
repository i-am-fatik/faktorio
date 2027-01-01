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
  contact,
  createDatabase,
  createOldDatabase,
  databaseMenu,
  databaseName,
  defaultServerPort,
  fillNewDatabase,
  fillRestore,
  importDatabase,
  leaveOldDatabase,
  measureScreen,
  openDatabaseHeading,
  origin,
  reach,
  registeredCompany,
  serveFrontend,
  startChoice,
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

const answerFromRegistry = (page: Page, company?: object) =>
  page.route('https://ares.gov.cz/**', async (route) => {
    if (company) {
      await route.fulfill({ json: company })
    }
  })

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

const expectChoices = async (page: Page) => {
  for (const name of [
    'Začít nově',
    'Mám obnovovací frázi',
    'Mám soubor .sqlite'
  ]) {
    await expect(page.getByRole('link', { name, exact: true })).toBeVisible()
  }
  await expect(page.locator('input, textarea')).toHaveCount(0)
}

test('offers three choices on a device without a database', async ({
  browser
}) => {
  const page = await openDevice(browser)
  await page.goto(origin)
  await expect(page.getByRole('listitem').first()).toHaveCSS(
    'list-style-type',
    'none'
  )
  for (const [choice, field] of [
    ['Začít nově', 'Název databáze'],
    ['Mám obnovovací frázi', 'Obnovovací fráze'],
    ['Mám soubor .sqlite', 'Exportovaná databáze (.sqlite)']
  ]) {
    await expectChoices(page)
    await page.getByRole('link', { name: choice }).click()
    await expect(page.getByLabel(field)).toBeVisible()
    await page.getByRole('link', { name: 'Zpět' }).click()
  }
  await expectChoices(page)

  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/local-dbs`)
  const openDatabase = openDatabaseHeading(page, databaseName)
  await expect(openDatabase).toBeVisible()
  await expect(startChoice(page)).toBeHidden()
  await page.getByRole('link', { name: 'Přidat databázi' }).click()
  await expectChoices(page)
  await page.getByRole('link', { name: 'Zpět' }).click()
  await expect(openDatabase).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Další akce pro' })
  ).toHaveCount(1)
})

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
  await expectChoices(page)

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

test('offers a free name and refuses a used one', async ({ browser }) => {
  const page = await openDevice(browser)
  await createDatabase(page, 'firma')
  await page.goto(`${origin}/start/restore`)
  await expect(page.getByLabel('Název v tomto zařízení')).toHaveValue('firma-2')
  await page.goto(`${origin}/start/new`)
  await expect(page.getByLabel('Název databáze')).toHaveValue('firma-2')
  await page.getByLabel('Název databáze').fill('')
  await expect(button(page, 'Vytvořit databázi')).toBeDisabled()
  await fillNewDatabase(page, 'firma')
  await expect(page.getByText("'firma' již existuje")).toBeVisible()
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
  await expect(
    page.getByRole('heading', { name: 'Faktury' })
  ).toBeVisible()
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
  await answerFromRegistry(page)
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
  for (const step of ['phrase', 'details', 'sync']) {
    await page.goto(`${origin}/start/${step}`)
    await expect(page).toHaveURL(`${origin}/local-dbs`)
    await expectChoices(page)
  }
})

const password = 'louka sponka baterie'

const leaveDataOnServer = async (browser: Browser, address: string) => {
  const page = await openDevice(browser)
  await page.goto(`${origin}/start/new`)
  await page.getByLabel('Vlastní server').click()
  await page.getByLabel('Adresa vlastního serveru').fill(address)
  await fillNewDatabase(page, 'firma', password)
  const phrase = await page.getByTestId('recovery-phrase').innerText()
  await addContact(page, 'Odběratel Alfa')
  await expect(page.getByRole('status')).toHaveText('Synchronizováno')
  await page.waitForTimeout(500)
  return { page, phrase }
}

const addContact = async (page: Page, name: string) => {
  await page.goto(`${origin}/contacts/new`)
  await page.getByLabel('Jméno').fill(name)
  await button(page, 'Přidat kontakt').click()
  await page.waitForURL(`${origin}/contacts`)
}

const restore = async (page: Page, ...entry: [string, string, string]) => {
  await page.goto(`${origin}/start/restore`)
  await fillRestore(page, ...entry)
}

const expectRestored = async (page: Page) => {
  await expect(page).toHaveURL(`${origin}/invoices`)
  await page.goto(`${origin}/contacts`)
  await expect(contact(page, 'Odběratel Alfa')).toBeVisible()
}

const listDatabases = async (page: Page) => {
  await page.goto(`${origin}/local-dbs`)
  await expect(databaseMenu(page, databaseName)).toBeVisible()
  return page.getByRole('button', { name: 'Další akce pro' }).count()
}

test('restores the data and corrects a mistyped password', async ({
  browser
}) => {
  const ownServer = await openTestRelay(await findFreePort())
  const { phrase } = await leaveDataOnServer(browser, ownServer.url)
  const page = await openDevice(browser)
  const written: string[] = []
  page.on('console', (message) => written.push(message.text()))
  page.on('framenavigated', async (frame) => written.push(frame.url()))
  await restore(page, 'abandon abandon', '', ownServer.url)
  await expect(page.getByText('Obnovovací fráze není platná')).toBeVisible()

  await page.getByLabel('Obnovovací fráze').fill(phrase.replaceAll(' ', '\n'))
  await page.getByLabel('Heslo k frázi, pokud').fill('louka sponka baterka')
  await button(page, 'Obnovit data').click()
  const heldNothing = page.getByRole('heading', { name: 'Pod tímto heslem tu nic není' })
  await expect(heldNothing).toBeVisible()
  await page.reload()
  await expect(heldNothing).toBeVisible()

  await button(page, 'Opravit údaje').click()
  await expect(page).toHaveURL(`${origin}/start/restore`)
  await expect(page.getByLabel('Obnovovací fráze')).toHaveValue(phrase)
  await expect(page.getByLabel('Heslo k frázi, pokud')).toHaveValue('')
  await expect(page.getByLabel('Adresa vlastního serveru')).toHaveValue(
    ownServer.url
  )
  written.push(
    await page.evaluate(() =>
      JSON.stringify([
        { ...localStorage },
        { ...sessionStorage },
        history.state
      ])
    )
  )
  await page.getByLabel('Heslo k frázi, pokud').fill(password)
  await button(page, 'Obnovit data').click()
  await expectRestored(page)
  expect(await listDatabases(page)).toBe(1)
  expect(written.join().replace(/[^a-z]+/g, ' ')).not.toContain(phrase)
  await page.goto(`${origin}/start/restore`)
  await expect(page.getByLabel('Obnovovací fráze')).toHaveValue('')
  await ownServer.stop()
})

test('says that the server does not answer and restores once it does', async ({
  browser
}) => {
  const port = await findFreePort()
  const source = await openTestRelay(port)
  const { page: first, phrase } = await leaveDataOnServer(browser, source.url)
  await source.stop()
  const page = await openDevice(browser)
  await restore(page, phrase, password, source.url)
  await expect(
    page.getByRole('heading', { name: 'Server neodpovídá' })
  ).toBeVisible()
  await expect(button(page, 'Opravit údaje')).toBeVisible()

  const started = await openTestRelay(port)
  await addContact(first, 'Odběratel Beta')
  await expect(page).toHaveURL(`${origin}/invoices`, { timeout: 40_000 })
  await page.goto(`${origin}/contacts`)
  await expect(contact(page, 'Odběratel Beta')).toBeVisible()
  await started.stop()
})

test('keeps records that arrive before the entry is corrected', async ({
  browser
}) => {
  const ownServer = await openTestRelay(await findFreePort())
  const { phrase } = await leaveDataOnServer(browser, ownServer.url)
  const page = await openDevice(browser)
  await restore(page, phrase, 'jine heslo teto fraze', ownServer.url)
  const correct = button(page, 'Opravit údaje')
  await expect(correct).toBeVisible()
  await ownServer.stop()
  await expect(page.getByRole('status')).toHaveText('Server nedostupný')

  const other = await page.context().newPage()
  await addContact(other, 'Odběratel Alfa')
  await other.close()
  await correct.click()
  await expectRestored(page)
})

test('opens an imported file and asks to save its phrase', async ({
  browser
}) => {
  const page = await openDevice(browser)
  await importDatabase(page, 'poskozena.sqlite', [1, 2, 3])
  await expect(page.getByText('Soubor se nepodařilo importovat')).toBeVisible()
  await importDatabase(page, 'prazdna.sqlite', [])
  await expect(page.getByText('Soubor je prázdný.')).toBeVisible()
  await page.goto(`${origin}/local-dbs`)
  await expectChoices(page)

  await importDatabase(
    page,
    'zaloha.sqlite',
    await createOldDatabase(['2026-001'])
  )
  await expect(page.getByText('Databáze se nesynchronizuje')).toBeVisible()
  await button(page, 'Frázi mám uloženou').click()
  await expect(page).toHaveURL(`${origin}/invoices`)
  await expect(page.getByRole('link', { name: '2026-001' })).toBeVisible()
})

test('imports nothing under a password it refuses', async ({ browser }) => {
  const page = await openDevice(browser)
  const content = await createOldDatabase(['2026-001'])
  await importDatabase(
    page,
    'zaloha.sqlite',
    content,
    'louka sponka baterie',
    'louka sponka'
  )
  await expect(page.getByText('Hesla se liší.')).toBeVisible()
  for (const label of ['Heslo k frázi (nepovinné)', 'Heslo k frázi znovu']) {
    await page.getByLabel(label).fill('kratke')
  }
  await button(page, 'Importovat').click()
  await expect(
    page.getByText('Heslo musí mít alespoň 12 znaků.')
  ).toBeVisible()
  const other = await page.context().newPage()
  await other.goto(`${origin}/local-dbs`)
  await expectChoices(other)
  await other.close()

  await page.getByLabel('Heslo k frázi (nepovinné)').fill('')
  await button(page, 'Importovat').click()
  await page.waitForURL(`${origin}/start/phrase`)
})

for (const width of [375, 1280]) {
  test(`fits every screen of the setup in ${width} px`, async ({ browser }) => {
    const page = await openDevice(browser)
    await page.setViewportSize({ width, height: 800 })
    await answerFromRegistry(page, { ...registeredCompany, dic: 'CZ12345678' })
    const expectFit = async (heading: string) => {
      await expect(page.getByRole('heading', { name: heading })).toBeVisible()
      expect(await measureScreen(page), heading).toEqual({
        overflow: 0,
        cutTexts: 0,
        mainActions: 1,
        fieldsWithoutLabel: 0
      })
    }
    await page.goto(origin)
    await expectFit('Jak chcete začít?')
    await page.goto(`${origin}/start/import`)
    await expectFit('Otevřít soubor')
    await page.goto(`${origin}/start/restore`)
    await page.getByLabel('Vlastní server').click()
    await expectFit('Obnovit data z fráze')
    await page.goto(`${origin}/start/new`)
    await page.getByLabel('Vlastní server').click()
    await page.getByLabel('Heslo k frázi (nepovinné)').fill('heslo')
    await expectFit('Nová databáze')
    await startWithDatabase(page)
    await expectFit('Databáze je připravená')
    const phrase = await page.getByTestId('recovery-phrase').innerText()
    await button(page, 'Později').click()
    await expectFit('Vaše fakturační údaje')
    await page.getByLabel('IČO').fill('12345678')
    await button(page, 'Načíst z ARES').click()
    await expect(page.getByText('Registr s.r.o.')).toBeVisible()
    await expectFit('Vaše fakturační údaje')

    const other = await openTestRelay(await findFreePort())
    await restore(page, phrase, password, other.url)
    await expectFit('Pod tímto heslem tu nic není')
    await other.stop()
  })
}

test('finishes the setup with a keyboard only', async ({ browser }) => {
  const ownServer = await openTestRelay(await findFreePort())
  const page = await openDevice(browser)
  await answerFromRegistry(page, registeredCompany)
  const press = async (name: string) => {
    await reach(page, button(page, name))
    await page.keyboard.press('Enter')
  }
  const type = async (field: string, text: string) => {
    await reach(page, page.getByLabel(field))
    await page.keyboard.type(text)
  }
  const chooseOwnServer = async () => {
    await reach(page, page.getByLabel('Server AGORA.GRIPE'))
    await page.keyboard.press('ArrowDown', { delay: 100 })
    await type('Adresa vlastního serveru', ownServer.url)
  }
  await page.goto(`${origin}/start/new`)
  await type('Heslo k frázi (nepovinné)', password)
  await type('Heslo k frázi znovu', password)
  await chooseOwnServer()
  await press('Vytvořit databázi')
  const phrase = await page.getByTestId('recovery-phrase').innerText()
  await press('Frázi mám uloženou')
  await type('IČO', '12345678')
  await page.keyboard.press('Enter')
  await press('Uložit a vystavit fakturu')
  await expect(page).toHaveURL(`${origin}/new-invoice`)
  await expect(page.getByRole('status')).toHaveText('Synchronizováno')

  const second = await openDevice(browser)
  await second.goto(`${origin}/start/restore`)
  await reach(second, second.getByLabel('Obnovovací fráze'))
  await second.keyboard.type(phrase)
  await reach(second, second.getByLabel('Heslo k frázi, pokud'))
  await second.keyboard.type(password)
  await reach(second, second.getByLabel('Server AGORA.GRIPE'))
  await second.keyboard.press('ArrowDown', { delay: 100 })
  await reach(second, second.getByLabel('Adresa vlastního serveru'))
  await second.keyboard.type(ownServer.url)
  await reach(second, button(second, 'Obnovit data'))
  await second.keyboard.press('Enter')
  await expect(second).toHaveURL(`${origin}/invoices`)
  await ownServer.stop()
})

test('keeps the default server chosen when the entry is corrected', async ({
  browser
}) => {
  const defaultServer = await openTestRelay(defaultServerPort)
  const page = await openDevice(browser)
  await startWithDatabase(page)
  const phrase = await page.getByTestId('recovery-phrase').innerText()
  const second = await openDevice(browser)
  await second.goto(`${origin}/start/restore`)
  await second.getByLabel('Obnovovací fráze').fill(phrase)
  await second.getByLabel('Heslo k frázi, pokud').fill(password)
  await button(second, 'Obnovit data').click()
  await expect(
    second.getByRole('heading', { name: 'Pod tímto heslem tu nic není' })
  ).toBeVisible()
  await button(second, 'Opravit údaje').click()
  await expect(second.getByLabel('Server AGORA.GRIPE')).toBeChecked()
  await defaultServer.stop()
})

test('lets the user correct a server that never answers', async ({
  browser
}) => {
  const page = await openDevice(browser)
  await startWithDatabase(page)
  const phrase = await page.getByTestId('recovery-phrase').innerText()
  const port = await findFreePort()
  const silentServer = createServer().listen(port)
  const second = await openDevice(browser)
  await restore(second, phrase, '', `ws://localhost:${port}`)
  await expect(
    second.getByRole('heading', { name: 'Obnovuji data' })
  ).toBeVisible()
  await button(second, 'Opravit údaje').click()
  await expect(second.getByLabel('Obnovovací fráze')).toHaveValue(phrase)
  expect(await second.evaluate(() => localStorage.getItem('auth_token'))).toBe(
    null
  )
  silentServer.close()
})
