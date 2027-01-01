import { type BrowserContext, expect, type Page, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import initSqlJs from 'sql.js'
import {
  apiHost,
  client,
  clientWebsite,
  contact,
  createDatabase,
  createInvoice,
  createOldDatabase,
  databaseMenu,
  databaseName,
  deleteDatabase,
  exportDatabase,
  description,
  fileName,
  fillNewDatabase,
  importDatabase,
  leaveOldDatabase,
  noisePicture,
  openButton,
  openDatabaseHeading,
  openForm,
  origin,
  registeredCompany,
  savePrice,
  serveFrontend,
  startChoice,
  stayOnDevice,
  submitInvoice,
  submitPrice,
  thisYear
} from './localDatabasePages'

const readOldFile = (page: Page) =>
  page.evaluate(async (name) => {
    const root = await navigator.storage.getDirectory()
    const file = await (await root.getFileHandle(name)).getFile()
    return [...new Uint8Array(await file.arrayBuffer())]
  }, fileName)

const editInBothTabs = async (
  [page, other]: Page[],
  [price, otherPrice]: string[]
) => {
  await openForm(page, `${thisYear}-001`)
  await openForm(other, `${thisYear}-001`)
  await savePrice(other, otherPrice)
  await savePrice(page, price)
}

const deleteInvoice = async (page: Page, number: string) => {
  await page.getByRole('button', { name: `Akce pro fakturu ${number}` }).click()
  await page.getByRole('menuitem', { name: 'Smazat' }).click()
  await page.getByRole('button', { name: 'Smazat' }).click()
}

const deletionNotice = (page: Page, number: string) =>
  page.getByRole('listitem').filter({ hasText: `Faktura ${number} smazána.` })

const takeBack = async (page: Page, number: string) => {
  const notice = deletionNotice(page, number)
  await notice.hover()
  await notice.getByRole('button', { name: 'Zrušit smazání' }).click()
}

const openWithInvoices = async (page: Page, numbers: string[]) => {
  await leaveOldDatabase(page, await createOldDatabase(numbers))
  await page.goto(`${origin}/invoices`)
  await expect(invoiceLink(page, numbers[0])).toBeVisible()
}

const invoiceLink = (page: Page, number: string) =>
  page.getByRole('link', { name: number, exact: true })

const openContact = async (page: Page, name: string) => {
  await page.goto(`${origin}/contacts`)
  await contact(page, name).click()
}

const goInsideApp = (page: Page, path: string) =>
  page.evaluate((path) => {
    history.pushState(null, '', path)
    dispatchEvent(new PopStateEvent('popstate'))
  }, path)

const renameContact = async (page: Page, name: string, newName: string) => {
  await openContact(page, name)
  await saveContactName(page, newName)
}

const saveContactName = async (page: Page, newName: string) => {
  await page.getByLabel('Jméno').fill(newName)
  await page.getByRole('button', { name: 'Uložit' }).click()
  await expect(contact(page, newName)).toBeVisible()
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

const heldLocks = (page: Page) =>
  page.evaluate(async () => {
    const { held } = await navigator.locks.query()
    return held!.map(({ name }) => name!)
  })

const waitForImportedRecords = (page: Page) => {
  const lockOfOneDatabase = /^evolu-leaderlock-Faktorio-[\w-]{22}$/
  const countOpenDatabases = async () =>
    (await heldLocks(page)).filter((name) => lockOfOneDatabase.test(name))
      .length
  return expect.poll(countOpenDatabases, { intervals: [20] }).toBe(2)
}

const createOldDatabaseWithInvoices = (count: number) =>
  createOldDatabase(Array.from({ length: count }, (_, index) => `A-${index}`))

let server: Awaited<ReturnType<typeof serveFrontend>>
let sentElsewhere: string[]

test.beforeAll(async () => {
  server = await serveFrontend()
})
test.describe.configure({ timeout: 60_000 })
test.afterAll(() => server.close())
test.beforeEach(async ({ context }) => {
  sentElsewhere = await stayOnDevice(context)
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
  await expect(page.getByText('Faktura 2026-001 smazána.')).toBeVisible()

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

const drawing = (size: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 30"><path d="M0 0${'h1'.repeat(size / 2)}"/></svg>`

for (const { logo, name, makeLogo, storedAs } of [
  {
    logo: 'a drawing',
    name: 'logo.svg',
    makeLogo: async () => Buffer.from(drawing(1000)),
    storedAs: { type: 'image/svg+xml' }
  },
  {
    logo: 'a drawing of 1 MB',
    name: 'logo.svg',
    makeLogo: async () => Buffer.from(drawing(1_000_000)),
    storedAs: { type: 'image/png', width: 600, height: 200 }
  },
  {
    logo: 'a picture of 2 MB',
    name: 'logo.png',
    makeLogo: async (page: Page) =>
      Buffer.from(await noisePicture(page, 900, 600), 'base64'),
    storedAs: { type: 'image/png', width: 300, height: 200 }
  },
  {
    logo: 'a broken picture',
    name: 'logo.png',
    makeLogo: async () => Buffer.from('not a picture'),
    storedAs: { type: 'opfs-logo' }
  }
]) {
  test(`opens an old database with ${logo} as its logo`, async ({ page }) => {
    const oldDatabase = new (await initSqlJs()).Database(
      new Uint8Array(await createOldDatabase())
    )
    oldDatabase.run('UPDATE user_invoicing_detail SET logo_url = ?', [
      `opfs-logo://${name}`
    ])
    await leaveOldDatabase(page, [...oldDatabase.export()])
    const content = (await makeLogo(page)).toString('base64')
    await page.evaluate(
      async ([name, content]) => {
        const root = await navigator.storage.getDirectory()
        const logos = await root.getDirectoryHandle('invoice-logos', {
          create: true
        })
        const file = await logos.getFileHandle(name, { create: true })
        const writable = await file.createWritable()
        await writable.write(
          await (await fetch(`data:;base64,${content}`)).blob()
        )
        await writable.close()
      },
      [name, content]
    )

    const [{ values }] = (await exportDatabase(page)).exec(
      'SELECT logo_url FROM user_invoicing_detail'
    )
    const stored = await page.evaluate(async (url) => {
      if (!url.startsWith('data:')) {
        return { type: url.split(':')[0] }
      }
      const image = new Image()
      image.src = url
      await image.decode()
      const type = url.slice('data:'.length).split(/[;,]/)[0]
      return { type, width: image.width, height: image.height }
    }, String(values[0][0]))
    expect(stored).toMatchObject(storedAs)
  })
}

test('downloads invoices in bulk without a logo it cannot load', async ({
  page
}) => {
  const oldDatabase = new (await initSqlJs()).Database(
    new Uint8Array(await createOldDatabase(['2026-001']))
  )
  oldDatabase.run('UPDATE user_invoicing_detail SET logo_url = ?', [
    'https://example.test/logo.svg'
  ])
  await leaveOldDatabase(page, [...oldDatabase.export()])
  await page.goto(`${origin}/invoices`)
  await page.getByRole('button', { name: 'Stáhnout' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'ZIP' }).click()
  expect((await download).suggestedFilename()).toContain('.zip')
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

test('tells nobody the website of a client', async ({ page }) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/contacts`)
  await expect(contact(page, client)).toBeVisible()
  await expect(contact(page, client).locator('img')).toHaveCount(0)
  await contact(page, client).click()
  await expect(page.getByLabel('Web')).toHaveValue(clientWebsite)
  await page.goto(`${origin}/new-invoice`)
  const chosen = page.getByTestId('contact-combobox')
  await expect(chosen).toContainText(client)
  await expect(chosen.locator('img')).toHaveCount(0)
  await chosen.click()
  const offered = page.getByRole('option', { name: client })
  await expect(offered).toBeVisible()
  await expect(offered.locator('img')).toHaveCount(0)
  expect(sentElsewhere).toEqual([])
})

test('makes no code from text', async ({ context, page }) => {
  await context.route('**/sw.js', (route) => route.abort())
  await page.route(`${origin}/new-invoice`, async (route) => {
    const response = await route.fetch()
    const headers = {
      ...response.headers(),
      'content-security-policy':
        "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'"
    }
    await route.fulfill({ response, headers })
  })
  await page.addInitScript(() => {
    const blocked: string[] = []
    addEventListener('securitypolicyviolation', ({ blockedURI }) =>
      blocked.push(blockedURI)
    )
    Object.assign(window, { blocked })
  })
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/new-invoice`)
  await expect(page.getByTestId('contact-combobox')).toContainText(client)
  expect(await page.evaluate('blocked')).toEqual([])
})

test('downloads Evolu only for a local database', async ({ page }) => {
  const evoluFiles: string[] = []
  page.on('request', (request) => {
    if (/localDatabases|sqlite3|(Db|Shared)\.worker/.test(request.url())) {
      evoluFiles.push(request.url())
    }
  })
  await page.goto(`${origin}/privacy`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.waitForLoadState('networkidle')
  expect(evoluFiles).toEqual([])

  await page.goto(`${origin}/local-dbs`)
  await expect.poll(() => evoluFiles.length).toBeGreaterThan(2)
})

test('works without a connection', async ({ context, page }) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/invoices`)
  await page.waitForFunction(() => navigator.serviceWorker.controller)
  const newInvoice = page.getByRole('link', { name: 'Vystavit fakturu' })
  await expect(newInvoice).toBeVisible()
  await context.setOffline(true)
  await page.waitForFunction(() => !navigator.onLine)
  await newInvoice.click()
  await submitInvoice(page, '2026-001')
  await page.waitForURL(/\/invoices\/.+/)
  const [pdf] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'PDF', exact: true }).click()
  ])
  expect(await readFile(await pdf.path(), 'latin1')).toContain('Inter-Medium')
  expect(sentElsewhere.join()).not.toContain('gstatic')

  await page.goto(`${origin}/invoices`)
  await expect(page.getByRole('link', { name: '2026-001' })).toBeVisible()
})

test('imports a file once and forgets a deleted database', async ({ page }) => {
  const content = await createOldDatabase()
  await importDatabase(page, 'import.sqlite', content)
  await page.waitForURL(`${origin}/start/phrase`)
  await importDatabase(page, 'import.sqlite', content)
  await expect(page.getByText("'import' již existuje")).toBeVisible()

  await page.goto(`${origin}/contacts`)
  await expect(page.getByText(client).first()).toBeVisible()

  await page.getByRole('link', { name: 'Zobrazit frázi' }).click()
  await page.getByRole('button', { name: 'Frázi mám uloženou' }).click()
  const readPhraseKeys = () =>
    page.evaluate(() =>
      Object.keys(localStorage).filter((key) => key.includes('phrase'))
    )
  expect(await readPhraseKeys()).toHaveLength(1)
  await deleteDatabase(page, 'import')
  await expect(startChoice(page)).toBeVisible()
  expect(await readPhraseKeys()).toEqual([])
  await page.goto(`${origin}/local-dbs`)
  await expect(startChoice(page)).toBeVisible()
})

test('lets the user decide between two versions of an invoice', async ({
  context,
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await createInvoice(page, `${thisYear}-001`)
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
    .getByRole('button', {
      name: `Nechat obě, verze 2 dostane číslo ${thisYear}-002`
    })
    .click()
  await expect(notice).toBeHidden()
  await page.goto(`${origin}/invoices`)
  await expect(
    page.getByRole('link', { name: `${thisYear}-001` })
  ).toBeVisible()
  await expect(
    page.getByRole('link', { name: `${thisYear}-002` })
  ).toBeVisible()
})

test('offers a free number to invoices that share one', async ({ page }) => {
  await leaveOldDatabase(
    page,
    await createOldDatabase([`${thisYear}-002`, `${thisYear}-002`])
  )
  await page.goto(`${origin}/invoices`)
  const notice = page.getByText(`Číslo ${thisYear}-002 má víc faktur`)
  await expect(notice).toBeVisible()
  await page
    .getByRole('button', { name: `Přečíslovat na ${thisYear}-003` })
    .first()
    .click()
  await expect(notice).toBeHidden()
  await expect(
    page.getByRole('link', { name: `${thisYear}-002` })
  ).toBeVisible()
  await expect(
    page.getByRole('link', { name: `${thisYear}-003` })
  ).toBeVisible()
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
  await expect(other.getByText('Faktura 2026-001 smazána.')).toBeVisible()
  await submitPrice(page, '2000')
  await expect(page.getByText('Invoice not found')).toBeVisible()
  await expect(page.getByPlaceholder('Cena/jedn.')).toHaveValue('2000')
})

test('leaves a local database that was deleted in another tab', async ({
  context,
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/invoices`)
  await expect(
    page.getByRole('heading', { name: 'Faktury' })
  ).toBeVisible()
  const other = await context.newPage()
  await other.goto(`${origin}/local-dbs`)
  await deleteDatabase(other)

  for (const tab of [page, other]) {
    await expect(startChoice(tab)).toBeVisible()
  }
  await page.reload()
  await expect(startChoice(page)).toBeVisible()
})

const readUser = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('faktorio_local_user')!))

test('opens a database for a user with a stored name and for one without', async ({
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  const { id, name } = await readUser(page)
  const closeAndOpen = async () => {
    await page.evaluate(() => localStorage.removeItem('faktorio_active_db'))
    await page.goto(`${origin}/local-dbs`)
    await expect(page.locator('main input')).toHaveCount(0)
    await openButton(page, databaseName).click()
    await expect(page).toHaveURL(`${origin}/invoices`)
    await expect(
      page.getByRole('heading', { name: 'Faktury' })
    ).toBeVisible()
  }
  await closeAndOpen()
  expect(await readUser(page)).toMatchObject({ id, name })
  await page.evaluate(() => localStorage.removeItem('faktorio_local_user'))
  await closeAndOpen()
  await openContact(page, client)
})

test('keeps the local user whose details did not load', async ({
  context,
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  const { id } = await readUser(page)
  await page.evaluate(() => localStorage.removeItem('faktorio_active_db'))
  await context.route('**/sw.js', (route) => route.abort())
  await context.route('**/assets/zodDbSchemas-*.js', (route) => route.abort())
  const content = await createOldDatabase()
  for (const act of [
    () => openButton(page, databaseName).click(),
    async () => {
      await databaseMenu(page, databaseName).click()
      await page.getByRole('menuitem', { name: 'Exportovat' }).click()
    },
    () => importDatabase(page, 'druha.sqlite', content),
    async () => {
      await page.goto(`${origin}/start/new`)
      await fillNewDatabase(page, 'nova')
    }
  ]) {
    await page.goto(`${origin}/local-dbs`)
    await expect(databaseMenu(page, databaseName)).toBeVisible()
    await act()
    await expect(
      page.getByText('Uložené uživatelské údaje se nenačetly')
    ).toBeVisible()
  }
  expect(await readUser(page)).toMatchObject({ id })
})

for (const [part, reason] of [
  ['zodDbSchemas', ''],
  ['createLocalCallerLink', ''],
  ['Shared.worker', 'Úložiště v prohlížeči selhalo'],
  ['Db.worker', 'Úložiště v prohlížeči selhalo']
]) {
  test(`opens the database again after a start without ${part}`, async ({
    context,
    page
  }) => {
    await leaveOldDatabase(page, await createOldDatabase())
    const partOfProgram = `**/assets/${part}-*.js`
    await context.route(partOfProgram, (route) => route.abort())
    await page.goto(`${origin}/contacts`)
    await expect(page.getByText('se nepodařilo otevřít')).toBeVisible({
      timeout: 20_000
    })
    await expect(
      page.getByText(`Chyba při načítání databáze: ${reason}`)
    ).toBeVisible()

    await context.unroute(partOfProgram)
    await page.goto(`${origin}/contacts`)
    await expect(contact(page, client)).toBeVisible()
  })
}

for (const failing of [1, 2]) {
  test(`opens the database by itself after SQLite fails to load (${failing})`, async ({
    context,
    page
  }) => {
    await leaveOldDatabase(page, await createOldDatabase())
    await context.route('**/sw.js', (route) => route.abort())
    let loads = 0
    await context.route('**/assets/sqlite3-*.wasm', (route) =>
      ++loads === failing ? route.abort() : route.continue()
    )
    await page.goto(`${origin}/contacts`)
    await expect(contact(page, client)).toBeVisible({ timeout: 20_000 })
    expect(loads).toBeGreaterThan(failing)
  })
}

test('opens the database in two tabs that start one after the other while SQLite fails', async ({
  context,
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await context.route('**/sw.js', (route) => route.abort())
  let loads = 0
  await context.route('**/assets/sqlite3-*.wasm', (route) =>
    ++loads === 1 ? route.abort() : route.continue()
  )
  const other = await context.newPage()
  await page.goto(`${origin}/contacts`)
  await page.waitForTimeout(2000)
  await other.goto(`${origin}/contacts`)
  for (const tab of [page, other]) {
    await expect(contact(tab, client)).toBeVisible({ timeout: 30_000 })
  }
})

const addClosedDatabase = async (page: Page) => {
  await importDatabase(page, 'druha.sqlite', await createOldDatabase())
  await page.waitForURL(`${origin}/start/phrase`)
  await page.goto(`${origin}/local-dbs`)
  await openButton(page, databaseName).click()
  await expect(
    page.getByRole('heading', { name: 'Faktury' })
  ).toBeVisible()
  await page.goto(`${origin}/local-dbs`)
  await expect(openDatabaseHeading(page, databaseName)).toBeVisible()
}

test('says at once that another database did not open next to an open one', async ({
  context,
  page
}) => {
  await context.route('**/sw.js', (route) => route.abort())
  await leaveOldDatabase(page, await createOldDatabase())
  await openContact(page, client)
  await addClosedDatabase(page)
  await page.reload()
  await expect(openButton(page, 'druha')).toBeEnabled()
  await context.route('**/assets/sqlite3-*.wasm', (route) => route.abort())
  await openButton(page, 'druha').click()
  await expect(
    page.getByText('Chyba při načítání databáze: Úložiště v prohlížeči selhalo')
  ).toBeVisible()
  await goInsideApp(page, '/contacts')
  await expect(contact(page, client)).toBeVisible()
})

const listDirectories = (page: Page) =>
  page.evaluate(async () => {
    const root: any = await navigator.storage.getDirectory()
    const names: string[] = []
    for await (const [name, { kind }] of root.entries()) {
      if (kind === 'directory') {
        names.push(name)
      }
    }
    return names
  })

const holdDirectory = (page: Page, directory: string) =>
  page.evaluate((directory) => {
    const hold = async (directory: string) => {
      const handles: unknown[] = []
      const holdAll = async (parent: any) => {
        for await (const entry of parent.values()) {
          if (entry.kind === 'directory') {
            await holdAll(entry)
          } else {
            handles.push(await entry.createSyncAccessHandle())
          }
        }
      }
      const root = await navigator.storage.getDirectory()
      await holdAll(await root.getDirectoryHandle(directory))
      Object.assign(self, { handles })
      postMessage(handles.length)
    }
    const program = `(${hold})(${JSON.stringify(directory)})`
    const worker = new Worker(URL.createObjectURL(new Blob([program])))
    Object.assign(window, { worker })
    return new Promise<number>((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data)
      worker.onerror = reject
    })
  }, directory)

test('says every time that a database is held elsewhere and opens it once it is free', async ({
  context,
  page
}) => {
  test.setTimeout(120_000)
  await leaveOldDatabase(page, await createOldDatabase())
  await openContact(page, client)
  const known = await listDirectories(page)
  await addClosedDatabase(page)
  const [added] = (await listDirectories(page)).filter(
    (name) => !known.includes(name)
  )
  await page.reload()
  const holder = await context.newPage()
  await holder.goto(`${origin}/robots.txt`)
  expect(await holdDirectory(holder, added)).toBeGreaterThan(0)

  const load = openButton(page, 'druha')
  const refuses = async () => {
    await load.click()
    await expect(
      page.getByText('Chyba při načítání databáze: Data drží jiná karta')
    ).toBeVisible({ timeout: 30_000 })
  }
  await refuses()
  await refuses()
  await goInsideApp(page, '/contacts')
  await contact(page, client).click()
  await saveContactName(page, 'Odběratel Beta')
  await page.reload()
  await expect(contact(page, 'Odběratel Beta')).toBeVisible()

  await page.evaluate(() => localStorage.removeItem('faktorio_active_db'))
  await exportDatabase(page)
  await refuses()
  await refuses()
  await holder.close()
  await expect(async () => {
    await load.click({ timeout: 1000 })
    await expect(page).toHaveURL(`${origin}/invoices`)
  }).toPass({ intervals: [4000] })
})

test('says that a private window keeps no data', async ({ page }) => {
  await page.addInitScript(() => {
    StorageManager.prototype.getDirectory = () =>
      Promise.reject(new DOMException('Refused', 'SecurityError'))
  })
  await page.goto(`${origin}/local-dbs`)
  const reason = 'Prohlížeč v tomto okně data neuchová'
  await expect(
    page.getByText(`Seznam databází se nepodařilo načíst: ${reason}`)
  ).toBeVisible()
  await page.goto(`${origin}/start/new`)
  await fillNewDatabase(page, 'nova')
  await expect(page.getByText(reason)).toBeVisible()
})

test('says that the browser is too old and opens the database once it is updated', async ({
  context,
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  const old = await context.newPage()
  await old.addInitScript(() => {
    Reflect.deleteProperty(Promise, 'withResolvers')
  })
  for (const path of ['/invoices', '/local-dbs']) {
    await old.goto(`${origin}${path}`)
    await expect(old.getByText('příliš starý. Aktualizujte ho')).toBeVisible()
  }
  await old.close()
  await page.goto(`${origin}/contacts`)
  await expect(contact(page, client)).toBeVisible()
})

const openOlderAndNewerVersion = async (
  context: BrowserContext,
  page: Page
) => {
  await context.route('**/sw.js', (route) => route.abort())
  await leaveOldDatabase(page, await createOldDatabase())
  await openContact(page, client)

  const newer = await context.newPage()
  await newer.route('**/assets/*.js', async (route) => {
    const response = await route.fetch()
    const program = await response.text()
    await route.fulfill({
      response,
      body: program.replace(/Shared\.worker-[\w-]+\.js/, '$&?newer')
    })
  })
  return newer
}
const otherVersion = 'V jiné kartě běží jiná verze aplikace'

test('says that another version of the application is open', async ({
  context,
  page
}) => {
  const newer = await openOlderAndNewerVersion(context, page)
  await newer.goto(`${origin}/contacts`)
  await expect(newer.getByText(otherVersion)).toBeVisible({ timeout: 15_000 })
  await page.close()
  await openContact(newer, client)
})

test('imports a file once when another version was open at the first try', async ({
  context,
  page
}) => {
  const newer = await openOlderAndNewerVersion(context, page)
  await page.evaluate(() => localStorage.removeItem('faktorio_active_db'))
  await newer.goto(`${origin}/local-dbs`)
  await expect(
    newer.getByText(`Seznam databází se nepodařilo načíst: ${otherVersion}`)
  ).toBeVisible({ timeout: 15_000 })
  await expect(startChoice(newer)).toBeHidden()

  const content = await createOldDatabaseWithInvoices(1500)
  await importDatabase(newer, 'import.sqlite', content)
  await expect(
    newer.getByText(`Soubor se nepodařilo importovat: ${otherVersion}`)
  ).toBeVisible()
  await page.close()
  await importDatabase(newer, 'import.sqlite', content)
  await newer.waitForURL(`${origin}/start/phrase`, { timeout: 30_000 })
  await newer.goto(`${origin}/local-dbs`)
  await deleteDatabase(newer, 'import')
  await expect(databaseMenu(newer, databaseName)).toBeVisible()
  await expect(databaseMenu(newer, 'import')).toBeHidden()
})

test('works on after a save the device had no room for', async ({
  context,
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/my-details`)
  const devTools = await context.newCDPSession(page)
  const limitRoom = (quotaSize?: number) =>
    devTools.send('Storage.overrideQuotaForOrigin', { origin, quotaSize })
  const note = page.getByLabel('Načtený text z QR kódu')
  await note.fill('x'.repeat(400_000))
  await limitRoom(1)
  await page.getByRole('button', { name: 'Uložit' }).click()
  await expect(page.getByText('Uvolněte v zařízení místo')).toBeVisible()
  await limitRoom()

  await note.fill('platba')
  await page.getByRole('button', { name: 'Uložit' }).click()
  await expect(page.getByText('Údaje byly úspěšně uloženy')).toBeVisible()
  await goInsideApp(page, '/local-dbs')
  await page.getByRole('link', { name: 'Přidat databázi' }).click()
  await startChoice(page).click()
  await fillNewDatabase(page, 'druha')
  await page.waitForURL(`${origin}/start/phrase`)
})

test('asks to save the phrase of a new database until the user confirms it', async ({
  page
}) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async (text) => {
      document.title = text
    }
  })
  await createDatabase(page, 'prvni')
  const phrase = page.getByTestId('recovery-phrase')
  await expect(phrase).toHaveText(/^([a-z]+ ){23}[a-z]+$/)
  const words = await phrase.innerText()
  await page.getByRole('button', { name: 'Zkopírovat frázi' }).click()
  await expect(page).toHaveTitle(words)

  const reminder = page.getByText('Uložte si obnovovací frázi')
  await expect(reminder).toBeHidden()
  await page.goto(`${origin}/contacts`)
  await expect(reminder).toBeVisible()
  await page.getByRole('link', { name: 'Zobrazit frázi' }).click()
  await expect(phrase).toHaveText(words)
  await page.getByRole('button', { name: 'Frázi mám uloženou' }).click()
  await expect(phrase).toBeHidden()

  await page.goto(`${origin}/contacts`)
  await expect(page.getByText('Zatím tu nejsou žádné kontakty.')).toBeVisible()
  await expect(reminder).toBeHidden()
  await page.goto(`${origin}/local-dbs`)
  await page.getByRole('button', { name: 'Zobrazit obnovovací frázi' }).click()
  await expect(phrase).toHaveText(words)
  expect(
    await page.evaluate(() => JSON.stringify({ ...localStorage }))
  ).not.toContain(words)
})

test('asks for the phrase of an old database and keeps it next to a new one', async ({
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/contacts`)
  await expect(contact(page, client)).toBeVisible()
  await expect(page.getByText('Uložte si obnovovací frázi')).toBeVisible()
  await page.goto(`${origin}/local-dbs`)
  const phrase = page.getByTestId('recovery-phrase')
  const words = await phrase.innerText()

  await createDatabase(page, 'druha')
  await expect(phrase).not.toHaveText(words)
  await openButton(page, databaseName).click()
  await expect(
    page.getByRole('heading', { name: 'Faktury' })
  ).toBeVisible()
  await page.goto(`${origin}/local-dbs`)
  await expect(openDatabaseHeading(page, databaseName)).toBeVisible()
  await expect(phrase).toHaveText(words)
  await page.goto(`${origin}/contacts`)
  await expect(contact(page, client)).toBeVisible()
})

test('says that a database did not open and sends nothing', async ({
  page
}) => {
  await leaveOldDatabase(page, [1, 2, 3])
  await page.goto(`${origin}/invoices`)
  await expect(
    page.getByText(`Lokální databázi ${databaseName} se nepodařilo otevřít`)
  ).toBeVisible()
  expect(sentElsewhere.join()).not.toContain(apiHost)
  await page.getByRole('button', { name: 'Přejít na seznam databází' }).click()
  await expect(databaseMenu(page, databaseName)).toBeVisible()
  expect(await readOldFile(page)).toEqual([1, 2, 3])

  const error = page.getByText('Chyba při načítání databáze')
  await openButton(page, databaseName).click()
  await expect(error).toBeVisible()
  await goInsideApp(page, '/privacy')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.goBack()
  await expect(databaseMenu(page, databaseName)).toBeVisible()
  await expect(error).toBeHidden()
})

test('keeps an import while a slower tab imports another file', async ({
  context,
  page
}) => {
  const other = await context.newPage()
  const otherDevTools = await context.newCDPSession(other)
  await otherDevTools.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await importDatabase(
    page,
    'import.sqlite',
    await createOldDatabaseWithInvoices(300)
  )
  await waitForImportedRecords(page)
  await importDatabase(other, 'druha.sqlite', await createOldDatabase())
  for (const tab of [page, other]) {
    await tab.waitForURL(`${origin}/start/phrase`)
  }

  await page.goto(`${origin}/local-dbs`)
  await expect(databaseMenu(page, 'import')).toBeVisible()
  await expect(databaseMenu(page, 'druha')).toBeVisible()
})

test('imports a file again after an interrupted import', async ({ page }) => {
  const content = await createOldDatabaseWithInvoices(1500)
  await importDatabase(page, 'import.sqlite', content)
  await waitForImportedRecords(page)
  await page.goto(`${origin}/local-dbs`)
  await expect(startChoice(page)).toBeVisible()

  await importDatabase(page, 'import.sqlite', content)
  await page.waitForURL(`${origin}/start/phrase`)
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
  await expect(page.getByText('Faktura neexistuje')).toBeVisible({
    timeout: 15_000
  })
  await page.getByRole('link', { name: 'Přejít na faktury' }).click()
  await expect(
    page.getByRole('heading', { name: 'Faktury' })
  ).toBeVisible()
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
  await expect(
    page.getByRole('heading', { name: 'Faktury' })
  ).toBeVisible()
})

test('leads to the local databases instead of accounts on a server', async ({
  page
}) => {
  const accountLinks = page.getByRole('link', {
    name: /Přihlásit se|Registrovat/
  })
  for (const address of [
    '/',
    '/login',
    '/signup',
    '/request-password-reset',
    '/reset-password'
  ]) {
    await page.goto(`${origin}${address}`)
    await expect(startChoice(page)).toBeVisible()
    await expect(page).toHaveURL(`${origin}/local-dbs`)
    await expect(accountLinks).toHaveCount(0)
  }
  await page.goto(`${origin}/privacy`)
  await page.getByRole('link', { name: 'Faktorio', exact: true }).click()
  await expect(page).toHaveURL(`${origin}/local-dbs`)
  expect(sentElsewhere.join()).not.toContain('czechlaunch')
})

test('shows the invoices of an open database at the start', async ({
  page
}) => {
  await leaveOldDatabase(page, [])
  await page.goto(origin)
  await expect(
    page.getByRole('heading', { name: 'Faktury' })
  ).toBeVisible()
  await expect(page).toHaveURL(`${origin}/`)
})

test('numbers invoices in the format chosen in own details', async ({
  page
}) => {
  const database = new (await initSqlJs()).Database(
    new Uint8Array(await createOldDatabase([`${thisYear}-001`]))
  )
  database.run(
    'ALTER TABLE user_invoicing_detail DROP COLUMN invoice_number_format'
  )
  database.run(
    "DELETE FROM __migrations WHERE name = 'migration0022_invoice_number_format'"
  )
  await leaveOldDatabase(page, [...database.export()])
  await page.goto(`${origin}/my-details`)
  const format = page.getByLabel('Formát čísla faktury')
  await expect(format).toHaveValue('{YYYY}-{NNN}')
  await expect(page.getByText(`dostane číslo ${thisYear}-002`)).toBeVisible()

  await format.fill('{YYYY}')
  await expect(page.getByText('právě jedno počítadlo')).toBeVisible()
  await format.fill('{YYYY}-{MM}-{DD}-{N}')
  await expect(
    page.getByText(new RegExp(`dostane číslo ${thisYear}-\\d\\d-\\d\\d-1$`))
  ).toBeVisible()
  await saveDetails(page)
  await expect(format).toHaveValue('{YYYY}-{MM}-{DD}-{N}')
})

test('offers a new invoice the next number of its supply date', async ({
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase(['2026-01-31-1']))
  await page.goto(`${origin}/my-details`)
  await page.getByLabel('Formát čísla faktury').fill('{YYYY}-{MM}-{DD}-{N}')
  await saveDetails(page)
  await page.goto(`${origin}/new-invoice`)
  const dateField = (label: string) =>
    page.getByText(label, { exact: true }).locator('..').getByRole('textbox')
  const supplied = dateField('Datum zdanitelného plnění')
  const issued = dateField('Datum vystavení faktury')
  const number = page.getByLabel('Číslo faktury')
  const issuedOn = await issued.inputValue()
  await expect(number).toHaveValue(`${await supplied.inputValue()}-1`)

  await supplied.fill('2026-01-31')
  await expect(number).toHaveValue('2026-01-31-2')
  await expect(issued).toHaveValue(issuedOn)
  await number.fill('FV-7')
  await supplied.fill('2026-01-15')
  await page.waitForTimeout(500)
  await expect(number).toHaveValue('FV-7')
})

test('works in one tab when the browser cannot share a database between tabs', async ({
  context,
  page
}) => {
  await context.addInitScript(() => {
    Reflect.deleteProperty(globalThis, 'SharedWorker')
  })
  await leaveOldDatabase(page, await createOldDatabase())
  await createInvoice(page, '2026-001')

  const refused = await context.newPage()
  for (const path of ['/invoices', '/local-dbs']) {
    await refused.goto(`${origin}${path}`)
    await expect(refused.getByText('jen v jedné kartě')).toBeVisible()
  }
  await createInvoice(page, '2026-002')
  await page.goto(`${origin}/local-dbs`)
  await expect(page.getByText('Otevřená databáze:')).toBeVisible()

  await page.close()
  await refused.goto(`${origin}/invoices`)
  for (const number of ['2026-001', '2026-002']) {
    await expect(refused.getByText(number).first()).toBeVisible()
  }
})

test('leaves the session of another tab alone', async ({ context, page }) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/invoices`)
  await expect(
    page.getByRole('heading', { name: 'Faktury' })
  ).toBeVisible()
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
  await leaveOldDatabase(page, await createOldDatabaseWithInvoices(1500))
  await page.goto(`${origin}/invoices`)
  await expect(
    page.getByRole('heading', { name: 'Faktury' })
  ).toBeVisible({ timeout: 30_000 })
  const other = await context.newPage()
  await other.goto(`${origin}/local-dbs`)
  await expect(databaseMenu(other, databaseName)).toBeVisible()
  await page.reload({ waitUntil: 'commit' })
  await deleteDatabase(other)
  await expect(
    page
      .getByRole('link', { name: 'Začít nově' })
      .or(page.getByText(`'${databaseName}' v tomto zařízení není`))
  ).toBeVisible({ timeout: 30_000 })
  await expect(startChoice(other)).toBeVisible()
})

const accountNumber = (tab: Page) => tab.getByPlaceholder('123456789/0100')
const street = (tab: Page) => tab.getByLabel('Ulice', { exact: true })

test('saves own details again and keeps what is typed in another tab', async ({
  context,
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  const other = await context.newPage()
  for (const tab of [page, other]) {
    await tab.goto(`${origin}/my-details`)
  }
  await street(other).fill('Nová 2')
  await saveDetails(other)
  await expect(street(page)).toHaveValue('Nová 2')

  await page.getByLabel('Město').fill('Kladno')
  await street(other).fill('Nová 3')
  await accountNumber(other).fill('19-2000145399/0800')
  await saveDetails(other)
  await expect(street(page)).toHaveValue('Nová 3')
  await expect(page.getByLabel('Město')).toHaveValue('Kladno')
  await saveDetails(page)

  await expect(page.getByLabel('Město')).toHaveValue('Kladno')
  await expect(accountNumber(page)).toHaveValue('19-2000145399/0800')
})

test('keeps the bank accounts added in two tabs', async ({ context, page }) => {
  await leaveOldDatabase(page, await createOldDatabase())
  const other = await context.newPage()
  for (const tab of [page, other]) {
    await tab.goto(`${origin}/my-details`)
  }
  const iban = (tab: Page) => tab.getByPlaceholder('CZ...')
  await accountNumber(page).fill('19-2000145399/0800')
  await other.getByLabel('Město').fill('Kladno')
  await saveDetails(other)
  await expect(page.getByLabel('Město')).toHaveValue('Kladno')
  await expect(accountNumber(page)).toHaveCount(1)

  await accountNumber(other).fill('27-1000000005/0300')
  await saveDetails(other)
  await expect(accountNumber(page)).toHaveCount(2)
  await saveDetails(page)
  for (const tab of [page, other]) {
    await expect(accountNumber(tab)).toHaveCount(2)
    await expect(accountNumber(tab).first()).toHaveValue('27-1000000005/0300')
    await expect(accountNumber(tab).last()).toHaveValue('19-2000145399/0800')
  }

  await accountNumber(page).first().fill('35-3000000000/0100')
  await iban(other).first().fill('CZ6508000000192000145399')
  await other.getByRole('button', { name: 'Odstranit' }).last().click()
  await saveDetails(other)
  await expect(iban(page)).toHaveCount(1)
  await saveDetails(page)
  for (const tab of [page, other]) {
    await expect(accountNumber(tab)).toHaveValue('35-3000000000/0100')
    await expect(iban(tab)).toHaveValue('CZ6508000000192000145399')
  }
})

test('keeps a bank account that arrives between the read and the save of the details', async ({
  context,
  page
}) => {
  await page.addInitScript(() => {
    const { postMessage } = MessagePort.prototype
    const held: (() => void)[] = []
    const holdVersions = () => {
      MessagePort.prototype.postMessage = function (...message: unknown[]) {
        const send = () => Reflect.apply(postMessage, this, message)
        const text = JSON.stringify(message, (_, value) =>
          value instanceof Set
            ? [...value]
            : typeof value === 'bigint'
              ? null
              : value
        ).replace(/["\\]/g, '')
        if (text.includes('select column, value from evolu_history')) {
          held.push(send)
        } else {
          send()
        }
      }
    }
    const answerStore = () => {
      MessagePort.prototype.postMessage = postMessage
      held.splice(0).forEach((send) => send())
    }
    Object.assign(window, { held, holdVersions, answerStore })
  })
  await leaveOldDatabase(page, await createOldDatabase())
  await createInvoice(page, '2026-001')
  const other = await context.newPage()
  for (const tab of [page, other]) {
    await openForm(tab, '2026-001')
  }
  await savePrice(other, '3000')
  await savePrice(page, '2000')
  await expect(page.getByText('má víc různých verzí')).toBeVisible()

  for (const tab of [page, other]) {
    await tab.goto(`${origin}/my-details`)
  }
  await accountNumber(other).fill('19-2000145399/0800')
  await page.getByLabel('Město').fill('Kladno')
  await page.evaluate('holdVersions()')
  await page.getByRole('button', { name: 'Uložit' }).click()
  await page.waitForFunction('held.length > 0')
  await saveDetails(other)
  await page.waitForTimeout(500)
  await page.evaluate('answerStore()')

  for (const tab of [page, other]) {
    await expect(tab.getByLabel('Město')).toHaveValue('Kladno')
    await expect(accountNumber(tab)).toHaveValue('19-2000145399/0800')
  }
  await page.reload()
  await expect(accountNumber(page)).toHaveValue('19-2000145399/0800')
})

test('keeps a bank account that arrives while the details are being saved', async ({
  context,
  page
}) => {
  await page.addInitScript(() => {
    const { postMessage } = MessagePort.prototype
    const held: (() => void)[] = []
    const answerStore = () => {
      MessagePort.prototype.postMessage = postMessage
      held.splice(0).forEach((send) => send())
    }
    const holdNext = () => {
      answerStore()
      MessagePort.prototype.postMessage = function (...message: unknown[]) {
        held.push(() => Reflect.apply(postMessage, this, message))
      }
    }
    Object.assign(window, { held, holdNext, answerStore })
  })
  const isHeld = () => page.waitForFunction('held.length > 0')

  await leaveOldDatabase(page, await createOldDatabase())
  const other = await context.newPage()
  for (const tab of [page, other]) {
    await tab.goto(`${origin}/my-details`)
  }
  await page.getByLabel('Město').fill('Kladno')
  await page.evaluate('holdNext()')
  await accountNumber(other).fill('19-2000145399/0800')
  await saveDetails(other)
  await isHeld()
  await page.evaluate('holdNext()')
  await isHeld()
  const save = page.getByRole('button', { name: 'Uložit' })
  await save.click()
  await page.waitForTimeout(500)
  await street(page).fill('Nová 2')
  await page.evaluate('answerStore()')

  await expect(page.getByText('Údaje byly úspěšně uloženy')).toBeVisible()
  await expect(street(page)).toHaveValue('Nová 2')
  await expect(save).toBeEnabled()
  await expect(other.getByLabel('Město')).toHaveValue('Kladno')
  await expect(street(other)).not.toHaveValue('Nová 2')
  for (const tab of [page, other]) {
    await expect(accountNumber(tab)).toHaveValue('19-2000145399/0800')
  }
})

test('keeps an invoice deleted when the page is left or reloaded right after', async ({
  page
}) => {
  await openWithInvoices(page, [`${thisYear}-001`, `${thisYear}-002`])
  await deleteInvoice(page, `${thisYear}-001`)
  await expect(deletionNotice(page, `${thisYear}-001`)).toBeVisible()
  await goInsideApp(page, '/contacts')
  await expect(contact(page, client)).toBeVisible()
  await goInsideApp(page, '/invoices')
  await expect(invoiceLink(page, `${thisYear}-002`)).toBeVisible()
  await expect(invoiceLink(page, `${thisYear}-001`)).toBeHidden()
  await expect(deletionNotice(page, `${thisYear}-001`)).toBeVisible()

  await page.reload()
  await expect(invoiceLink(page, `${thisYear}-002`)).toBeVisible()
  await expect(invoiceLink(page, `${thisYear}-001`)).toBeHidden()
})

test('keeps an invoice listed when its deletion is not stored', async ({
  page
}) => {
  await openWithInvoices(page, [`${thisYear}-001`])
  await page.evaluate(() => {
    const hourAgo = Date.now() - 3_600_000
    Date.now = () => hourAgo
  })
  await deleteInvoice(page, `${thisYear}-001`)
  await expect(page.getByText('Změnu nelze uložit, hodiny')).toBeVisible()
  await expect(invoiceLink(page, `${thisYear}-001`)).toBeVisible()
  await expect(deletionNotice(page, `${thisYear}-001`)).toHaveCount(0)
})

test('takes a deletion back from another page, also of the only invoice', async ({
  page
}) => {
  await openWithInvoices(page, [`${thisYear}-001`])
  await deleteInvoice(page, `${thisYear}-001`)
  await expect(page.getByText('Zatím tu nejsou žádné faktury.')).toBeVisible()
  await takeBack(page, `${thisYear}-001`)
  await expect(invoiceLink(page, `${thisYear}-001`)).toBeVisible()
  await expect(deletionNotice(page, `${thisYear}-001`)).toBeHidden()

  await deleteInvoice(page, `${thisYear}-001`)
  await expect(deletionNotice(page, `${thisYear}-001`)).toBeVisible()
  await goInsideApp(page, '/contacts')
  await expect(contact(page, client)).toBeVisible()
  await takeBack(page, `${thisYear}-001`)
  await expect(deletionNotice(page, `${thisYear}-001`)).toBeHidden()
  await goInsideApp(page, '/invoices')
  await expect(invoiceLink(page, `${thisYear}-001`)).toBeVisible()
  await page.reload()
  await expect(invoiceLink(page, `${thisYear}-001`)).toBeVisible()
})

test('takes back the first of two deletions', async ({ page }) => {
  await openWithInvoices(page, [`${thisYear}-001`, `${thisYear}-002`])
  await deleteInvoice(page, `${thisYear}-001`)
  await expect(deletionNotice(page, `${thisYear}-001`)).toBeVisible()
  await deleteInvoice(page, `${thisYear}-002`)
  await deletionNotice(page, `${thisYear}-002`).hover()
  await takeBack(page, `${thisYear}-001`)
  await expect(invoiceLink(page, `${thisYear}-001`)).toBeVisible()
  await expect(invoiceLink(page, `${thisYear}-002`)).toBeHidden()
})

test('offers to take a deletion back only in its own database', async ({
  page
}) => {
  await openWithInvoices(page, [`${thisYear}-001`])
  await createDatabase(page, 'druha')
  await openButton(page, databaseName).click()
  await page.waitForURL(`${origin}/invoices`)
  await deleteInvoice(page, `${thisYear}-001`)
  await expect(deletionNotice(page, `${thisYear}-001`)).toBeVisible()

  await goInsideApp(page, '/local-dbs')
  await openButton(page, 'druha').click()
  await expect(page.getByText('Zatím tu nejsou žádné faktury.')).toBeVisible()
  await expect(deletionNotice(page, `${thisYear}-001`)).toHaveCount(0)
})
