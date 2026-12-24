import { expect, type Page, test } from '@playwright/test'
import {
  client,
  contact,
  createDatabase,
  createInvoice,
  createOldDatabase,
  description,
  exportDatabase,
  leaveOldDatabase,
  origin,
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
const createButton = (page: Page) =>
  page.getByRole('button', { name: 'Vytvořit fakturu' })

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
  await saveDetails(page)
  await expect(field(page, 'IČO')).toHaveValue(registeredCompany.ico)
  await page.goto(`${origin}/contacts/new`)
  await field(page, 'Jméno').fill(client)
  await button(page, 'Přidat kontakt').click()
  await expect(contact(page, client)).toBeVisible()
  await createInvoice(page, '2026-001')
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

  await customer.click()
  await page.getByRole('option', { name: client }).click()
  await expect(customerMissing).toBeVisible()
  await expect(createButton(page)).toBeDisabled()
})
