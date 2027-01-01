import {
  type BrowserContext,
  expect,
  type Locator,
  type Page
} from '@playwright/test'
import { readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import initSqlJs from 'sql.js'
import { build, preview } from 'vite'
import { findFreePort } from '../../src/lib/local-db/openTestRelay'

const frontend = fileURLToPath(new URL('../../', import.meta.url))
const migrations = fileURLToPath(
  new URL('../../../faktorio-db/drizzle/', import.meta.url)
)
const outDir = path.join(tmpdir(), 'faktorio-local-database')

export const databaseName = 'firma'
export const fileName = `${databaseName}.sqlite`
export const apiHost = 'api.example.test'
export const client = 'Odběratel Alfa'
export const clientWebsite = 'odberatel-alfa.example'
export const description = 'Vývoj tajného projektu'
export const today = new Date().toISOString().slice(0, 10)
export const thisYear = today.slice(0, 4)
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
export const registeredCompany = {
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
export let origin: string
export let defaultServerPort: number

export const serveFrontend = async () => {
  defaultServerPort = await findFreePort()
  process.env.VITE_API_URL = `https://${apiHost}/trpc`
  process.env.VITE_ACCOUNTS = 'false'
  process.env.VITE_SYNC_SERVER = `ws://localhost:${defaultServerPort}`
  process.chdir(frontend)
  await build({ logLevel: 'silent', build: { outDir, emptyOutDir: true } })
  const server = await preview({
    logLevel: 'silent',
    build: { outDir },
    preview: { port: 0, proxy: {} }
  })
  origin = new URL(server.resolvedUrls!.local[0]).origin
  return server
}

export const createOldDatabase = async (sharedNumbers: string[] = []) => {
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
     VALUES ('alfa', ?, ?, '', '', 'Brno', '', 'CZ', '', '', ?)`,
    [localUser.id, client, clientWebsite]
  )
  database.run(
    `INSERT INTO user_invoicing_detail (user_id, name, street, city, zip, country, registration_no, vat_no)
     VALUES (?, ?, 'Dlouhá 1', 'Praha', '11000', 'CZ', '12345678', 'CZ12345678')`,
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

export const leaveOldDatabase = async (page: Page, content: number[]) => {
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

export const stayOnDevice = async (context: BrowserContext) => {
  const sentElsewhere: string[] = []
  await context.route(
    (url) => url.origin !== origin,
    (route) => {
      const request = route.request()
      sentElsewhere.push(
        decodeURIComponent(request.url()) + (request.postData() ?? '')
      )
      return route.abort()
    }
  )
  await context.routeWebSocket(/evolu\.agora\.gripe/, (socket) => {
    sentElsewhere.push(socket.url())
    return socket.close()
  })
  return sentElsewhere
}

export const contact = (page: Page, name: string) =>
  page.getByRole('link', { name, exact: true })

export const createInvoice = async (page: Page, number: string) => {
  await page.goto(`${origin}/new-invoice`)
  await submitInvoice(page, number)
  await page.waitForURL(/\/invoices\/.+/)
}

export const openForm = async (page: Page, number: string) => {
  await page.goto(`${origin}/invoices`)
  await page.getByRole('button', { name: `Akce pro fakturu ${number}` }).click()
  await page.getByRole('menuitem', { name: 'Editovat' }).click()
  await expect(page.getByPlaceholder('Cena/jedn.')).toBeVisible()
}

export const submitPrice = async (page: Page, price: string) => {
  await page.getByPlaceholder('Cena/jedn.').fill(price)
  await page.getByRole('button', { name: 'Uložit' }).click()
}

export const savePrice = async (page: Page, price: string) => {
  await submitPrice(page, price)
  await page.waitForURL(/\/invoices\/[^/]+$/)
}

export const submitInvoice = async (page: Page, number: string) => {
  await expect(page.getByTestId('contact-combobox')).toContainText(client)
  await page.getByLabel('Datum zdanitelného plnění').fill(today)
  await page.getByLabel('Číslo faktury').fill(number)
  await page.getByPlaceholder('Popis položky').fill(description)
  await page.getByPlaceholder('Cena/jedn.').fill('1000')
  await page.getByRole('button', { name: 'Vytvořit fakturu' }).click()
}

const fillPassword = async (
  page: Page,
  password: string,
  passwordAgain: string
) => {
  await page.getByLabel('Heslo k frázi (nepovinné)').fill(password)
  if (password) {
    await page.getByLabel('Heslo k frázi znovu').fill(passwordAgain)
  }
}

export const fillNewDatabase = async (
  page: Page,
  name: string,
  password = '',
  passwordAgain = password
) => {
  await page.getByLabel('Název databáze').fill(name)
  await fillPassword(page, password, passwordAgain)
  await page.getByRole('button', { name: 'Vytvořit databázi' }).click()
}

export const openDatabaseHeading = (page: Page, name: string) =>
  page.getByRole('heading', {
    name: `Otevřená databáze: ${name}`,
    exact: true
  })

export const databaseMenu = (page: Page, name: string) =>
  page.getByRole('button', { name: `Další akce pro ${name}`, exact: true })

export const openButton = (page: Page, name: string) =>
  page
    .getByRole('listitem')
    .filter({ has: databaseMenu(page, name) })
    .getByRole('button', { name: 'Otevřít' })

export const waitForClosedMenu = (page: Page) =>
  expect(page.locator('[role=menu]')).toHaveCount(0)

export const askToDelete = async (page: Page, name: string) => {
  await databaseMenu(page, name).click()
  await page.getByRole('menuitem', { name: 'Smazat' }).click()
  await waitForClosedMenu(page)
}

export const deleteDatabase = async (page: Page, name = databaseName) => {
  await askToDelete(page, name)
  await page.getByLabel('Pro smazání napište její název').fill(name)
  await page.getByRole('button', { name: 'Smazat', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
}

export const createDatabase = async (
  page: Page,
  name: string,
  password = ''
) => {
  await page.goto(`${origin}/start/new`)
  await fillNewDatabase(page, name, password)
  await page.waitForURL(`${origin}/start/phrase`)
  await page.goto(`${origin}/local-dbs`)
  await expect(openDatabaseHeading(page, name)).toBeVisible()
}

export const fillRestore = async (
  page: Page,
  phrase: string,
  password: string,
  address: string
) => {
  await page.getByLabel('Obnovovací fráze').fill(phrase)
  await page
    .getByLabel('Heslo k frázi, pokud ho databáze má')
    .fill(password)
  await page.getByLabel('Vlastní server').click()
  await page.getByLabel('Adresa vlastního serveru').fill(address)
  await page.getByRole('button', { name: 'Obnovit data' }).click()
}

export const importDatabase = async (
  page: Page,
  name: string,
  content: number[],
  password = '',
  passwordAgain = password
) => {
  await page.goto(`${origin}/start/import`)
  await page.getByLabel('Exportovaná databáze (.sqlite)').setInputFiles({
    name,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(content)
  })
  await fillPassword(page, password, passwordAgain)
  await page.getByRole('button', { name: 'Importovat' }).click()
}

export const startChoice = (page: Page) =>
  page.getByRole('link', { name: 'Začít nově' })

export const exportDatabase = async (page: Page) => {
  await page.goto(`${origin}/local-dbs`)
  await page.getByRole('button', { name: 'Další akce pro' }).first().click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Exportovat' }).click()
  ])
  const content = await readFile(await download.path())
  return new (await initSqlJs()).Database(content)
}

export const noisePicture = (page: Page, width: number, height: number) =>
  page.evaluate(
    ([width, height]) => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const noise = new ImageData(width, height)
      for (let index = 0; index < noise.data.length; index++) {
        noise.data[index] = index % 4 === 3 ? 255 : Math.random() * 256
      }
      canvas.getContext('2d')!.putImageData(noise, 0, 0)
      return canvas.toDataURL('image/png').split(',')[1]
    },
    [width, height]
  )

export const measureScreen = (page: Page) =>
  page.evaluate(() => {
    const visible = (selector: string) =>
      [
        ...document.querySelectorAll<HTMLElement>(
          `:is(main, [role=dialog]) ${selector}`
        )
      ].filter((element) => element.offsetWidth > 0)
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      cutTexts: visible(':is(button, a.inline-flex, h2, li > span)').filter(
        ({ scrollWidth, clientWidth }) => scrollWidth > clientWidth
      ).length,
      mainActions: visible('.bg-primary').length,
      fieldsWithoutLabel: visible(
        ':is(input:not([aria-hidden]), textarea, [role=radio], [role=checkbox])'
      ).filter((field) => !(field as HTMLInputElement).labels?.length).length
    }
  })

export const reach = async (page: Page, target: Locator) => {
  const isFocused = () =>
    target.evaluate((element) => element === document.activeElement)
  await expect(target).toBeEnabled()
  for (let presses = 0; presses < 40 && !(await isFocused()); presses++) {
    await page.keyboard.press('Tab')
  }
  await expect(target).toBeFocused()
}
