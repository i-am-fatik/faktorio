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
