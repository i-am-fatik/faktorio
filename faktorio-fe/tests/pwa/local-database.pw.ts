import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import initSqlJs from 'sql.js'
import { build, preview, type PreviewServer } from 'vite'

const frontend = fileURLToPath(new URL('../../', import.meta.url))
const migrations = fileURLToPath(
  new URL('../../../faktorio-db/drizzle/', import.meta.url)
)
const outDir = path.join(tmpdir(), 'faktorio-local-database')
const fileName = 'firma.sqlite'
const apiHost = 'api.example.test'
const client = 'Odběratel Alfa'
const description = 'Vývoj tajného projektu'
const today = new Date().toISOString().slice(0, 10)
const localUser = {
  id: 'old-user',
  name: 'Jan Novák',
  email: '',
  passwordHash: null,
  pictureUrl: null,
  googleId: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z'
}
const registeredCompany = {
  ico: '12345678',
  obchodniJmeno: 'Registr s.r.o.',
  sidlo: {
    kodStatu: 'CZ',
    nazevStatu: 'Česká republika',
    kodKraje: 1,
    nazevKraje: 'Kraj',
    kodObce: 1,
    nazevObce: 'Brno',
    cisloDomovni: 1,
    kodCastiObce: 1,
    nazevCastiObce: 'Část',
    kodAdresnihoMista: 1,
    psc: 30100,
    textovaAdresa: 'Část 1, Brno',
    typCisloDomovni: 1,
    standardizaceAdresy: true
  },
  pravniForma: '112',
  datumVzniku: '2026-01-01',
  datumAktualizace: '2026-01-01',
  icoId: '1',
  adresaDorucovaci: { radekAdresy1: 'Část 1' },
  primarniZdroj: 'ros',
  czNace: []
}
let server: PreviewServer
let origin: string
let sentElsewhere: string[]

const createOldDatabase = async (sharedNumbers: string[] = []) => {
  const database = new (await initSqlJs()).Database()
  database.run('CREATE TABLE __migrations (name TEXT PRIMARY KEY NOT NULL)')
  for (const file of (await readdir(migrations)).sort()) {
    if (file.endsWith('.sql')) {
      database.run(await readFile(path.join(migrations, file), 'utf8'))
      database.run('INSERT INTO __migrations VALUES (?)', [
        `migration${path.basename(file, '.sql')}`
      ])
    }
  }
  database.run('PRAGMA foreign_keys = OFF')
  database.run(
    `INSERT INTO contact (id, user_id, name, street, street2, city, zip, country, registration_no, vat_no, web)
     VALUES ('alfa', ?, ?, '', '', 'Brno', '', 'CZ', '', '', '')`,
    [localUser.id, client]
  )
  database.run(
    `INSERT INTO user_invoicing_detail (user_id, name, street, city, zip, country, registration_no)
     VALUES (?, ?, 'Dlouhá 1', 'Praha', '11000', 'CZ', '12345678')`,
    [localUser.id, localUser.name]
  )
  database.run('DROP INDEX invoice_user_id_number_unique')
  for (const [index, number] of sharedNumbers.entries()) {
    database.run(
      `INSERT INTO invoice (
         id, user_id, number, client_contact_id, client_name, client_street,
         client_city, your_name, your_street, your_city, your_zip, your_country,
         your_registration_no, your_vat_no, issued_on, taxable_fulfillment_due,
         due_in_days, due_on, payment_method, currency, subtotal, total,
         native_subtotal
       ) VALUES (
         ?, ?, ?, 'alfa', ?, '', 'Brno', 'Jan Novák', 'Dlouhá 1', 'Praha',
         '11000', 'CZ', '12345678', '', ?, ?, 14, ?, 'bank', 'CZK', 1000, 1000,
         1000
       )`,
      [`shared-${index}`, localUser.id, number, client, today, today, today]
    )
  }
  return [...database.export()]
}

const readOldFile = (page: Page) =>
  page.evaluate(async (name) => {
    const root = await navigator.storage.getDirectory()
    const file = await (await root.getFileHandle(name)).getFile()
    return [...new Uint8Array(await file.arrayBuffer())]
  }, fileName)

