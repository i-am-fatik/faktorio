import {
  type Browser,
  expect as playwrightExpect,
  type Page,
  test
} from '@playwright/test'
import {
  findFreePort,
  openTestGate,
  openTestRelay
} from '../../src/lib/local-db/openTestRelay'
import {
  client,
  contact,
  createDatabase,
  defaultServerPort,
  deleteDatabase,
  measureScreen,
  openButton,
  openDatabaseHeading,
  origin,
  reach,
  serveFrontend,
  stayOnDevice
} from './localDatabasePages'

const expect = playwrightExpect.configure({ timeout: 15_000 })

type Relay = Awaited<ReturnType<typeof openTestRelay>>
let server: Awaited<ReturnType<typeof serveFrontend>>
let old: Relay
let next: Relay

const janasPassword = 'jana louka potok'
const petrsPassword = 'petr skala jezero'

test.beforeAll(async () => {
  server = await serveFrontend()
})
test.describe.configure({ timeout: 90_000 })
test.afterAll(() => server.close())
test.beforeEach(async () => {
  old = await openTestRelay(defaultServerPort)
  next = await openTestRelay(await findFreePort())
})
test.afterEach(() => Promise.all([old.stop(), next.stop()]))

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })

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
  return { page, readWritten }
}

const offer = (page: Page) =>
  page
    .getByRole('alert')
    .filter({ hasText: 'Ostatní s vaší frází používají jiné servery' })

const serverRow = (page: Page, address: string) =>
  page
    .getByRole('listitem')
    .filter({ hasText: address })
    .filter({ hasText: 'Stav:' })

const openSettings = async (page: Page) => {
  await page.goto(`${origin}/local-dbs`)
  await page.getByText('Nastavení synchronizace').click()
}

const expectServers = async (page: Page, addresses: string[]) => {
  await page.goto(`${origin}/local-dbs`)
  for (const address of addresses) {
    await expect(serverRow(page, address)).toContainText('synchronizováno')
  }
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Stav:' })
  ).toHaveCount(addresses.length)
  await expect(serverRow(page, addresses[0])).toContainText('Hlavní')
}

const answerDialogs = (page: Page, answers: boolean[]) => {
  const asked: string[] = []
  page.on('dialog', (dialog) => {
    asked.push(dialog.message())
    void (answers[asked.length - 1] ? dialog.accept() : dialog.dismiss())
  })
  return asked
}

const addContact = async (page: Page, name: string) => {
  await page.goto(`${origin}/contacts/new`)
  await page.getByLabel('Jméno').fill(name)
  await button(page, 'Přidat kontakt').click()
  await page.waitForURL(`${origin}/contacts`)
}

const chooseOwnDatabase = async (page: Page, phrase: string) => {
  await page.goto(`${origin}/start/restore`)
  await page.getByLabel('Založit vlastní databázi pod společnou frází').click()
  await page.getByLabel('Obnovovací fráze').fill(phrase)
}

const startOwn = async (
  page: Page,
  phrase: string,
  password: string,
  name = 'petr'
) => {
  await chooseOwnDatabase(page, phrase)
  await page.getByLabel('Vaše heslo', { exact: true }).fill(password)
  await page.getByLabel('Vaše heslo znovu').fill(password)
  await page.getByLabel('Název v tomto zařízení').fill(name)
  await button(page, 'Založit databázi').click()
  await page.waitForURL(`${origin}/start/details`)
}

const restoreOwn = async (page: Page, phrase: string, password: string) => {
  await page.goto(`${origin}/start/restore`)
  await page.getByLabel('Obnovovací fráze').fill(phrase)
  await page.getByLabel('Heslo k frázi, pokud ho databáze má').fill(password)
  await button(page, 'Obnovit data').click()
  await page.waitForURL(`${origin}/invoices`)
}

const createFamily = async (browser: Browser) => {
  const jana = await openDevice(browser)
  await createDatabase(jana.page, 'jana', janasPassword)
  const phrase = await jana.page.getByTestId('recovery-phrase').innerText()
  await expect(serverRow(jana.page, old.url)).toContainText('synchronizováno')
  return { jana, phrase }
}

