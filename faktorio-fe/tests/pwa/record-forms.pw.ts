import { expect, type Locator, type Page, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import {
  client,
  contact,
  createDatabase,
  createInvoice,
  createOldDatabase,
  description,
  exportDatabase,
  leaveOldDatabase,
  measureScreen,
  origin,
  reach,
  registeredCompany,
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

const registeredName = registeredCompany.obchodniJmeno
const spacedNumber = '123 45 678'

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })
const field = (page: Page, name: string) =>
  page.getByLabel(name, { exact: true })
const editInvoice = (page: Page) => button(page, 'Upravit')
const createButton = (page: Page) =>
  page.getByRole('button', { name: 'Vytvořit fakturu' })
const downloadFromMenu = async (page: Page, item: string) => {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: item, exact: true }).click()
  ])
  return readFile(await file.path(), 'utf8')
}

const answerFromRegistry = (page: Page, dic?: string) =>
  page.addInitScript(
    (company) => {
      const { fetch } = window
      window.fetch = (input, init) =>
        String(input) ===
        `https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/${company.ico}`
          ? Promise.resolve(Response.json(company))
          : fetch(input, init)
    },
    { ...registeredCompany, dic }
  )

const loadFromRegistry = async (page: Page) => {
  await field(page, 'IČO').fill(spacedNumber)
  await button(page, 'Načíst z ARES (ČR)').click()
  await expect(field(page, 'Jméno')).toHaveValue(registeredName)
}

const openStoredContact = async (page: Page) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/contacts`)
  await contact(page, client).click()
  await expect(field(page, 'Jméno')).toHaveValue(client)
}

const openNewContact = async (page: Page) => {
  await createDatabase(page, 'firma')
  await page.goto(`${origin}/contacts/new`)
}

const saveDetails = async (page: Page) => {
  await button(page, 'Uložit').click()
  await expect(page.getByText('Údaje byly úspěšně uloženy')).toBeVisible()
}

const storedRow = async (page: Page, columns: string, table: string) => {
  const database = await exportDatabase(page)
  return database.exec(`SELECT ${columns} FROM ${table}`)[0].values[0]
}

for (const [kind, open, save] of [
  ['new', openNewContact, 'Přidat kontakt'],
  ['stored', openStoredContact, 'Uložit']
] as const) {
  test(`saves a ${kind} contact from the registry without an e-mail`, async ({
    page
  }) => {
    await answerFromRegistry(page)
    await open(page)
    await loadFromRegistry(page)
    await button(page, save).click()
    await expect(contact(page, registeredName)).toBeVisible()
    expect(
      await storedRow(page, 'registration_no, main_email', 'contact')
    ).toEqual([registeredCompany.ico, null])
  })

  test(`refuses a ${kind} contact without a name or with a wrong e-mail`, async ({
    page
  }) => {
    await open(page)
    await field(page, 'Jméno').fill('   ')
    await button(page, save).click()
    await expect(page.getByText('Jméno je povinné')).toBeVisible()
    await field(page, 'Jméno').fill('Odběratel Beta')
    for (const wrongEmail of ['beta', 'beta@']) {
      await field(page, 'Email').fill(wrongEmail)
      await button(page, save).click()
      await expect(page.getByText('Zadejte platný e-mail')).toBeVisible()
    }
    await field(page, 'Email').fill('beta@example.test')
    await button(page, save).click()
    await expect(contact(page, 'Odběratel Beta')).toBeVisible()
    await contact(page, 'Odběratel Beta').click()
    await field(page, 'Email').fill('')
    await button(page, 'Uložit').click()
    await expect(page.getByRole('dialog')).toBeHidden()
    expect(await storedRow(page, 'name, main_email', 'contact')).toEqual([
      'Odběratel Beta',
      null
    ])
  })
}

test('the registry keeps the e-mail and phone of a stored contact', async ({
  page
}) => {
  await answerFromRegistry(page)
  await openStoredContact(page)
  await field(page, 'Email').fill('alfa@example.test')
  await field(page, 'Telefon').fill('123456789')
  await button(page, 'Uložit').click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await contact(page, client).click()
  await loadFromRegistry(page)
  await button(page, 'Uložit').click()
  await expect(contact(page, registeredName)).toBeVisible()
  expect(
    await storedRow(page, 'main_email, phone_number', 'contact')
  ).toEqual(['alfa@example.test', '123456789'])
})

test('saves a contact imported with a name only', async ({ page }) => {
  await createDatabase(page, 'firma')
  await page.goto(`${origin}/contacts`)
  await page.locator('input[accept=".csv"]').setInputFiles({
    name: 'kontakty.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`name\n${client}\n`)
  })
  await contact(page, client).click()
  await field(page, 'Město').fill('Brno')
  await button(page, 'Uložit').click()
  await expect(page.getByRole('dialog')).toBeHidden()
  expect(await storedRow(page, 'name, city', 'contact')).toEqual([
    client,
    'Brno'
  ])
})

test('a contact named like a formula leaves as text and comes back', async ({
  page
}) => {
  const formula = '=1+1'
  await openStoredContact(page)
  await field(page, 'Jméno').fill(formula)
  await button(page, 'Uložit').click()
  await expect(contact(page, formula)).toBeVisible()
  await button(page, 'CSV').click()
  const contacts = await downloadFromMenu(page, 'Export CSV')
  expect(contacts).toContain(`alfa,'${formula},`)

  await page.goto(`${origin}/new-invoice`)
  await expect(page.getByTestId('contact-combobox')).toContainText(formula)
  await field(page, 'Cena/jedn.').fill('100')
  await createButton(page).click()
  await expect(editInvoice(page)).toBeVisible()
  await page.goto(`${origin}/invoices?year=all`)
  await button(page, 'Stáhnout').click()
  const invoices = await downloadFromMenu(page, 'CSV')
  expect(invoices).toContain(`,'${formula},`)

  await createDatabase(page, 'druha')
  await page.goto(`${origin}/contacts`)
  await page.locator('input[accept=".csv"]').setInputFiles({
    name: 'kontakty.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(contacts)
  })
  await expect(contact(page, formula)).toBeVisible()
})

