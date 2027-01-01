const RPO_SEARCH_URL = 'https://api.statistics.sk/rpo/v1/search'

type Dated = { validFrom: string; validTo?: string }

type RpoAddress = Dated & {
  street?: string
  regNumber?: number
  buildingNumber?: string
  postalCodes?: string[]
  municipality?: { value: string }
  country?: { value: string }
}

type RpoOrganization = {
  identifiers?: (Dated & { value: string })[]
  fullNames?: (Dated & { value: string })[]
  addresses?: RpoAddress[]
}

export class RpoProblem extends Error {}

const findCurrent = <Entry extends Dated>(entries: Entry[] = []) =>
  entries.find(({ validTo }) => !validTo)

const searchRpo = async (ico: string): Promise<RpoOrganization[]> => {
  try {
    const response = await fetch(`${RPO_SEARCH_URL}?identifier=${ico}`, {
      signal: AbortSignal.timeout(10_000)
    })
    if (!response.ok) {
      throw new Error(`RPO request failed: ${response.status}`)
    }
    return (await response.json()).results
  } catch (error) {
    console.error(error)
    throw new RpoProblem('Registr RPO (SR) neodpovídá, zkuste to za chvíli.')
  }
}

export const fetchRpoCompany = async (registrationNo: string) => {
  const ico = registrationNo.padStart(8, '0')
  const organization = (await searchRpo(ico)).find(
    ({ identifiers }) => findCurrent(identifiers)?.value === ico
  )
  const name = findCurrent(organization?.fullNames)?.value
  const address = findCurrent(organization?.addresses)
  if (!name || !address) {
    throw new RpoProblem('Registr RPO (SR) pod tímto IČO žádnou firmu nevede.')
  }

  const city = address.municipality?.value ?? ''
  const houseNumber = [address.regNumber, address.buildingNumber]
    .filter(Boolean)
    .join('/')
  return {
    registration_no: ico,
    name,
    street: `${address.street || city} ${houseNumber}`.trim(),
    street2: '',
    city,
    zip: address.postalCodes?.[0] ?? '',
    country: address.country?.value ?? 'Slovenská republika'
  }
}