const shareServers = async (page: Page) => {
  await button(page, 'Sdílet servery').click()
  await expect(page.getByText('Servery se ostatním nabídnou')).toBeVisible()
}

const shareNext = async (page: Page) => {
  await openSettings(page)
  await page.getByLabel('Adresa dalšího serveru').fill(next.url)
  await button(page, 'Přidat server').click()
  await expect(serverRow(page, next.url)).toContainText('synchronizováno')
  await page
    .getByRole('listitem')
    .filter({ hasText: next.url })
    .getByRole('button', { name: 'Zvolit jako hlavní' })
    .click()
  await expect(serverRow(page, next.url)).toContainText('Hlavní')
  await page.getByLabel(`Sdílet ${old.url}`).setChecked(false)
  await page.getByLabel(`Sdílet ${next.url}`).setChecked(true)
  await shareServers(page)
}

test('separates two people of one phrase and offers the servers of one to the other', async ({
  browser
}) => {
  const { jana, phrase } = await createFamily(browser)
  await addContact(jana.page, client)

  const petr = await openDevice(browser)
  await startOwn(petr.page, phrase, petrsPassword)
  await addContact(petr.page, 'Odběratel Beta')
  await expect(contact(petr.page, client)).toBeHidden()
  await openSettings(petr.page)
  await shareServers(petr.page)
  await openSettings(jana.page)
  expect(await jana.page.getByTestId('shared-number').innerText()).toBe(
    await petr.page.getByTestId('shared-number').innerText()
  )
  expect(await jana.page.getByTestId('database-number').innerText()).not.toBe(
    await petr.page.getByTestId('database-number').innerText()
  )

  await shareNext(jana.page)
  await petr.page.goto(`${origin}/invoices`)
  await expect(offer(petr.page)).toContainText(`Nové servery: ${next.url}`)
  await expect(offer(petr.page)).toContainText(`Odebrané servery: ${old.url}`)
  await expect(offer(petr.page)).toContainText(`Hlavní server: ${next.url}`)
  await petr.page.reload()
  await button(petr.page, 'Převzít nastavení').click()
  await expect(offer(petr.page)).toBeHidden()
  await expectServers(petr.page, [next.url])
  await expectServers(jana.page, [next.url, old.url])
  await jana.page.goto(`${origin}/contacts`)
  await expect(contact(jana.page, client)).toBeVisible()
  await expect(contact(jana.page, 'Odběratel Beta')).toBeHidden()

  const alone = await openDevice(browser)
  await alone.page.goto(`${origin}/start/restore`)
  await alone.page.getByLabel('Obnovovací fráze').fill(phrase)
  await button(alone.page, 'Obnovit data').click()
  await expect(
    alone.page.getByRole('heading', { name: 'Server nic neměl' })
  ).toBeVisible()
  await expect(
    alone.page.getByRole('link', { name: 'Pokračovat s prázdnou databází' })
  ).toBeVisible()
  await expect(button(alone.page, 'Opravit údaje')).toBeVisible()
  await expect(alone.page.getByText(next.url)).toBeHidden()

  for (const { readWritten } of [jana, petr, alone]) {
    const written = await readWritten()
    for (const secret of [phrase, janasPassword, petrsPassword]) {
      expect(written).not.toContain(secret)
    }
  }
})

const shortenMinute = (page: Page) =>
  page.addInitScript(() => {
    const wait = window.setTimeout
    window.setTimeout = ((run: () => void, time?: number) =>
      wait(run, time === 60_000 ? 2_000 : time)) as typeof window.setTimeout
  })