test('nobody becomes a VAT payer by filling in the details by hand', async ({
  page
}) => {
  await createDatabase(page, 'firma')
  await page.goto(`${origin}/my-details`)
  const vatPayer = page.getByRole('checkbox', { name: 'Plátce DPH' })
  await expect(vatPayer).not.toBeChecked()
  for (const [label, value] of [
    ['IČO', spacedNumber],
    ['Jméno', 'Jan Novák'],
    ['Ulice', 'Dlouhá 1'],
    ['Město', 'Praha'],
    ['Poštovní směrovací číslo', '11000']
  ]) {
    await field(page, label).fill(value)
  }
  await field(page, 'IČO').fill('1234567')
  await button(page, 'Uložit').click()
  await expect(page.getByText('IČO musí mít 8 znaků')).toBeVisible()
  await field(page, 'IČO').fill(spacedNumber)
  await saveDetails(page)
  await expect(field(page, 'IČO')).toHaveValue(registeredCompany.ico)
  await page.goto(`${origin}/contacts/new`)
  await field(page, 'Jméno').fill(client)
  await button(page, 'Přidat kontakt').click()
  await expect(contact(page, client)).toBeVisible()
  await createInvoice(page, '2026-001')
  await expect(editInvoice(page)).toBeVisible()
  expect(
    await storedRow(page, 'registration_no, vat_payer', 'user_invoicing_detail')
  ).toEqual([registeredCompany.ico, 0])
  expect(
    await storedRow(page, 'description, vat_rate', 'invoice_item')
  ).toEqual([description, 0])
})

for (const [dic, isPayer] of [
  ['CZ12345678', true],
  [undefined, false]
] as const) {
  test(`the registry makes a company ${isPayer ? 'with' : 'without'} a tax number ${isPayer ? 'a' : 'no'} VAT payer`, async ({
    page
  }) => {
    await answerFromRegistry(page, dic)
    if (isPayer) {
      await createDatabase(page, 'firma')
    } else {
      await leaveOldDatabase(page, await createOldDatabase())
    }
    await page.goto(`${origin}/my-details`)
    const vatPayer = page.getByRole('checkbox', { name: 'Plátce DPH' })
    await expect(vatPayer).toBeChecked({ checked: !isPayer })
    await loadFromRegistry(page)
    await expect(vatPayer).toBeChecked({ checked: isPayer })
    await expect(field(page, 'DIČ')).toHaveValue(dic ?? '')
    await vatPayer.click()
    await saveDetails(page)
    await page.reload()
    await expect(vatPayer).toBeChecked({ checked: !isPayer })
    expect(
      await storedRow(page, 'vat_no, vat_payer', 'user_invoicing_detail')
    ).toEqual([dic ?? null, Number(!isPayer)])
  })
}

const slovakCompany = {
  identifiers: [{ value: '00123456', validFrom: '2020-01-01' }],
  fullNames: [{ value: 'Nová firma, a.s.', validFrom: '2020-01-01' }],
  addresses: [
    {
      validFrom: '2020-01-01',
      street: 'Nová',
      buildingNumber: '12',
      postalCodes: ['04001'],
      municipality: { value: 'Košice' },
      country: { value: 'Slovenská republika' }
    }
  ]
}