const leaveOldDatabase = async (page: Page, content: number[]) => {
  await page.goto(`${origin}/robots.txt`)
  await page.evaluate(
    async ({ content, fileName, localUser }) => {
      const root = await navigator.storage.getDirectory()
      const handle = await root.getFileHandle(fileName, { create: true })
      const writable = await handle.createWritable()
      await writable.write(new Uint8Array(content))
      await writable.close()
      localStorage.setItem('faktorio_local_db_files', `["${fileName}"]`)
      localStorage.setItem('faktorio_active_db', fileName)
      localStorage.setItem('faktorio_local_user', JSON.stringify(localUser))
      localStorage.setItem('auth_token', `local_${localUser.id}`)
      localStorage.setItem('auth_user', JSON.stringify(localUser))
    },
    { content, fileName, localUser }
  )
}

const stayOnDevice = (context: BrowserContext) =>
  context.route(
    (url) => url.origin !== origin,
    (route) => {
      const request = route.request()
      sentElsewhere.push(
        decodeURIComponent(request.url()) + (request.postData() ?? '')
      )
      return route.abort()
    }
  )

const createInvoice = async (page: Page, number: string) => {
  await page.goto(`${origin}/new-invoice`)
  await submitInvoice(page, number)
  await page.waitForURL(/\/invoices\/.+/)
}

const openForm = async (page: Page, number: string) => {
  await page.goto(`${origin}/invoices`)
  await page.getByRole('button', { name: `Akce pro fakturu ${number}` }).click()
  await page.getByRole('menuitem', { name: 'Editovat' }).click()
  await expect(page.getByPlaceholder('Cena/jedn.')).toBeVisible()
}

const submitPrice = async (page: Page, price: string) => {
  await page.getByPlaceholder('Cena/jedn.').fill(price)
  await page.getByRole('button', { name: 'Uložit' }).click()
}

const savePrice = async (page: Page, price: string) => {
  await submitPrice(page, price)
  await page.waitForURL(/\/invoices\/[^/]+$/)
}

const editInBothTabs = async (
  [page, other]: Page[],
  [price, otherPrice]: string[]
) => {
  await openForm(page, '2026-001')
  await openForm(other, '2026-001')
  await savePrice(other, otherPrice)
  await savePrice(page, price)
}

const submitInvoice = async (page: Page, number: string) => {
  await expect(page.getByTestId('contact-combobox')).toContainText(client)
  await page.getByLabel('Číslo faktury').fill(number)
  await page.getByPlaceholder('Popis položky').fill(description)
  await page.getByPlaceholder('Cena/jedn.').fill('1000')
  await page.getByRole('button', { name: 'Vytvořit fakturu' }).click()
}

const deleteInvoice = async (page: Page, number: string) => {
  await page.getByRole('button', { name: `Akce pro fakturu ${number}` }).click()
  await page.getByRole('menuitem', { name: 'Smazat' }).click()
  await page.getByRole('button', { name: 'Smazat' }).click()
}

const openContact = async (page: Page, name: string) => {
  await page.goto(`${origin}/contacts`)
  await page.getByRole('link', { name, exact: true }).click()
}

const deleteContact = async (page: Page, name: string) => {
  await openContact(page, name)
  await page.getByRole('button', { name: 'Smazat' }).click()
  await page
    .getByRole('dialog', { name: 'Opravdu chcete smazat kontakt' })
    .getByRole('button', { name: 'Smazat' })
    .click()
  await page.waitForURL(`${origin}/contacts`)
}

const saveDetails = async (page: Page) => {
  await page.getByRole('button', { name: 'Uložit' }).click()
  await expect(page.getByText('Údaje byly úspěšně uloženy')).toBeVisible()
  await page.reload()
}

const renameContact = async (page: Page, name: string, newName: string) => {
  await openContact(page, name)
  await page.getByLabel('Jméno').fill(newName)
  await page.getByRole('button', { name: 'Uložit' }).click()
  await expect(
    page.getByRole('link', { name: newName, exact: true })
  ).toBeVisible()
}

const deleteDatabase = async (page: Page) => {
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'Smazat' }).click()
}

const waitForOperation = (page: Page) =>
  page.waitForFunction(async () => {
    const { held } = await navigator.locks.query()
    return held?.some(({ name }) => name === 'faktorio-local-databases')
  })

const startCreatingDatabase = async (page: Page, name: string) => {
  await page.getByPlaceholder('Zadejte název databáze').fill(name)
  await page.getByRole('button', { name: 'Vytvořit .sqlite' }).click()
}

