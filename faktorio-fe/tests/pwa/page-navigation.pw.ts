import { expect, type Locator, type Page, test } from '@playwright/test'
import {
  client,
  createDatabase,
  createInvoice,
  createOldDatabase,
  importDatabase,
  leaveOldDatabase,
  openButton,
  origin,
  reach,
  serveFrontend,
  stayOnDevice
} from './localDatabasePages'

let server: Awaited<ReturnType<typeof serveFrontend>>
test.beforeAll(async () => {
  server = await serveFrontend()
})
test.describe.configure({ timeout: 60_000 })
test.afterAll(() => server.close())
test.beforeEach(({ context }) => stayOnDevice(context))

const newClient = 'Odběratel Beta'
const secretItem = 'Tajná položka'

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })
const link = (page: Page, name: string) =>
  page.getByRole('link', { name, exact: true })
const field = (page: Page, name: string) =>
  page.getByLabel(name, { exact: true })
const chosenContact = (page: Page) => page.getByTestId('contact-combobox')

const openStoredDatabase = async (page: Page) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/invoices`)
}

const filledIn = {
  'Číslo faktury': '2026-77',
  'Datum vystavení faktury': '2026-11-03',
  'Datum zdanitelného plnění': '2026-11-02',
  'Splatnost (v dnech)': '30',
  Kurz: '25.5',
  Poznámka: 'Děkujeme',
  Množství: '1.5',
  Jednotka: 'hodin',
  'Popis položky': secretItem,
  'Cena/jedn.': '4321'
}

const fillInvoice = async (page: Page) => {
  await link(page, 'Vystavit fakturu').click()
  await expect(chosenContact(page)).toContainText(client)
  await field(page, 'Měna').click()
  await page.getByRole('option', { name: 'EUR' }).first().click()
  await expect(field(page, 'Měna')).toBeFocused()
  for (const [name, value] of Object.entries(filledIn)) {
    await field(page, name).fill(value)
  }
  await button(page, 'Další položka').click()
  await field(page, 'Popis položky').last().fill('Druhá')
}

const leaveForContact = async (page: Page) => {
  await link(page, 'Nový kontakt').click()
  await expect(page.getByRole('dialog', { name: 'Nový kontakt' })).toBeVisible()
}

const expectFilledIn = async (page: Page) => {
  for (const [name, value] of Object.entries(filledIn)) {
    await expect(field(page, name).first()).toHaveValue(value)
  }
  await expect(field(page, 'Měna')).toContainText('EUR')
  await expect(field(page, 'Popis položky').last()).toHaveValue('Druhá')
}

const fillFields = async (page: Page, values: Record<string, string>) => {
  for (const [name, value] of Object.entries(values)) {
    await field(page, name).fill(value)
  }
}
const saveDetails = async (page: Page, details: Record<string, string>) => {
  await fillFields(page, details)
  await button(page, 'Uložit').click()
}
const ownDetails = {
  IČO: '12345678',
  Jméno: 'Jan Novák',
  Ulice: 'Dlouhá 1',
  Město: 'Praha',
  'Poštovní směrovací číslo': '11000'
}

test('keeps an invoice while a contact is added from it', async ({ page }) => {
  await openStoredDatabase(page)
  await fillInvoice(page)
  await leaveForContact(page)
  expect(
    await page.evaluate(() =>
      JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state])
    )
  ).not.toContain(secretItem)

  await field(page, 'Jméno').fill(newClient)
  await button(page, 'Přidat kontakt').click()
  await expect(chosenContact(page)).toContainText(newClient)
  await expectFilledIn(page)
  await page.goBack()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expectFilledIn(page)
})

test('gives the invoice back when the contact is given up', async ({
  page
}) => {
  await openStoredDatabase(page)
  await fillInvoice(page)
  await leaveForContact(page)
  await page.keyboard.press('Escape')
  await expect(chosenContact(page)).toContainText(client)
  await expectFilledIn(page)

  await leaveForContact(page)
  await page.goBack()
  await expect(chosenContact(page)).toContainText(client)
  await expectFilledIn(page)

  await page.goForward()
  await field(page, 'Jméno').fill(newClient)
  await button(page, 'Přidat kontakt').click()
  await expect(chosenContact(page)).toContainText(newClient)
  await expectFilledIn(page)
})

test('forgets the invoice once the user goes elsewhere', async ({ page }) => {
  await openStoredDatabase(page)
  await fillInvoice(page)
  await leaveForContact(page)
  await page.evaluate(() => history.go(-2))
  await page.waitForURL(`${origin}/invoices`)
  await link(page, 'Vystavit fakturu').click()
  await expect(field(page, 'Cena/jedn.')).toHaveValue('0')
  await expect(field(page, 'Popis položky')).toHaveValue('')
})

test('shows nothing of the invoice in another database', async ({ page }) => {
  const content = await createOldDatabase()
  await leaveOldDatabase(page, content)
  await importDatabase(page, 'druha.sqlite', content)
  await page.waitForURL(/\/start\/phrase|\/invoices/)
  await page.goto(`${origin}/local-dbs`)
  await link(page, 'Vystavit fakturu').click()
  await page.goBack()
  await fillInvoice(page)
  await leaveForContact(page)
  await page.evaluate(() => history.go(-2))
  await page.waitForURL(`${origin}/local-dbs`)
  await openButton(page, 'firma').click()
  await page.waitForURL(`${origin}/invoices`)
  await link(page, 'Vystavit fakturu').click()
  await expect(field(page, 'Cena/jedn.')).toHaveValue('0')
  await expect(field(page, 'Popis položky')).toHaveValue('')
})

test('leads from an invoice through the details and a contact back', async ({
  page
}) => {
  await createDatabase(page, 'firma')
  await link(page, 'Vystavit fakturu').click()
  await link(page, 'Vyplnit fakturační údaje').click()
  await saveDetails(page, ownDetails)
  await link(page, 'Vytvořit kontakt').click()
  await field(page, 'Jméno').fill(newClient)
  await button(page, 'Přidat kontakt').click()
  await expect(chosenContact(page)).toContainText(newClient)
})

test('leads from the export to the DIČ and back', async ({ page }) => {
  await createDatabase(page, 'firma')
  await link(page, 'Export XML').click()
  await expect(
    page.getByText('Export pro finanční úřad potřebuje vaše DIČ.')
  ).toBeVisible()
  await link(page, 'Doplnit DIČ').click()
  await field(page, 'Plátce DPH').click()
  await saveDetails(page, { ...ownDetails, DIČ: 'CZ12345678' })
  await page.waitForURL(`${origin}/xml-export`)
  await expect(page.getByLabel('Periodicita')).toBeVisible()
})

test('stays in the details without an address to return to', async ({
  page
}) => {
  await openStoredDatabase(page)
  for (const [name, search] of [
    ['Jan První', ''],
    ['Jan Druhý', '?next=https://jinam.example/'],
    ['Jan Třetí', '?next=//jinam.example']
  ]) {
    await page.goto(`${origin}/my-details${search}`)
    await expect(field(page, 'Město')).toHaveValue('Praha')
    await saveDetails(page, { Jméno: name })
    await expect(page.getByText('Údaje byly úspěšně uloženy')).toBeVisible()
    await expect(page).toHaveURL(`${origin}/my-details${search}`)
  }
  for (const [name, next] of [
    ['Klient První', '//jinam.example'],
    ['Klient Druhý', '/.//jinam.example/']
  ]) {
    await page.goto(`${origin}/contacts/new?next=${next}`)
    await field(page, 'Jméno').fill(name)
    await button(page, 'Přidat kontakt').click()
    await expect(page).toHaveURL(`${origin}/contacts`)
  }
})

const phone = { width: 375, height: 667 }
const openMenu = async (page: Page) => {
  await button(page, 'Otevřít menu').click()
  return page.getByRole('dialog', { name: 'Menu' })
}
const markedItems = (page: Page) =>
  page.locator('header a[aria-current=page]:visible').allInnerTexts()

test('the phone menu holds every section and closes after a choice', async ({
  page
}) => {
  await page.setViewportSize(phone)
  await leaveOldDatabase(page, await createOldDatabase(['2026-001']))
  await page.goto(`${origin}/invoices`)
  await expect(link(page, 'Vystavit fakturu')).toBeVisible()

  const menu = await openMenu(page)
  const items = menu.getByRole('link')
  expect(await items.allInnerTexts()).toEqual([
    'Vystavit fakturu',
    'Vystavit ze šablony',
    'Faktury',
    'Export XML',
    'Kontakty',
    'Moje fakturační údaje',
    'Lokální databáze\nfirma',
    'Blog'
  ])
  for (const item of await items.all()) {
    expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  await expect(button(page, 'Zavřít')).toBeVisible()

  await link(page, 'Kontakty').click()
  await expect(menu).toBeHidden()
  await expect(page).toHaveURL(`${origin}/contacts`)
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await (await openMenu(page)).getByRole('link', { name: 'Kontakty' }).click()
  await expect(menu).toBeHidden()
})

test('the phone menu works with a keyboard only', async ({ page }) => {
  await page.setViewportSize(phone)
  await openStoredDatabase(page)
  const opener = button(page, 'Otevřít menu')
  await reach(page, opener)
  await page.keyboard.press('Enter')
  const menu = page.getByRole('dialog', { name: 'Menu' })
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(opener).toBeFocused()

  await page.keyboard.press('Enter')
  await expect(menu).toBeVisible()
  await reach(page, link(page, 'Export XML'))
  await page.keyboard.press('Enter')
  await expect(menu).toBeHidden()
  await expect(page).toHaveURL(`${origin}/xml-export`)
})

test('the menu marks the open section', async ({ page }) => {
  await leaveOldDatabase(page, await createOldDatabase(['2026-001']))
  for (const [path, marked] of [
    ['/', 'Faktury'],
    ['/invoices', 'Faktury'],
    ['/invoices/shared-0', 'Faktury'],
    ['/invoices/shared-0/edit', 'Faktury'],
    ['/contacts', 'Kontakty'],
    ['/contacts/alfa', 'Kontakty'],
    ['/xml-export', 'Export XML'],
    ['/new-invoice', 'Vystavit fakturu'],
    ['/new-invoice?fromTemplate=true', 'Vystavit ze šablony']
  ]) {
    await page.goto(origin + path)
    await expect.poll(() => markedItems(page), path).toEqual([marked])
  }
  await page.goto(`${origin}/my-details`)
  await expect(link(page, 'Faktury')).toBeVisible()
  expect(await markedItems(page)).toEqual([])
})

test('no label of the header touches another at any width', async ({ page }) => {
  await createDatabase(page, 'firma')
  await expect(page.locator('header [role=status]')).toBeVisible()
  for (const width of [375, 640, 767, 768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    const { cut, gaps, overflow } = await page.evaluate(() => {
      const parts = [
        ...document.querySelectorAll('header :is(a, button, [role=status])')
      ]
        .filter((part) => part.clientWidth > 0 || part.matches('span'))
        .map((part) => ({
          cut: part.scrollWidth - part.clientWidth,
          ...part.getBoundingClientRect().toJSON()
        }))
        .filter((box) => box.width > 0)
        .sort((one, other) => one.left - other.left)
      return {
        cut: parts.filter(({ cut }) => cut > 0).length,
        gaps: parts.slice(1).map((box, index) => box.left - parts[index].right),
        overflow: document.documentElement.scrollWidth - window.innerWidth
      }
    })
    expect(Math.round(Math.min(...gaps)), String(width)).toBeGreaterThanOrEqual(4)
    expect(cut, String(width)).toBe(0)
    expect(overflow, String(width)).toBeLessThanOrEqual(0)
    await page.locator('header').screenshot({
      path: test.info().outputPath(`header-${width}.png`)
    })
  }
})

test('every page has its own heading, title and focus', async ({ page }) => {
  await leaveOldDatabase(page, await createOldDatabase(['2026-001']))
  await page.goto(`${origin}/local-dbs`)
  const heading = page.getByRole('heading', { level: 1 })
  const expectPage = async (name: string, title = name) => {
    await expect(page).toHaveTitle(`${title} – Faktorio`)
    await expect(heading).toHaveText(name)
    await expect(heading).toBeFocused()
  }
  await expect(page).toHaveTitle('Lokální databáze – Faktorio')
  await expect(heading).not.toBeFocused()

  await link(page, 'Vystavit fakturu').click()
  await expectPage('Nová faktura')
  await link(page, 'Export XML').click()
  await expectPage('Export XML')
  await link(page, 'Faktury').click()
  await expectPage('Faktury')
  await link(page, '2026-001').click()
  await expectPage('2026-001', 'Faktura 2026-001')
  await button(page, 'Upravit').click()
  await expectPage('Upravit fakturu 2026-001')
  await button(page, 'Uživatelský profil').click()
  await page.getByRole('menuitem', { name: 'Moje fakturační údaje' }).click()
  await expectPage('Moje fakturační údaje')
  await link(page, 'Kontakty').click()
  await expectPage('Kontakty')
  await link(page, client).click()
  await expect(page).toHaveTitle('Editace kontaktu – Faktorio')
  await expect(page.getByRole('dialog', { name: 'Editace kontaktu' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page).toHaveTitle('Kontakty – Faktorio')
  await expect(link(page, client)).toBeFocused()
  await button(page, 'Nový kontakt').click()
  await expect(page).toHaveTitle('Nový kontakt – Faktorio')
})

test('empty lists offer the first step', async ({ context, page }) => {
  await createDatabase(page, 'firma')
  await page.goto(`${origin}/contacts`)
  await link(page, 'Faktury').click()
  await expect(page.getByText('Zatím tu nejsou žádné faktury.')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  for (const control of [
    page.getByRole('textbox'),
    page.getByLabel('Rok'),
    button(page, 'Stáhnout'),
    page.getByRole('table')
  ]) {
    await expect(control).toHaveCount(0)
  }
  await link(page, 'Vystavit první fakturu').click()
  await expect(page).toHaveURL(`${origin}/new-invoice`)

  await link(page, 'Kontakty').click()
  await expect(page.getByText('Zatím tu nejsou žádné kontakty.')).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
  const other = await context.newPage()
  await other.goto(`${origin}/contacts`)
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    button(page, 'Importovat z CSV').click()
  ])
  await chooser.setFiles({
    name: 'kontakty.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`name,city\n${newClient},Brno`)
  })
  await expect(link(page, newClient)).toBeVisible()
  await expect(link(other, newClient)).toBeVisible({ timeout: 15_000 })
  await expect(other.getByText('Zatím tu nejsou')).toHaveCount(0)
})

test('the first invoice from another tab replaces the empty list', async ({
  context,
  page
}) => {
  await openStoredDatabase(page)
  await expect(page.getByText('Zatím tu nejsou žádné faktury.')).toBeVisible()
  await createInvoice(await context.newPage(), '2026-001')
  await expect(link(page, '2026-001')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByLabel('Rok')).toBeVisible()
})

test('a list without a result offers the way back', async ({ page }) => {
  await leaveOldDatabase(
    page,
    await createOldDatabase(['2025-001', '2025-002'])
  )
  const emptyYear = new Date().getFullYear() - 2
  await page.goto(`${origin}/invoices?year=${emptyYear}`)
  await expect(
    page.getByText(`V roce ${emptyYear} nejsou žádné faktury.`)
  ).toBeVisible()
  await button(page, 'Zobrazit všechny roky').click()
  await expect(link(page, '2025-001')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()

  await page.getByRole('textbox').fill('nic takového')
  await expect(page.getByText('Hledání nic nenašlo.')).toBeVisible()
  await button(page, 'Zrušit hledání').click()
  await expect(link(page, '2025-001')).toBeVisible()
  await expect(page.getByRole('textbox')).toHaveValue('')

  await button(page, 'Akce pro fakturu 2025-001').click()
  await page.getByRole('menuitem', { name: 'Smazat' }).click()
  await button(page, 'Smazat').click()
  await expect(link(page, '2025-001')).toBeHidden()
  await page.getByRole('textbox').fill('nic takového')
  await button(page, 'Zrušit hledání').click()
  await expect(page.getByLabel('Rok')).toBeVisible()
  await expect(link(page, '2025-001')).toBeHidden()
  await button(page, 'Zrušit smazání').click()
  await expect(link(page, '2025-001')).toBeVisible()

  await page.goto(`${origin}/contacts/new`)
  await field(page, 'Jméno').fill(newClient)
  await button(page, 'Přidat kontakt').click()
  await link(page, `Faktury pro ${newClient}`).click()
  await expect(
    page.getByText('Tento kontakt nemá žádné faktury.')
  ).toBeVisible()
  await button(page, 'Zrušit filtr kontaktu').click()
  await expect(link(page, '2025-001')).toBeVisible()
})

test('contacts fit a phone', async ({ page }) => {
  await page.setViewportSize(phone)
  await openStoredDatabase(page)
  const longName = 'Velmidlouhýnázevfirmybezmezerkterýsenevejde s.r.o.'
  await page.goto(`${origin}/contacts/new`)
  await field(page, 'Jméno').fill(longName)
  await field(page, 'Email').fill(`${'dlouhy'.repeat(8)}@firma.example`)
  await button(page, 'Přidat kontakt').click()
  for (const name of [client, longName]) {
    for (const target of [link(page, name), link(page, `Faktury pro ${name}`)]) {
      const { x, width, height } = (await target.boundingBox())!
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x + width).toBeLessThanOrEqual(phone.width)
      expect(height).toBeGreaterThanOrEqual(44)
    }
  }
  const card = page.getByRole('listitem').filter({ hasText: client })
  await expect(card.getByRole('definition')).toHaveText(['Brno'])
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    )
  ).toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(page.getByRole('cell', { name: 'Brno', exact: true })).toBeVisible()
})

test('an address that leads nowhere is explained', async ({ page }) => {
  const expectMissing = async (path: string, name: string, offer: string) => {
    await page.goto(origin + path)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name)
    await expect(page.locator('body')).not.toContainText(/not found/i)
    await expect(page.locator('header')).toBeVisible()
    await link(page, offer).click()
  }
  await expectMissing('/nesmysl', 'Stránka neexistuje', 'Přejít na začátek')
  await expect(
    page.getByRole('heading', { name: 'Jak chcete začít?' })
  ).toBeVisible()

  await openStoredDatabase(page)
  for (const path of ['', '/edit', '/isdoc']) {
    await expectMissing(
      `/invoices/neni${path}`,
      'Faktura neexistuje',
      'Přejít na faktury'
    )
    await expect(page).toHaveURL(`${origin}/invoices`)
  }
  await expectMissing('/nesmysl', 'Stránka neexistuje', 'Přejít na faktury')
  await expect(page).toHaveURL(`${origin}/invoices`)
  await expectMissing(
    '/contacts/neni',
    'Kontakt neexistuje',
    'Přejít na kontakty'
  )
  await expect(link(page, client)).toBeVisible()
})

for (const [way, press] of [
  ['by touch', (target: Locator) => target.click()],
  [
    'with a keyboard only',
    async (target: Locator) => {
      await reach(target.page(), target)
      await target.page().keyboard.press('Enter')
    }
  ]
] as const) {
  test(`goes from an empty database to an invoice ${way}`, async ({ page }) => {
    await page.setViewportSize(phone)
    await createDatabase(page, 'firma')
    await page.goto(`${origin}/invoices`)
    await press(link(page, 'Vystavit první fakturu'))
    await press(link(page, 'Vyplnit fakturační údaje'))
    await fillFields(page, ownDetails)
    await press(button(page, 'Uložit'))
    await press(link(page, 'Vytvořit kontakt'))
    await fillFields(page, { Jméno: newClient })
    await press(button(page, 'Přidat kontakt'))
    await expect(chosenContact(page)).toContainText(newClient)
    await fillFields(page, { 'Popis položky': 'Práce', 'Cena/jedn.': '1000' })
    await press(page.getByRole('button', { name: 'Vytvořit fakturu' }))
    await expect(page).toHaveTitle(/^Faktura .+ – Faktorio$/)
    await expect(button(page, 'Upravit')).toBeVisible()
  })
}

test('a late registry answer never fills another contact', async ({ page }) => {
  let answer = () => {}
  const answered = new Promise<void>((resolve) => {
    answer = resolve
  })
  await page.route('https://ares.gov.cz/**', async (route) => {
    await answered
    await route.fulfill({
      json: { ico: '12345678', obchodniJmeno: 'Cizí firma s.r.o.' }
    })
  })
  await openStoredDatabase(page)
  await page.goto(`${origin}/contacts/new`)
  await field(page, 'Jméno').fill(newClient)
  await button(page, 'Přidat kontakt').click()

  await link(page, client).click()
  await field(page, 'IČO').fill('12345678')
  const asked = page.waitForRequest('https://ares.gov.cz/**')
  await page.getByRole('button', { name: /ARES/ }).last().click()
  await asked
  await page.keyboard.press('Escape')
  await link(page, newClient).click()
  await expect(field(page, 'Jméno')).toHaveValue(newClient)
  const response = page.waitForResponse('https://ares.gov.cz/**')
  answer()
  await response
  await page.waitForTimeout(500)
  await expect(field(page, 'Jméno')).toHaveValue(newClient)
})

test('a deleted contact is explained when the user goes back', async ({
  page
}) => {
  await openStoredDatabase(page)
  await page.goto(`${origin}/contacts`)
  const confirmation = page.getByRole('button', { name: 'Smazat' })
  await link(page, client).click()
  await confirmation.click()
  await page.goBack()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await link(page, client).click()
  await confirmation.click()
  await confirmation.last().click()
  await expect(page.getByText('Zatím tu nejsou žádné kontakty.')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await page.goBack()
  await expect(page.getByText('Kontakt neexistuje')).toBeVisible()
})

test('an invoice from another one survives a trip for a contact', async ({
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase(['2026-001']))
  await page.goto(`${origin}/new-invoice?duplicateFrom=shared-0`)
  await expect(chosenContact(page)).toContainText(client)
  await button(page, 'Další položka').click()
  await field(page, 'Popis položky').fill(secretItem)
  await leaveForContact(page)
  await field(page, 'Jméno').fill(newClient)
  await button(page, 'Přidat kontakt').click()
  await expect(chosenContact(page)).toContainText(newClient)
  await expect(field(page, 'Popis položky')).toHaveValue(secretItem)
})

test('the choice of a template never opens over a filled invoice', async ({
  page
}) => {
  await openStoredDatabase(page)
  await page.goto(`${origin}/new-invoice?fromTemplate=true`)
  const choice = page.getByRole('dialog', { name: 'Načíst šablonu' })
  await expect(choice).toBeVisible()
  await page.keyboard.press('Escape')
  await fillFields(page, { 'Popis položky': secretItem })
  await leaveForContact(page)
  await page.keyboard.press('Escape')
  await expect(field(page, 'Popis položky')).toHaveValue(secretItem)
  await page.goBack()
  await expect(field(page, 'Popis položky')).toHaveValue(secretItem)
  await expect(choice).toBeHidden()
})
