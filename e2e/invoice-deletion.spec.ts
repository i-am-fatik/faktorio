import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'

const url = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:5173'
const invoice = {
  id: 'invoice-to-delete',
  number: '2027-001',
  client_name: 'Client',
  currency: 'CZK',
  exchange_rate: 1,
  issued_on: '2027-01-01',
  taxable_fulfillment_due: '2027-01-01',
  due_on: '2027-01-15',
  subtotal: 100,
  total: 100,
  native_subtotal: 100,
  native_total: 100
}

const confirmDeletion = async (page: Page) => {
  const askedToDelete: string[] = []
  await page.clock.install()
  await page.addInitScript(() => {
    localStorage.setItem('auth_token', 'invoice-deletion-test-token')
    localStorage.setItem(
      'auth_user',
      JSON.stringify({
        id: 'owner',
        name: 'Seller',
        email: 'seller@example.test'
      })
    )
  })
  await page.route('**/trpc/**', async (route) => {
    const requestUrl = new URL(route.request().url())
    const procedures = requestUrl.pathname.split('/trpc/')[1].split(',')
    const response = procedures.map((procedure) => {
      let json: unknown = null
      if (procedure === 'invoices.delete') {
        askedToDelete.push(procedure)
      }
      if (procedure === 'invoices.listInvoices') {
        json = askedToDelete.length > 0 ? [] : [invoice]
      }
      return { result: { data: { json } } }
    })
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(response)
    })
  })
  await page.goto(`${url}/invoices`)
  await page
    .getByRole('button', { name: `Akce pro fakturu ${invoice.number}` })
    .click()
  await page.getByRole('menuitem', { name: 'Smazat' }).click()
  await page.getByRole('button', { name: 'Smazat', exact: true }).click()
  await expect(
    page.getByText('Faktura bude smazána za 10 sekund.')
  ).toBeVisible()
  await expect(page.getByRole('link', { name: invoice.number })).toBeHidden()
  return askedToDelete
}

test('never asks the server to delete an invoice taken back in time', async ({
  page
}) => {
  const askedToDelete = await confirmDeletion(page)
  await page.clock.runFor(5_000)
  await page.getByRole('button', { name: 'Zrušit smazání' }).click()
  await expect(page.getByRole('link', { name: invoice.number })).toBeVisible()
  await page.clock.runFor(20_000)
  expect(askedToDelete).toEqual([])
})

test('asks the server to delete an invoice only after 10 seconds', async ({
  page
}) => {
  const askedToDelete = await confirmDeletion(page)
  await page.clock.runFor(8_000)
  expect(askedToDelete).toEqual([])
  await page.clock.runFor(3_000)
  await expect.poll(() => askedToDelete).toEqual(['invoices.delete'])
  await expect(page.getByText('Faktura smazána.')).toBeVisible()
})
