import { type FormEvent, useState } from 'react'
import { Redirect, useLocation } from 'wouter'
import { SpinnerContainer } from '@/components/SpinnerContainer'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ButtonLink } from '@/components/ui/link'
import {
  fetchCompanyFromRegistry,
  isValidRegistrationNo,
  normalizeRegistrationNo,
  type RegistryCompanyData
} from '@/lib/companyRegistries'
import { trpcClient } from '@/lib/trpcClient'
import { SetupScreen } from './SetupScreen'

export const BillingDetails = () => {
  const [, navigate] = useLocation()
  const utils = trpcClient.useUtils()
  const stored = trpcClient.invoicingDetails.useQuery()
  const upsert = trpcClient.upsertInvoicingDetails.useMutation()
  const [registrationNo, setRegistrationNo] = useState('')
  const [company, setCompany] = useState<Required<RegistryCompanyData>>()
  const [isVatPayer, setIsVatPayer] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [problem, setProblem] = useState<string>()

  const registrationDigits = normalizeRegistrationNo(registrationNo)

  const load = async (event: FormEvent) => {
    event.preventDefault()
    if (!isValidRegistrationNo('ares', registrationDigits)) {
      setProblem('IČO má osm číslic.')
      return
    }
    setProblem(undefined)
    setIsLoading(true)
    try {
      const found = await fetchCompanyFromRegistry('ares', registrationDigits)
      setCompany(found as Required<RegistryCompanyData>)
      setIsVatPayer(Boolean(found.vat_payer))
    } catch (error) {
      console.error(error)
      setProblem('Údaje se z ARES nenačetly. Zkontrolujte IČO.')
    } finally {
      setIsLoading(false)
    }
  }

  const save = async (savedCompany: Required<RegistryCompanyData>) => {
    await upsert.mutateAsync({
      ...savedCompany,
      registration_no: registrationDigits,
      vat_payer: isVatPayer
    })
    await utils.invoicingDetails.invalidate()
    navigate('/new-invoice', { replace: true })
  }

  if (stored.isLoading) {
    return <SpinnerContainer loading={true} />
  }
  const hadDetailsBefore = stored.data && upsert.isIdle
  if (hadDetailsBefore) {
    return <Redirect to="/invoices" replace />
  }

  return (
    <SetupScreen title="Vaše fakturační údaje" problem={problem}>
      <form onSubmit={load} noValidate className="space-y-2">
        <Label htmlFor="registration-no">IČO</Label>
        <div className="flex gap-2">
          <Input
            id="registration-no"
            value={registrationNo}
            onChange={(event) => {
              setRegistrationNo(event.target.value)
              setCompany(undefined)
            }}
            inputMode="numeric"
            autoComplete="off"
            disabled={isLoading}
          />
          <Button
            type="submit"
            variant={company ? 'outline' : 'default'}
            className="shrink-0"
            disabled={isLoading}
          >
            {isLoading ? 'Načítám...' : 'Načíst z ARES'}
          </Button>
        </div>
      </form>
      {company && (
        <>
          <address className="not-italic">
            <p className="font-bold">{company.name}</p>
            <p>{company.street}</p>
            <p>
              {company.zip} {company.city}
            </p>
            {company.vat_no && <p>DIČ: {company.vat_no}</p>}
          </address>
          <div className="flex items-center gap-2">
            <Checkbox
              id="vat-payer"
              checked={isVatPayer}
              onCheckedChange={(checked) => setIsVatPayer(checked === true)}
            />
            <Label htmlFor="vat-payer">Jsem plátce DPH</Label>
          </div>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {company && (
          <Button onClick={() => save(company)} disabled={upsert.isPending}>
            Uložit a vystavit fakturu
          </Button>
        )}
        {problem && (
          <ButtonLink href="/my-details" variant="outline">
            Vyplnit ručně
          </ButtonLink>
        )}
        <Button variant="outline" onClick={() => navigate('/invoices')}>
          Přeskočit
        </Button>
      </div>
    </SetupScreen>
  )
}