test('keeps an answered offer away until the main server is silent', async ({
  browser
}) => {
  const { jana, phrase } = await createFamily(browser)
  const { page: petr } = await openDevice(browser)
  await shortenMinute(petr)
  await startOwn(petr, phrase, petrsPassword)
  await expectServers(petr, [old.url])
  const { page: phone } = await openDevice(browser)
  await restoreOwn(phone, phrase, petrsPassword)

  await shareNext(jana.page)
  await petr.setViewportSize({ width: 375, height: 800 })
  await petr.goto(`${origin}/invoices`)
  await expect(offer(petr)).toBeVisible()
  await expect(offer(phone)).toBeVisible()
  expect(await measureScreen(petr)).toMatchObject({
    overflow: 0,
    cutTexts: 0,
    fieldsWithoutLabel: 0
  })
  await reach(petr, button(petr, 'Nechat moje'))
  await petr.keyboard.press('Enter')
  await expect(offer(petr)).toBeHidden()
  await expect(petr.getByRole('heading', { name: 'Faktury' })).toBeFocused()
  await expect(offer(phone)).toBeHidden()
  await petr.reload()
  await expect(petr.getByRole('heading', { name: 'Faktury' })).toBeVisible()
  await expect(offer(petr)).toBeHidden()

  await petr.goto(`${origin}/local-dbs`)
  await expect(petr.getByText('Necháváte si své servery')).toBeVisible()
  await expect(button(petr, 'Převzít nastavení')).toBeVisible()
  await expect(button(petr, 'Nechat moje')).toBeHidden()

  await petr.goto(`${origin}/invoices`)
  await expect(petr.getByRole('status')).toHaveText('Synchronizováno')
  await old.stop()
  await expect(petr.getByRole('status')).toHaveText('Server nedostupný')
  await expect(
    petr.getByText(`Hlavní server ${old.url} neodpovídá`)
  ).toBeVisible()
  await petr.getByLabel(`Odebrat i můj server ${old.url}`).click()
  await button(petr, 'Převzít nastavení').click()
  await expect(
    petr.getByText('Přechod na nové servery čeká na vás')
  ).toBeVisible({ timeout: 30_000 })
  await button(petr, 'Přejít i tak').click()
  await expect(petr.getByText('na nové servery')).toBeHidden()
  await expectServers(petr, [next.url])
  old = await openTestRelay(defaultServerPort)
})

test('waits for a new server and lets the user cancel', async ({ browser }) => {
  const { jana, phrase } = await createFamily(browser)
  const { page: petr } = await openDevice(browser)
  await startOwn(petr, phrase, petrsPassword)
  await expectServers(petr, [old.url])
  await shareNext(jana.page)
  await petr.goto(`${origin}/local-dbs`)
  await expect(offer(petr)).toBeVisible()
  await next.stop()
  await button(petr, 'Převzít nastavení').click()
  const move = petr
    .getByRole('alert')
    .filter({ hasText: 'Přecházíte na nové servery' })
  await expect(move).toContainText(`${next.url}: nedostupný`)
  await petr.getByText('Nastavení synchronizace').click()
  await expect(petr.getByText('Servery půjde změnit')).toBeVisible()
  await expect(petr.getByLabel('Adresa dalšího serveru')).toBeHidden()
  await button(petr, 'Zrušit přechod').click()
  await expect(move).toBeHidden()
  await expectServers(petr, [old.url])
  next = await openTestRelay(await findFreePort())
})

test('asks whether to share a change of a shared server', async ({
  browser
}) => {
  const { jana, phrase } = await createFamily(browser)
  await shareNext(jana.page)
  const { page: petr } = await openDevice(browser)
  await startOwn(petr, phrase, petrsPassword)
  await expectServers(petr, [next.url])

  const third = await openTestRelay(await findFreePort())
  await openSettings(petr)
  const asked = answerDialogs(petr, [true])
  await petr.getByLabel('Adresa dalšího serveru').fill(third.url)
  await button(petr, 'Přidat server').click()
  await expect(serverRow(petr, third.url)).toContainText('synchronizováno')
  expect(asked).toHaveLength(1)
  expect(asked[0]).toContain(`${next.url}, ${third.url}`)
  await jana.page.goto(`${origin}/invoices`)
  await expect(offer(jana.page)).toContainText(`Nové servery: ${third.url}`)
  await third.stop()
})