for (const form of ['contacts/new', 'my-details']) {
  test(`the Slovak registry fills in ${form} and keeps the typed DIČ`, async ({
    page
  }) => {
    let isAnswering = false
    await page.route('https://api.statistics.sk/**', (route) =>
      isAnswering
        ? route.fulfill({
            headers: { 'Access-Control-Allow-Origin': '*' },
            json: { results: [slovakCompany] }
          })
        : route.fulfill({ status: 503 })
    )
    await createDatabase(page, 'firma')
    await page.goto(`${origin}/${form}`)
    await field(page, 'Jméno').fill('Vyplněno ručně')
    if (form === 'my-details') {
      await page.getByRole('checkbox', { name: 'Plátce DPH' }).check()
    }
    await field(page, 'DIČ').fill('SK2020123456')
    await field(page, 'IČO').fill('123 456')
    await page.getByRole('combobox', { name: 'Registr' }).click()
    await page.getByRole('option', { name: 'RPO (SR)' }).click()
    await button(page, 'Načíst z RPO (SR)').click()
    await expect(
      page.getByText('Registr RPO (SR) neodpovídá, zkuste to za chvíli.')
    ).toBeVisible()
    await expect(field(page, 'Jméno')).toHaveValue('Vyplněno ručně')

    isAnswering = true
    await button(page, 'Načíst z RPO (SR)').click()
    for (const [name, value] of Object.entries({
      IČO: '00123456',
      Jméno: 'Nová firma, a.s.',
      DIČ: 'SK2020123456',
      Ulice: 'Nová 12',
      Město: 'Košice',
      'Poštovní směrovací číslo': '04001',
      Země: 'Slovenská republika'
    })) {
      await expect(field(page, name)).toHaveValue(value)
    }
    if (form === 'my-details') {
      await saveDetails(page)
    }
  })
}

test('a stored VAT payer stays one', async ({
  page
}) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/my-details`)
  await field(page, 'Město').fill('Ostrava')
  await saveDetails(page)
  expect(
    await storedRow(page, 'city, vat_no, vat_payer', 'user_invoicing_detail')
  ).toEqual(['Ostrava', 'CZ12345678', 1])
})

test('a new invoice says what it is waiting for', async ({ page }) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/new-invoice`)
  const customer = page.getByTestId('contact-combobox')
  await expect(customer).toContainText(client)
  const customerMissing = page.getByText('Vyberte odběratele.')
  const priceMissing = page.getByText('Doplňte cenu položky.')
  await expect(priceMissing).toBeVisible()
  await expect(customerMissing).toBeHidden()
  await expect(createButton(page)).toBeDisabled()

  await field(page, 'Cena/jedn.').fill('1000')
  await expect(priceMissing).toBeHidden()
  await expect(createButton(page)).toBeEnabled()

  await field(page, 'Množství').fill('0')
  await expect(page.getByText('Doplňte množství položky.')).toBeVisible()
  await field(page, 'Množství').fill('1')
  await button(page, 'Další položka').click()
  await item(page, 'Cena/jedn.', 1).fill('-1000')
  await expect(page.getByText('Celková cena nesmí být nulová.')).toBeVisible()
  await button(page, 'Odstranit položku').nth(1).click()

  await customer.click()
  await page.getByRole('option', { name: client }).click()
  await expect(customerMissing).toBeVisible()
  await expect(createButton(page)).toBeDisabled()
})

for (const [typed, stored] of [
  ['25,5', 25.5],
  ['24.305', 24.305],
  ['0,05', 0.05]
] as const) {
  test(`a new invoice keeps the typed exchange rate ${typed}`, async ({
    page
  }) => {
    await leaveOldDatabase(page, await createOldDatabase())
    await page.goto(`${origin}/new-invoice`)
    await expect(page.getByTestId('contact-combobox')).toContainText(client)
    await field(page, 'Měna').click()
    await page.getByRole('option', { name: 'EUR' }).first().click()
    await expect(field(page, 'Měna')).toBeFocused()
    await field(page, 'Kurz').selectText()
    await field(page, 'Kurz').pressSequentially(typed)
    await expect(field(page, 'Kurz')).toHaveValue(typed)
    await field(page, 'Cena/jedn.').fill('100')
    await createButton(page).click()
    await expect(editInvoice(page)).toBeVisible()
    expect(await storedRow(page, 'currency, exchange_rate', 'invoice')).toEqual(
      ['EUR', stored]
    )
  })
}

