import { describe, expect, it, vi } from 'vitest'
import { fetchCompanyFromRegistry } from './companyRegistries'

const { query } = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock('./trpcClient', () => ({
  vanillaTrpcClient: { contacts: { getRpoOrganization: { query } } }
}))

describe('fetchCompanyFromRegistry', () => {
  it('leaves the VAT answer open for the Slovak registry', async () => {
    query.mockResolvedValue({
      name_entries: [{ name: 'Firma', effective_to: null }],
      address_entries: []
    })
    const company = await fetchCompanyFromRegistry('rpo', '123 456')
    expect(query).toHaveBeenCalledWith('123456')
    expect(company.name).toBe('Firma')
    expect(company.vat_payer).toBeUndefined()
  })
})