test('starts an own database only with a password, which can be generated', async ({
  browser
}) => {
  const { phrase } = await createFamily(browser)
  const { page } = await openDevice(browser)
  await page.setViewportSize({ width: 375, height: 800 })
  await chooseOwnDatabase(page, phrase)
  const password = page.getByLabel('Vaše heslo', { exact: true })
  const again = page.getByLabel('Vaše heslo znovu')
  const start = button(page, 'Založit databázi')
  await start.click()
  await expect(page.getByText('Vlastní databáze potřebuje heslo')).toBeVisible()
  await password.fill('kratke')
  await again.fill('kratke')
  await start.click()
  await expect(page.getByText('Heslo musí mít alespoň 12 znaků.')).toBeVisible()
  await again.fill('jine')
  await start.click()
  await expect(page.getByText('Hesla se liší.')).toBeVisible()
  await button(page, 'Vygenerovat heslo').click()
  await expect(page.getByText('Hesla se liší.')).toBeHidden()
  await expect(password).toHaveAttribute('type', 'text')
  const generated = await password.inputValue()
  expect(generated).toHaveLength(23)
  await expect(again).toHaveValue(generated)
  expect(await measureScreen(page)).toEqual({
    overflow: 0,
    cutTexts: 0,
    mainActions: 1,
    fieldsWithoutLabel: 0
  })
  await start.click()
  await page.waitForURL(`${origin}/start/details`)

  const { page: phone } = await openDevice(browser)
  await addContact(page, client)
  await restoreOwn(phone, phrase, generated)
  await phone.goto(`${origin}/contacts`)
  await expect(contact(phone, client)).toBeVisible()
})

const nothingHere = (page: Page) =>
  page.getByRole('heading', { name: 'Pod tímto heslem tu nic není' })

const restoreNothing = async (
  page: Page,
  phrase: string,
  password = petrsPassword
) => {
  await page.goto(`${origin}/start/restore`)
  await page.getByLabel('Obnovovací fráze').fill(phrase)
  await page.getByLabel('Heslo k frázi, pokud ho databáze má').fill(password)
  await button(page, 'Obnovit data').click()
}

const startAgainWith = async (page: Page, password: string) => {
  await page.getByLabel('Heslo znovu').fill(password)
  await button(page, 'Založit databázi').click()
}

test('starts a database with the shared servers after a password without data', async ({
  browser
}) => {
  const gate = await openTestGate(next.url, await findFreePort())
  next = { ...next, url: gate.url }
  const { jana, phrase } = await createFamily(browser)
  await addContact(jana.page, client)
  await openSettings(jana.page)
  await shareNext(jana.page)

  await expectServers(jana.page, [next.url, old.url])
  const connectedBefore = gate.handshakes.length

  const petr = await openDevice(browser)
  await petr.page.setViewportSize({ width: 375, height: 700 })
  await restoreNothing(petr.page, phrase)
  await expect(nothingHere(petr.page)).toBeVisible()
  await expect(
    petr.page.getByText(`používají servery: ${next.url}`)
  ).toBeVisible()
  await expect(petr.page.getByText(`Hlavní server: ${next.url}`)).toBeVisible()
  expect(await measureScreen(petr.page)).toEqual({
    overflow: 0,
    cutTexts: 0,
    mainActions: 1,
    fieldsWithoutLabel: 0
  })

  await startAgainWith(petr.page, 'petr skala potok')
  await expect(petr.page.getByText('Heslo se liší')).toBeVisible()
  await expect(button(petr.page, 'Opravit údaje')).toBeEnabled()
  await button(petr.page, 'Založit databázi').click()
  await expect(petr.page.getByText('Heslo se liší')).toBeVisible()
  expect(gate.handshakes).toHaveLength(connectedBefore)

  await petr.page.getByLabel(`Odebrat i můj server ${old.url}`).focus()
  await petr.page.keyboard.press('Space')
  await petr.page.getByLabel('Heslo znovu').fill(petrsPassword)
  await petr.page.keyboard.press('Enter')
  await petr.page.waitForURL(`${origin}/start/details`)
  await expectServers(petr.page, [next.url])
  await petr.page.goto(`${origin}/contacts`)
  await expect(
    petr.page.getByRole('heading', { name: 'Kontakty' })
  ).toBeVisible()
  await expect(contact(petr.page, client)).toBeHidden()
  const written = await petr.readWritten()
  for (const secret of [phrase, petrsPassword]) {
    expect(written).not.toContain(secret)
  }
})