const phone = { width: 375, height: 667 }
const wideScreen = { width: 1280, height: 800 }
const item = (page: Page, name: string, index: number) =>
  page.getByPlaceholder(name, { exact: true }).nth(index)
const saveChanges = (page: Page) => button(page, 'Uložit změny')

const measureForm = async (page: Page) => ({
  ...(await measureScreen(page)),
  ...(await page.evaluate(() => {
    const form = document.querySelector('form')!
    const visible = <T extends HTMLElement>(selector: string) =>
      [...form.querySelectorAll<T>(selector)].filter(
        ({ offsetWidth }) => offsetWidth > 1
      )
    const boxes = visible(
      ':is(button, input, textarea, a.inline-flex):not([aria-hidden])'
    ).map((element) => element.getBoundingClientRect())
    return {
      cutValues: visible(':is(input:not([type=file]))').filter(
        ({ scrollWidth, clientWidth }) => scrollWidth > clientWidth
      ).length,
      overlaps: boxes.filter((box, index) =>
        boxes
          .slice(index + 1)
          .some(
            (other) =>
              box.left < other.right - 1 &&
              other.left < box.right - 1 &&
              box.top < other.bottom - 1 &&
              other.top < box.bottom - 1
          )
      ).length,
      outside: boxes.filter(
        ({ left, right }) => left < 0 || right > window.innerWidth
      ).length
    }
  }))
})
const expectItemsInColumn = async (page: Page) => {
  const right = async (target: Locator) => {
    const { x, width } = (await target.boundingBox())!
    return x + width
  }
  expect(await right(button(page, 'Odstranit položku').first())).toBeCloseTo(
    await right(item(page, 'Popis položky', 0)),
    0
  )
}
const nothingBroken = {
  overflow: 0,
  cutTexts: 0,
  fieldsWithoutLabel: 0,
  cutValues: 0,
  overlaps: 0,
  outside: 0
}

const addressFields = [
  'IČO',
  'DIČ',
  'Jméno',
  'Ulice',
  'Ulice 2',
  'Město',
  'Poštovní směrovací číslo',
  'Email',
  'Telefon',
  'Země'
]
const leftEdges = async (page: Page, names: string[]) =>
  new Set(
    await Promise.all(
      names.map(async (name) => (await field(page, name).boundingBox())!.x)
    )
  )

for (const [form, path, title] of [
  ['billing details', '/my-details', 'Moje fakturační údaje'],
  ['contact', '/contacts/alfa', 'Editace kontaktu']
]) {
  test(`the ${form} have one column on a phone and two on a wide screen`, async ({
    page
  }) => {
    await page.setViewportSize(phone)
    await leaveOldDatabase(page, await createOldDatabase())
    await page.goto(origin + path)
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
    await field(page, 'IČO').fill(registeredCompany.ico)
    const formWidth = (await page.locator('form').boundingBox())!.width
    for (const name of addressFields) {
      const { width } = (await field(page, name).boundingBox())!
      expect(width, name).toBeCloseTo(formWidth, 0)
    }
    expect(await measureForm(page)).toMatchObject(nothingBroken)

    await page.setViewportSize(wideScreen)
    expect((await leftEdges(page, addressFields)).size).toBe(2)
  })
}

const fillItems = async (page: Page) => {
  for (const index of [0, 1, 2]) {
    if (index) {
      await button(page, 'Další položka').click()
    }
    await item(page, 'Popis položky', index).fill(description)
    await item(page, 'Cena/jedn.', index).fill('12345678')
  }
}

test('invoices fit a phone and keep their columns on a wide screen', async ({
  page
}) => {
  await page.setViewportSize(phone)
  await leaveOldDatabase(page, await createOldDatabase())
  await page.goto(`${origin}/new-invoice`)
  await fillItems(page)
  expect(await measureForm(page)).toMatchObject(nothingBroken)
  await expectItemsInColumn(page)
  await field(page, 'Číslo faktury').fill('2026-001')
  await createButton(page).click()
  await editInvoice(page).click()
  await expect(item(page, 'Cena/jedn.', 2)).toHaveValue('12345678')
  expect(await measureForm(page)).toMatchObject(nothingBroken)
  await expectItemsInColumn(page)
  const endings = ['Uložit změny', 'Zrušit změny', 'Zobrazit bez uložení']
  const tops = await Promise.all(
    endings.map(async (name) => (await button(page, name).boundingBox())!.y)
  )
  expect(tops).toEqual([...tops].sort((a, b) => a - b))
  expect(new Set(tops).size).toBe(3)

  const descriptionField = item(page, 'Popis položky', 0)
  await page.setViewportSize({ width: 768, height: 1024 })
  await expect
    .poll(async () => (await descriptionField.boundingBox())!.width)
    .toBeGreaterThan(380)

  await page.setViewportSize(wideScreen)
  const head = ['Číslo faktury', 'Datum zdanitelného plnění', 'Způsob platby']
  expect((await leftEdges(page, head)).size).toBeGreaterThan(1)
  await expect(
    page.locator('form button').filter({ hasText: /změny|uložení/ })
  ).toHaveText(['Zrušit změny', 'Zobrazit bez uložení', 'Uložit změny'])
})