const exportDatabase = async (page: Page) => {
  await page.goto(`${origin}/local-dbs`)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export' }).click()
  ])
  const content = await readFile(await download.path())
  return new (await initSqlJs()).Database(content)
}

test.beforeAll(async () => {
  process.env.VITE_API_URL = `https://${apiHost}/trpc`
  process.chdir(frontend)
  await build({ logLevel: 'silent', build: { outDir, emptyOutDir: true } })
  server = await preview({
    logLevel: 'silent',
    build: { outDir },
    preview: { port: 0 }
  })
  origin = new URL(server.resolvedUrls!.local[0]).origin
})
test.describe.configure({ timeout: 60_000 })
test.afterAll(() => server.close())
test.beforeEach(async ({ context }) => {
  sentElsewhere = []
  await stayOnDevice(context)
})

test('keeps an old database, what was added and what was deleted', async ({
  page
}) => {
  const content = await createOldDatabase()
  await leaveOldDatabase(page, content)
  await createInvoice(page, '2026-001')
  await createInvoice(page, '2026-002')
  await page.goto(`${origin}/invoices`)
  await expect(page.getByRole('link', { name: '2026-001' })).toBeVisible()
  await deleteInvoice(page, '2026-001')
  await expect(page.getByText('Faktura smazána.')).toBeVisible({
    timeout: 15_000
  })

  await page.reload()
  await expect(page.getByRole('link', { name: '2026-002' })).toBeVisible()
  await expect(page.getByRole('link', { name: '2026-001' })).toBeHidden()
  const exported = await exportDatabase(page)
  expect(exported.exec('SELECT number FROM invoice')[0].values).toEqual([
    ['2026-002']
  ])
  expect(exported.exec('SELECT count(*) FROM invoice_item')[0].values).toEqual([
    [1]
  ])
  expect(await readOldFile(page)).toEqual(content)
  expect(sentElsewhere.join()).not.toContain(description)
})

test('shows the changes of another tab', async ({ context, page }) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/invoices`)
  const other = await context.newPage()
  await createInvoice(other, '2026-001')
  await expect(page.getByRole('link', { name: '2026-001' })).toBeVisible()

  await page.getByRole('button', { name: 'Akce pro fakturu 2026-001' }).click()
  await page.getByRole('menuitem', { name: 'Označit jako zaplacené' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await other.goto(`${origin}/invoices`)
  await deleteInvoice(other, '2026-001')
  await expect(page.getByRole('dialog')).toBeHidden({ timeout: 15_000 })
  await expect(page.getByRole('link', { name: '2026-001' })).toBeHidden()

  await createInvoice(page, '2026-002')
  await createInvoice(other, '2026-003')
  await page.goto(`${origin}/invoices`)
  await expect(page.getByRole('link', { name: '2026-002' })).toBeVisible()
  await expect(page.getByRole('link', { name: '2026-003' })).toBeVisible()
})

test('downloads Evolu only for a local database', async ({ page }) => {
  const evoluFiles: string[] = []
  page.on('request', (request) => {
    if (/localDatabases|sqlite3|(Db|Shared)\.worker/.test(request.url())) {
      evoluFiles.push(request.url())
    }
  })
  await page.goto(origin)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(evoluFiles).toEqual([])

  await page.goto(`${origin}/local-dbs`)
  await expect.poll(() => evoluFiles.length).toBeGreaterThan(2)
})

test('works without a connection', async ({ context, page }) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/invoices`)
  await page.evaluate(() => navigator.serviceWorker.ready)
  const newInvoice = page.getByRole('link', { name: 'Vystavit fakturu' })
  await expect(newInvoice).toBeVisible()
  await context.setOffline(true)
  await page.waitForFunction(() => !navigator.onLine)
  await newInvoice.click()
  await submitInvoice(page, '2026-001')
  await page.waitForURL(/\/invoices\/.+/)

  await page.goto(`${origin}/invoices`)
  await expect(page.getByRole('link', { name: '2026-001' })).toBeVisible()
})

