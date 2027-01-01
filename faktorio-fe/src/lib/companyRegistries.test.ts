import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  explainRegistryProblem,
  fetchCompanyFromRegistry,
  normalizeRegistrationNo
} from './companyRegistries'

describe('normalizeRegistrationNo', () => {
  it('drops the spaces between digits only', () => {
    expect(normalizeRegistrationNo(' 123 45 678 ')).toBe('12345678')
    expect(normalizeRegistrationNo(' HRB 12345 B ')).toBe('HRB 12345 B')
  })
})

const since = { validFrom: '2020-01-01' }
const until2020 = { validFrom: '1995-01-01', validTo: '2019-12-31' }
const company = {
  identifiers: [{ value: '00123456', ...since }],
  fullNames: [
    { value: 'Nová firma, a.s.', ...since },
    { value: 'Stará firma, a.s.', ...until2020 }
  ],
  addresses: [
    {
      street: 'Stará',
      municipality: { value: 'Bratislava' },
      ...until2020
    },
    {
      street: 'Nová',
      regNumber: 0,
      buildingNumber: '12',
      postalCodes: ['04001'],
      municipality: { value: 'Košice' },
      country: { value: 'Slovenská republika' },
      ...since
    }
  ]
}
const earlierOwner = {
  ...company,
  identifiers: [{ value: '00123456', ...until2020 }],
  fullNames: [{ value: 'Bývalý držitel', ...since }]
}

const answer = (results: unknown[]) => {
  const fetch = vi.fn(async (..._request: unknown[]) =>
    Response.json({ results })
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}
const loadProblem = () =>
  fetchCompanyFromRegistry('rpo', '00123456').then(
    () => 'loaded',
    (problem) => explainRegistryProblem('rpo', problem)
  )

describe('fetchCompanyFromRegistry', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('loads the current details of a Slovak company and leaves DIČ and VAT open', async () => {
    const fetch = answer([earlierOwner, company])
    expect(await fetchCompanyFromRegistry('rpo', '123 456')).toEqual({
      registration_no: '00123456',
      name: 'Nová firma, a.s.',
      street: 'Nová 12',
      street2: '',
      city: 'Košice',
      zip: '04001',
      country: 'Slovenská republika'
    })
    expect(fetch.mock.calls[0][0]).toBe(
      'https://api.statistics.sk/rpo/v1/search?identifier=00123456'
    )
  })

  it.each([
    [{ regNumber: 7 }, 'Nová 7/12'],
    [{ regNumber: 7, buildingNumber: undefined }, 'Nová 7'],
    [{ street: undefined }, 'Košice 12']
  ])('joins the address with %j', async (changed, street) => {
    const address = { ...company.addresses[1], ...changed }
    answer([{ ...company, addresses: [address] }])
    expect(await fetchCompanyFromRegistry('rpo', '00123456')).toMatchObject({
      street
    })
  })

  it.each([
    [[]],
    [[earlierOwner]],
    [[{ ...company, fullNames: [company.fullNames[1]] }]],
    [[{ ...company, addresses: [company.addresses[0]] }]]
  ])(
    'loads nothing when the registry has no current company under the number',
    async (results) => {
      answer(results)
      expect(await loadProblem()).toBe(
        'Registr RPO (SR) pod tímto IČO žádnou firmu nevede.'
      )
    }
  )

  it.each([
    async () => new Response('', { status: 503 }),
    async () => {
      throw new DOMException('The operation timed out', 'TimeoutError')
    }
  ])('says that the registry does not answer', async (fetch) => {
    vi.stubGlobal('fetch', fetch)
    expect(await loadProblem()).toBe(
      'Registr RPO (SR) neodpovídá, zkuste to za chvíli.'
    )
  })
})
