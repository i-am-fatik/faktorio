import {
  createContext,
  type ReactNode,
  type MutableRefObject,
  useContext,
  useEffect,
  useRef
} from 'react'
import { useLocation } from 'wouter'
import type { NewInvoiceValues } from './NewInvoicePage'

type KeptInvoice = {
  values: NewInvoiceValues
  offeredNumber: string
  bankAccountId: string
  isRateTyped: boolean
}

const KeptInvoiceContext = createContext<MutableRefObject<KeptInvoice | null>>({
  current: null
})
export const useKeptInvoice = () => useContext(KeptInvoiceContext)

export const chooseContact = (
  keptInvoice: MutableRefObject<KeptInvoice | null>,
  { id, language }: { id: string; language: string }
) => {
  if (!keptInvoice.current) return
  keptInvoice.current.values.client_contact_id = id
  keptInvoice.current.values.language = language
}

const wayToContactAndBack = ['/new-invoice', '/contacts/new']

export const KeptInvoiceProvider = ({ children }: { children: ReactNode }) => {
  const keptInvoice = useRef<KeptInvoice | null>(null)
  const [location] = useLocation()
  useEffect(() => {
    if (!wayToContactAndBack.includes(location)) keptInvoice.current = null
  }, [location])
  return (
    <KeptInvoiceContext.Provider value={keptInvoice}>
      {children}
    </KeptInvoiceContext.Provider>
  )
}
