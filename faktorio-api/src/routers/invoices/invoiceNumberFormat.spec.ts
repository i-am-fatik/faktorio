import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createClient, type Client } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { migrate } from 'drizzle-orm/libsql/migrator'
import * as schema from 'faktorio-db/schema'
import { invoiceRouter } from './invoiceRouter'
import type { TrpcContext } from '../../trpcContext'

let client: Client
let ctx: TrpcContext
const supplied = '2026-01-31'

const createInvoice = (context: TrpcContext, number: string) =>
  invoiceRouter.createCaller(context).create({
    invoice: {
      number,
      client_contact_id: `contact-${context.user?.id}`,
      due_in_days: 14,
      issued_on: supplied,
      taxable_fulfillment_due: supplied
    },
    items: [{ description: 'Service', quantity: 1, unit_price: 100 }]
  })

const contextOf = async (db: TrpcContext['db'], id: string) => {
  const [user] = await db
    .insert(schema.userT)
    .values({ id, email: `${id}@example.com`, name: id })
    .returning()
  await db.insert(schema.userInvoicingDetailsTb).values({
    user_id: id,
    name: 'Seller',
    street: '',
    city: '',
    zip: '',
    country: 'CZ',
    invoice_number_format: '{YYYY}-{MM}-{DD}-{N}'
  })
  await db
    .insert(schema.contactTb)
    .values({ id: `contact-${id}`, user_id: id, name: 'Client' })
  return {
    db,
    user,
    env: {} as TrpcContext['env'],
    req: new Request('https://app.example.com'),
    sendEmail: vi.fn(),
    generateToken: vi.fn()
  }
}

beforeEach(async () => {
  client = createClient({ url: ':memory:' })
  const db = drizzle(client, { schema })
  await migrate(db, { migrationsFolder: '../faktorio-db/drizzle' })
  ctx = await contextOf(db, 'owner')
  for (const number of ['2026-01-31-1', '2026-01-31-2', '2026-001']) {
    await createInvoice(ctx, number)
  }
})

afterEach(() => client.close())

describe('next invoice number', () => {
  it('follows the saved format', async () => {
    const caller = invoiceRouter.createCaller(ctx)
    expect(await caller.nextNumber({ taxable_fulfillment_due: supplied })).toBe(
      '2026-01-31-3'
    )
  })

  it('follows a format that is not saved yet', async () => {
    const caller = invoiceRouter.createCaller(ctx)
    expect(
      await caller.nextNumber({
        taxable_fulfillment_due: supplied,
        format: '{YYYY}-{NNN}'
      })
    ).toBe('2026-002')
    await expect(
      caller.nextNumber({ taxable_fulfillment_due: supplied, format: '{YYYY}' })
    ).rejects.toThrow('právě jedno počítadlo')
  })

  it('numbers 2026-002 when no format was saved', async () => {
    await ctx.db
      .update(schema.userInvoicingDetailsTb)
      .set({ invoice_number_format: null })
    const caller = invoiceRouter.createCaller(ctx)
    expect(await caller.nextNumber({ taxable_fulfillment_due: supplied })).toBe(
      '2026-002'
    )
  })

  it('leaves out the invoices of another user', async () => {
    const other = await contextOf(ctx.db, 'other')
    await createInvoice(other, '2026-01-31-7')
    const caller = invoiceRouter.createCaller(ctx)
    expect(await caller.nextNumber({ taxable_fulfillment_due: supplied })).toBe(
      '2026-01-31-3'
    )
  })
})
