import { useQuery } from '@tanstack/react-query'
import { useDb } from '@/lib/local-db/DbContext'
import { useSyncStatus } from '@/lib/local-db/useSyncStatus'

export const ProvisionalNumber = ({
  invoice
}: {
  invoice: { id: string; number: string }
}) => {
  const { localDatabase } = useDb()
  const status = useSyncStatus()
  const { data: provisionalNumbers = [] } = useQuery({
    queryKey: ['provisionalNumbers', status],
    queryFn: () => localDatabase!.sync.findProvisionalNumbers(),
    enabled: localDatabase !== null
  })
  const isProvisional = provisionalNumbers.some(
    ({ id, number }) => id === invoice.id && number === invoice.number
  )
  return isProvisional ? (
    <span
      title="Od zapsání čísla se zařízení nesynchronizovalo, stejné číslo může mít faktura na jiném zařízení."
      className="ml-2 inline-flex items-center rounded-full bg-warning-subtle px-2 py-0.5 text-xs font-medium text-warning-fg"
    >
      prozatímní
    </span>
  ) : null
}