test('imports a file once and forgets a deleted database', async ({ page }) => {
  await page.goto(`${origin}/local-dbs`)
  const file = {
    name: 'import.sqlite',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(await createOldDatabase())
  }
  const fileInput = page.getByLabel('Importovat databázi (.sqlite)')
  await fileInput.setInputFiles(file)
  await expect(page.getByText('byla úspěšně importována')).toBeVisible()
  await fileInput.setInputFiles([])
  await fileInput.setInputFiles(file)
  await expect(page.getByText("'import.sqlite' již existuje")).toBeVisible()

  await page.getByRole('button', { name: 'Načíst' }).click()
  await expect(page.getByText('Aktivní databáze:')).toBeVisible()
  await page.goto(`${origin}/contacts`)
  await expect(page.getByText(client).first()).toBeVisible()

  await page.goto(`${origin}/local-dbs`)
  page.on('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: 'Smazat' }).click()
  await expect(page.getByText('Nebyly nalezeny žádné')).toBeVisible()
  await page.goto(`${origin}/local-dbs`)
  await expect(page.getByText('Nebyly nalezeny žádné')).toBeVisible()
})

test('lets the user decide between two versions of an invoice', async ({
  context,
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await createInvoice(page, '2026-001')
  const other = await context.newPage()
  await editInBothTabs([page, other], ['3000', '2000'])
  const [notice, otherNotice] = [page, other].map((tab) =>
    tab.getByText('Tato faktura má víc různých verzí')
  )
  await expect(notice).toBeVisible()
  await expect(otherNotice).toBeVisible()
  await page.getByRole('button', { name: 'Platí verze 2' }).click()
  await expect(notice).toBeHidden()
  await expect(otherNotice).toBeHidden()

  await editInBothTabs([page, other], ['5000', '4000'])
  await page.goto(`${origin}/invoices`)
  await page.getByRole('link', { name: 'Porovnat verze' }).click()
  await page
    .getByRole('button', { name: 'Nechat obě, verze 2 dostane číslo 2026-002' })
    .click()
  await expect(notice).toBeHidden()
  await page.goto(`${origin}/invoices`)
  await expect(page.getByRole('link', { name: '2026-001' })).toBeVisible()
  await expect(page.getByRole('link', { name: '2026-002' })).toBeVisible()
})

test('offers a free number to invoices that share one', async ({ page }) => {
  await leaveOldDatabase(
    page,
    await createOldDatabase(['2026-002', '2026-002'])
  )
  await page.goto(`${origin}/invoices`)
  await expect(page.getByText('Číslo 2026-002 má víc faktur')).toBeVisible()
  await page
    .getByRole('button', { name: 'Přečíslovat na 2026-003' })
    .first()
    .click()
  await expect(page.getByText('Číslo 2026-002 má víc faktur')).toBeHidden()
  await expect(page.getByRole('link', { name: '2026-002' })).toBeVisible()
  await expect(page.getByRole('link', { name: '2026-003' })).toBeVisible()
})

test('tells the user why an invoice was not saved', async ({
  context,
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await createInvoice(page, '2026-001')
  await page.goto(`${origin}/new-invoice`)
  await submitInvoice(page, '2026-001')
  await expect(page.getByText('UNIQUE constraint failed')).toBeVisible()

  await openForm(page, '2026-001')
  const other = await context.newPage()
  await other.goto(`${origin}/invoices`)
  await deleteInvoice(other, '2026-001')
  await expect(other.getByText('Faktura smazána.')).toBeVisible({
    timeout: 15_000
  })
  const messages: string[] = []
  page.on('dialog', (dialog) => {
    messages.push(dialog.message())
    return dialog.accept()
  })
  await submitPrice(page, '2000')
  expect(messages).toEqual(['Faktura nebyla nalezena'])
  await expect(page.getByPlaceholder('Cena/jedn.')).toHaveValue('2000')
})

test('leaves a local database that was deleted in another tab', async ({
  context,
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/invoices`)
  await expect(page.getByLabel('Rok')).toBeVisible()
  const other = await context.newPage()
  await other.goto(`${origin}/local-dbs`)
  await deleteDatabase(other)

  for (const tab of [page, other]) {
    await expect(tab.getByText('Nebyly nalezeny žádné')).toBeVisible()
  }
  await page.reload()
  await expect(page.getByText('Nebyly nalezeny žádné')).toBeVisible()
})

test('says that a database did not open and sends nothing', async ({
  page
}) => {
  await leaveOldDatabase(page, [1, 2, 3])
  await page.goto(`${origin}/invoices`)
  await expect(
    page.getByText(`Lokální databázi ${fileName} se nepodařilo otevřít`)
  ).toBeVisible()
  expect(sentElsewhere.join()).not.toContain(apiHost)
  await page.getByRole('button', { name: 'Přejít na seznam databází' }).click()
  await expect(page.getByText(fileName)).toBeVisible()
  expect(await readOldFile(page)).toEqual([1, 2, 3])
})

test('keeps an import while a slower tab creates a database', async ({
  context,
  page
}) => {
  const other = await context.newPage()
  const otherDevTools = await context.newCDPSession(other)
  await otherDevTools.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  for (const tab of [page, other]) {
    await tab.goto(`${origin}/local-dbs`)
    await expect(tab.getByText('Nebyly nalezeny žádné')).toBeVisible()
  }
  const numbers = Array.from({ length: 300 }, (_, index) => `A-${index}`)
  await page.getByLabel('Importovat databázi (.sqlite)').setInputFiles({
    name: 'import.sqlite',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(await createOldDatabase(numbers))
  })
  await waitForOperation(page)
  await startCreatingDatabase(other, 'druha')
  await expect(page.getByText('byla úspěšně importována')).toBeVisible()
  await expect(other.getByText('byla úspěšně vytvořena')).toBeVisible()

  await page.reload()
  await expect(page.getByText('import.sqlite')).toBeVisible()
  await expect(page.getByText('druha.sqlite')).toBeVisible()
})

test('imports a file again after an interrupted import', async ({ page }) => {
  const numbers = Array.from({ length: 1500 }, (_, index) => `A-${index}`)
  const file = {
    name: 'import.sqlite',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(await createOldDatabase(numbers))
  }
  const fileInput = page.getByLabel('Importovat databázi (.sqlite)')
  await page.goto(`${origin}/local-dbs`)
  await fileInput.setInputFiles(file)
  await waitForOperation(page)
  await page.reload()
  await expect(page.getByText('Nebyly nalezeny žádné')).toBeVisible()

  await fileInput.setInputFiles(file)
  await expect(page.getByText('byla úspěšně importována')).toBeVisible({
    timeout: 30_000
  })
  const exported = await exportDatabase(page)
  expect(exported.exec('SELECT count(*) FROM invoice')[0].values).toEqual([
    [1500]
  ])
})

test('keeps what the user typed when another tab saves', async ({
  context,
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await createInvoice(page, '2026-001')
  const invoiceId = page.url().split('/').pop()
  const other = await context.newPage()

  await page.goto(`${origin}/new-invoice?duplicateFrom=${invoiceId}`)
  await expect(page.getByPlaceholder('Cena/jedn.')).toHaveValue('1000')
  await page.getByPlaceholder('Cena/jedn.').fill('7777')
  await renameContact(other, client, 'Odběratel Beta')
  await expect(page.getByTestId('contact-combobox')).toContainText('Beta')
  await expect(page.getByPlaceholder('Cena/jedn.')).toHaveValue('7777')

  await openContact(page, 'Odběratel Beta')
  await page.getByLabel('Město').fill('Ostrava')
  await renameContact(other, 'Odběratel Beta', 'Odběratel Gama')
  await expect(page.getByLabel('Jméno')).toHaveValue('Odběratel Gama')
  await expect(page.getByLabel('Město')).toHaveValue('Ostrava')

  await page.goto(`${origin}/contacts/new`)
  await page.getByLabel('Jméno').fill('Odběratel Delta')
  await renameContact(other, 'Odběratel Gama', 'Odběratel Alfa')
  await expect(page.getByText('Odběratel Alfa')).toBeVisible()
  await expect(page.getByLabel('Jméno')).toHaveValue('Odběratel Delta')
})

test('says that an open invoice was deleted in another tab', async ({
  context,
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await createInvoice(page, '2026-001')
  const other = await context.newPage()
  await other.goto(`${origin}/invoices`)
  await deleteInvoice(other, '2026-001')
  await expect(page.getByText('Tato faktura už neexistuje.')).toBeVisible({
    timeout: 15_000
  })
  await page.getByRole('link', { name: 'Přejít na seznam faktur' }).click()
  await expect(page.getByLabel('Rok')).toBeVisible()
})

test('keeps registry data together when another tab saves', async ({
  context,
  page
}) => {
  await page.route('https://ares.gov.cz/**', (route) =>
    route.fulfill({ json: registeredCompany })
  )
  await leaveOldDatabase(page, await createOldDatabase())
  await openContact(page, client)
  await page.getByLabel('IČO').fill(registeredCompany.ico)
  await page.getByRole('button', { name: 'Načíst z ARES' }).click()
  await expect(page.getByLabel('Jméno')).toHaveValue('Registr s.r.o.')

  const other = await context.newPage()
  await openContact(other, client)
  await other.getByLabel('Město').fill('Ostrava')
  await other.getByLabel('Web').fill('https://example.test')
  await other.getByRole('button', { name: 'Uložit' }).click()
  await expect(page.getByLabel('Web')).toHaveValue('https://example.test')
  await expect(page.getByLabel('Jméno')).toHaveValue('Registr s.r.o.')
  await expect(page.getByLabel('Město')).toHaveValue('Brno')

  await deleteContact(other, client)
  await expect(page.getByLabel('Jméno')).toBeHidden()
})

test('keeps invoice forms open when the last contact is deleted', async ({
  context,
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await createInvoice(page, '2026-001')
  await openForm(page, '2026-001')
  const started = await context.newPage()
  await started.goto(`${origin}/new-invoice`)
  for (const tab of [page, started]) {
    await tab.getByPlaceholder('Cena/jedn.').fill('7777')
  }
  const other = await context.newPage()
  await other.goto(`${origin}/my-details`)
  await other.getByLabel('IČO').fill('')
  await saveDetails(other)
  await deleteContact(other, client)

  for (const tab of [page, started]) {
    await expect(tab.getByTestId('contact-combobox')).not.toContainText(client)
    await expect(tab.getByPlaceholder('Cena/jedn.')).toHaveValue('7777')
  }
})

test('opens an old database that was never written to', async ({ page }) => {
  await leaveOldDatabase(page, [])
  await page.goto(`${origin}/invoices`)
  await expect(page.getByLabel('Rok')).toBeVisible()
})

test('leaves the session of another tab alone', async ({ context, page }) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/invoices`)
  await expect(page.getByLabel('Rok')).toBeVisible()
  const other = await context.newPage()
  await other.goto(`${origin}/robots.txt`)
  await other.evaluate(() => {
    localStorage.removeItem('faktorio_active_db')
    localStorage.setItem('auth_token', 'another-session')
  })
  await other.goto(`${origin}/local-dbs`)
  await deleteDatabase(other)
  await page.waitForURL(`${origin}/local-dbs`)
  expect(await page.evaluate(() => localStorage.getItem('auth_token'))).toBe(
    'another-session'
  )
})

test('leaves a local database deleted while it opens', async ({
  context,
  page
}) => {
  const numbers = Array.from({ length: 1500 }, (_, index) => `A-${index}`)
  await leaveOldDatabase(page, await createOldDatabase(numbers))
  await page.goto(`${origin}/invoices`)
  await expect(page.getByLabel('Rok')).toBeVisible({ timeout: 30_000 })
  const other = await context.newPage()
  await other.goto(`${origin}/local-dbs`)
  await expect(other.getByRole('button', { name: 'Smazat' })).toBeVisible()
  await page.reload({ waitUntil: 'commit' })
  await deleteDatabase(other)
  await expect(
    page
      .getByText('Nebyly nalezeny žádné')
      .or(page.getByText(`'${fileName}' v tomto zařízení není`))
  ).toBeVisible({ timeout: 30_000 })
  await expect(other.getByText('Nebyly nalezeny žádné')).toBeVisible()
})

test('saves own details again and keeps what is typed in another tab', async ({
  context,
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  const other = await context.newPage()
  for (const tab of [page, other]) {
    await tab.goto(`${origin}/my-details`)
  }
  const saveDetail = async (tab: Page, label: string, value: string) => {
    await tab.getByLabel(label, { exact: true }).fill(value)
    await tab.getByRole('button', { name: 'Uložit' }).click()
    await expect(tab.getByRole('button', { name: 'Uložit' })).toBeDisabled()
  }
  await saveDetail(other, 'Ulice', 'Nová 2')
  await expect(page.getByLabel('Ulice', { exact: true })).toHaveValue('Nová 2')

  await page.getByLabel('Město').fill('Kladno')
  await saveDetail(other, 'Ulice', 'Nová 3')
  await page.waitForTimeout(1000)
  await expect(page.getByLabel('Město')).toHaveValue('Kladno')
  await saveDetail(page, 'Město', 'Kladno')
  await page.reload()
  await expect(page.getByLabel('Město')).toHaveValue('Kladno')
})
