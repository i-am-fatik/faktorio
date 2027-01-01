import { readFile } from 'node:fs/promises'
import { expect, test } from './fixtures'

const url = process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:5173'
const supplyDate = `${new Date().getFullYear()}-01-15`
const invoice = {
  id: 'received',
  supplier_name: '=1+1',
  invoice_number: 'D-1',
  issue_date: supplyDate,
  taxable_supply_date: supplyDate,
  due_date: supplyDate,
  total_without_vat: 100,
  total_with_vat: 121,
  currency: 'CZK'
}

test('exports a supplier named like a formula as text', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('auth_token', 'received-csv-test-token')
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
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(
        procedures.map((procedure) => ({
          result: {
            data: {
              json: procedure === 'receivedInvoices.list' ? [invoice] : []
            }
          }
        }))
      )
    })
  })
  await page.goto(`${url}/received-invoices`)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Stáhnout CSV' }).click()
  ])
  expect(await readFile(await download.path(), 'utf8')).toContain(
    "received,'=1+1,D-1"
  )
})