test('starts a database with the entered server when nobody shares', async ({
  browser
}) => {
  const { phrase } = await createFamily(browser)
  const { page } = await openDevice(browser)
  await restoreNothing(page, phrase)
  await expect(page.getByText('zatím nikdo servery nesdílí')).toBeVisible()
  await startAgainWith(page, petrsPassword)
  await page.waitForURL(`${origin}/start/details`)
  await expectServers(page, [old.url])
  await expect(page.getByText('nic neměl')).toBeHidden()
})

test('starts without the shared settings and offers them once they arrive', async ({
  browser
}) => {
  const { jana, phrase } = await createFamily(browser)
  await shareNext(jana.page)
  const sharedNumber = await jana.page.getByTestId('shared-number').innerText()
  await old.stop()
  let isSharedAllowed = false
  old = await openTestRelay(
    defaultServerPort,
    () => true,
    (ownerId) => isSharedAllowed || ownerId !== sharedNumber
  )
  const { page } = await openDevice(browser)
  await restoreNothing(page, phrase)
  await expect(page.getByText('Hledám servery')).toBeVisible()
  await startAgainWith(page, petrsPassword)
  await page.waitForURL(`${origin}/start/details`)
  isSharedAllowed = true
  await expect(serverRow(jana.page, old.url)).toContainText('synchronizováno')
  await page.goto(`${origin}/invoices`)
  await expect(offer(page)).toContainText(`Nové servery: ${next.url}`)
})

test('starts no database under a short password', async ({ browser }) => {
  const { jana, phrase } = await createFamily(browser)
  await shareNext(jana.page)
  const { page } = await openDevice(browser)
  await restoreNothing(page, phrase, 'kratke')
  await expect(page.getByText('má méně než 12 znaků')).toBeVisible()
  await page.reload()
  await expect(page.getByText('má méně než 12 znaků')).toBeVisible()
  await expect(button(page, 'Založit databázi')).toBeHidden()
  await expect(page.getByText(next.url)).toBeHidden()
  await button(page, 'Opravit údaje').click()
  await expect(page.getByLabel('Obnovovací fráze')).toHaveValue(phrase)
})

test('keeps the servers of data written before the user confirms', async ({
  browser
}) => {
  const { jana, phrase } = await createFamily(browser)
  await shareNext(jana.page)
  const { page } = await openDevice(browser)
  await restoreNothing(page, phrase)
  await expect(page.getByText(`Hlavní server: ${next.url}`)).toBeVisible()
  await old.stop()
  await expect(page.getByRole('status')).toHaveText('Server nedostupný')
  const otherTab = await page.context().newPage()
  await addContact(otherTab, 'Odběratel Beta')
  await otherTab.close()

  await startAgainWith(page, petrsPassword)
  await page.waitForURL(`${origin}/invoices`)
  await expect(offer(page)).toContainText(`Nové servery: ${next.url}`)
  old = await openTestRelay(defaultServerPort)
  await expectServers(page, [old.url])
  await page.goto(`${origin}/contacts`)
  await expect(contact(page, 'Odběratel Beta')).toBeVisible()
})

test('shows the data that arrives while the user decides', async ({
  browser
}) => {
  const { phrase } = await createFamily(browser)
  const phone = await openDevice(browser)
  await restoreNothing(phone.page, phrase)
  await expect(nothingHere(phone.page)).toBeVisible()
  const notebook = await openDevice(browser)
  await startOwn(notebook.page, phrase, petrsPassword)
  await addContact(notebook.page, 'Odběratel Beta')
  await phone.page.waitForURL(`${origin}/invoices`)
})

