import { describe, expect, it, vi } from 'vitest'
import {
  fetchCompanyFromRegistry,
  normalizeRegistrationNo
} from './companyRegistries'

const { query } = vi.hoisted(() => ({ query: vi.fn() }))
vi.mock('./trpcClient', () => ({
  vanillaTrpcClient: { contacts: { getRpoOrganization: { query } } }
}))

describe('normalizeRegistrationNo', () => {
  it('drops the spaces between digits only', () => {
    expect(normalizeRegistrationNo(' 123 45 678 ')).toBe('12345678')
    expect(normalizeRegistrationNo(' HRB 12345 B ')).toBe('HRB 12345 B')
  })
})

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