test('fields ask for the keyboard that fits them', async ({ page }) => {
  await leaveOldDatabase(page, await createOldDatabase())
  await createInvoice(page, '2026-001')
  await expect(editInvoice(page)).toBeVisible()
  const invoicePath = new URL(page.url()).pathname
  const decimals = {
    Množství: ['inputmode', 'decimal'],
    'Cena/jedn.': ['inputmode', 'decimal'],
    'DPH %': ['inputmode', 'decimal'],
    'Splatnost (v dnech)': ['inputmode', 'numeric']
  }
  const address = {
    IČO: ['inputmode', 'numeric'],
    Telefon: ['type', 'tel'],
    Email: ['type', 'email']
  }
  for (const [path, keyboards] of [
    ['/my-details', { ...address, Web: ['inputmode', 'url'] }],
    ['/contacts/new', { ...address, 'Web (nepovinné)': ['inputmode', 'url'] }],
    ['/new-invoice', decimals],
    [`${invoicePath}/edit`, decimals]
  ] as const) {
    await page.goto(origin + path)
    for (const [name, [attribute, value]] of Object.entries(keyboards)) {
      await expect(field(page, name)).toHaveAttribute(attribute, value)
    }
    for (const date of path.endsWith('new-invoice') || path.endsWith('edit')
      ? ['Datum vystavení faktury', 'Datum zdanitelného plnění']
      : []) {
      await expect(field(page, date)).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
    }
  }
})

test('goes from the details to an edited invoice on a phone', async ({
  page
}) => {
  await page.setViewportSize(phone)
  await answerFromRegistry(page, 'CZ12345678')
  await createDatabase(page, 'firma')
  await page.goto(`${origin}/my-details`)
  await loadFromRegistry(page)
  await saveDetails(page)

  await page.goto(`${origin}/contacts/new?next=/new-invoice`)
  await loadFromRegistry(page)
  const message = page.getByText('Údaje z ARES (ČR) byly úspěšně načteny')
  await expect(message).toBeVisible()
  await button(page, 'Přidat kontakt').click({ timeout: 2_000 })
  await expect(message).toBeVisible()

  await expect(page.getByTestId('contact-combobox')).toContainText(
    registeredName
  )
  await field(page, 'Cena/jedn.').fill('1000')
  await createButton(page).click()
  await editInvoice(page).click()
  await field(page, 'Množství').fill('1.5')
  await saveChanges(page).click()
  await expect(editInvoice(page)).toBeVisible()
  expect(
    await storedRow(page, 'quantity, unit_price, vat_rate', 'invoice_item')
  ).toEqual([1.5, 1000, 21])
})

test('goes the same way with a keyboard only', async ({ page }) => {
  await answerFromRegistry(page)
  await createDatabase(page, 'firma')
  const typeInto = async (name: string, value: string) => {
    await reach(page, field(page, name))
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.type(value)
  }
  const press = async (name: string) => {
    await reach(page, page.getByRole('button', { name }))
    await page.keyboard.press('Enter')
  }
  await page.goto(`${origin}/my-details`)
  await typeInto('IČO', spacedNumber)
  await press('Načíst z ARES')
  await expect(field(page, 'Jméno')).toHaveValue(registeredName)
  await press('Uložit')
  await expect(page.getByText('Údaje byly úspěšně uloženy')).toBeVisible()

  await page.goto(`${origin}/contacts/new?next=/new-invoice`)
  await typeInto('Jméno', client)
  await press('Přidat kontakt')
  await expect(page.getByTestId('contact-combobox')).toContainText(client)
  await typeInto('Cena/jedn.', '1000')
  await press('Vytvořit fakturu')
  await press('Upravit')
  await typeInto('Cena/jedn.', '2000')
  await press('Uložit změny')
  await expect(editInvoice(page)).toBeVisible()
  expect(await storedRow(page, 'unit_price', 'invoice_item')).toEqual([2000])
})