test('offers the shared servers in an empty database that was left', async ({
  browser
}) => {
  const { jana, phrase } = await createFamily(browser)
  await shareNext(jana.page)
  const { page } = await openDevice(browser)
  await restoreNothing(page, phrase)
  await expect(nothingHere(page)).toBeVisible()
  await page.goto(`${origin}/invoices`)
  await expect(offer(page)).toContainText(`Nové servery: ${next.url}`)
  await button(page, 'Převzít nastavení').click()
  await expect(offer(page)).toBeHidden()
  await expectServers(page, [next.url, old.url])
})

test('finishes the start once the server answers, also after a reload', async ({
  browser
}) => {
  const { jana, phrase } = await createFamily(browser)
  await shareNext(jana.page)
  const gatePort = await findFreePort()
  const { page: petr } = await openDevice(browser)
  await chooseOwnDatabase(petr, phrase)
  await petr.getByLabel('Vaše heslo', { exact: true }).fill(petrsPassword)
  await petr.getByLabel('Vaše heslo znovu').fill(petrsPassword)
  await petr.getByLabel('Vlastní server').click()
  await petr
    .getByLabel('Adresa vlastního serveru')
    .fill(`ws://localhost:${gatePort}/`)
  await button(petr, 'Založit databázi').click()
  await petr.waitForURL(`${origin}/start/details`)
  await addContact(petr, client)
  await petr.reload()
  await expect(petr.getByRole('status')).toHaveText('Server nedostupný')
  const gate = await openTestGate(old.url, gatePort)
  await expect(petr.getByRole('status')).toHaveText('Synchronizováno', {
    timeout: 40_000
  })
  await expectServers(petr, [next.url])
  await petr.goto(`${origin}/contacts`)
  await expect(contact(petr, client)).toBeVisible()
  gate.stop()
})

const countStores = (page: Page) =>
  page.evaluate(async () => {
    const root: any = await navigator.storage.getDirectory()
    let count = 0
    for await (const [name, { kind }] of root.entries()) {
      count += kind === 'directory' && name.includes('FaktorioShared') ? 1 : 0
    }
    return count
  })

test('deletes the shared copy with the last database that uses it', async ({
  browser
}) => {
  const { jana, phrase } = await createFamily(browser)
  await startOwn(jana.page, phrase, petrsPassword)
  await jana.page.goto(`${origin}/local-dbs`)
  await expect(openDatabaseHeading(jana.page, 'petr')).toBeVisible()
  await openSettings(jana.page)
  await shareServers(jana.page)
  expect(await countStores(jana.page)).toBe(1)

  await deleteDatabase(jana.page, 'petr')
  expect(await countStores(jana.page)).toBe(1)
  await openButton(jana.page, 'jana').click()
  await expect(
    jana.page.getByRole('heading', { name: 'Faktury' })
  ).toBeVisible()
  await openSettings(jana.page)
  await expect(jana.page.getByTestId('shared-number')).toBeVisible()
  await jana.page.goto(`${origin}/local-dbs`)
  await deleteDatabase(jana.page, 'jana')
  await expect.poll(() => countStores(jana.page)).toBe(0)
  expect(
    await jana.page.evaluate(() => Object.keys(localStorage).join())
  ).not.toContain('faktorio_shared_settings_')
})

test('connects to no server once sync is turned off', async ({ browser }) => {
  const gate = await openTestGate(old.url, await findFreePort())
  const { jana } = await createFamily(browser)
  await openSettings(jana.page)
  await jana.page.getByLabel('Adresa dalšího serveru').fill(gate.url)
  await button(jana.page, 'Přidat server').click()
  await expect(serverRow(jana.page, gate.url)).toContainText('synchronizováno')
  await shareServers(jana.page)
  expect(gate.countOpened()).toBeGreaterThan(0)
  await button(jana.page, 'Vypnout synchronizaci').click()
  await expect.poll(gate.countOpened).toBe(0)
  await jana.page.waitForTimeout(3000)
  expect(gate.countOpened()).toBe(0)
  gate.stop()
})

test('tells the secret path of a shared server to nobody else', async ({
  browser
}) => {
  const secret = 'tajna-cesta-9f3a'
  const gate = await openTestGate(old.url, await findFreePort())
  const { jana, phrase } = await createFamily(browser)
  await openSettings(jana.page)
  for (const address of [gate.url, `${next.url}${secret}/`]) {
    await jana.page.getByLabel('Adresa dalšího serveru').fill(address)
    await button(jana.page, 'Přidat server').click()
    await expect(serverRow(jana.page, address)).toContainText('synchronizováno')
  }
  await shareServers(jana.page)

  const petr = await openDevice(browser)
  await startOwn(petr.page, phrase, petrsPassword)
  await expectServers(petr.page, [old.url, gate.url, `${next.url}${secret}/`])
  expect(gate.handshakes.length).toBeGreaterThan(1)
  expect(gate.handshakes.join()).not.toContain(secret)
  expect(old.readStored()).not.toContain(secret)
  for (const { page, readWritten } of [jana, petr]) {
    const addresses = await page.evaluate(() => JSON.stringify(localStorage))
    expect((await readWritten()).replace(addresses, '')).not.toMatch(
      new RegExp(`https?://[^ ]*${secret}`)
    )
  }
  gate.stop()
})

test('offers no sharing in a database without a password', async ({
  browser
}) => {
  const { page } = await openDevice(browser)
  await createDatabase(page, 'bez-hesla')
  await expect(serverRow(page, old.url)).toContainText('synchronizováno')
  await openSettings(page)
  await expect(page.getByLabel('Adresa dalšího serveru')).toBeVisible()
  await expect(button(page, 'Sdílet servery')).toBeHidden()
  await expect(page.getByTestId('shared-number')).toBeHidden()
})

test('lets the user correct the server of an own database', async ({
  browser
}) => {
  const { phrase } = await createFamily(browser)
  const { page } = await openDevice(browser)
  await chooseOwnDatabase(page, phrase)
  await page.getByLabel('Vaše heslo', { exact: true }).fill(petrsPassword)
  await page.getByLabel('Vaše heslo znovu').fill(petrsPassword)
  await page.getByLabel('Vlastní server').click()
  await page
    .getByLabel('Adresa vlastního serveru')
    .fill(`ws://localhost:${await findFreePort()}/`)
  await button(page, 'Založit databázi').click()
  await page.waitForURL(`${origin}/start/details`)
  await openSettings(page)
  await page.getByLabel('Opravit adresu serveru').fill(old.url)
  await button(page, 'Použít adresu').click()
  await expect(serverRow(page, old.url)).toContainText('synchronizováno')
  await expect(page.getByLabel('Adresa dalšího serveru')).toBeVisible()
})

test('opens the invoices when the shared settings do not open', async ({
  browser
}) => {
  const { jana } = await createFamily(browser)
  await addContact(jana.page, client)
  await jana.page.goto(`${origin}/robots.txt`)
  const held = await jana.page.evaluate(async () => {
    const root: any = await navigator.storage.getDirectory()
    const handles: unknown[] = []
    const holdAll = async (parent: any) => {
      for await (const entry of parent.values()) {
        if (entry.kind === 'directory') {
          await holdAll(entry)
        } else {
          const writable = await entry.createWritable({ mode: 'exclusive' })
          handles.push(writable)
        }
      }
    }
    for await (const [name, entry] of root.entries()) {
      if (name.includes('FaktorioShared')) {
        await holdAll(entry)
      }
    }
    Object.assign(window, { handles })
    return handles.length
  })
  expect(held).toBeGreaterThan(0)
  const page = await jana.page.context().newPage()
  await page.goto(`${origin}/contacts`)
  await expect(contact(page, client)).toBeVisible({ timeout: 40_000 })
  await openSettings(page)
  await expect(page.getByTestId('shared-number')).toBeHidden()
})
