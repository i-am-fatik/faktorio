import { CloudAlert, CloudCheck, CloudOff, RefreshCw } from 'lucide-react'
import { isServerFull, useSyncStatus } from '@/lib/local-db/useSyncStatus'

const states = {
  Synced: { Icon: CloudCheck, label: 'Synchronizováno' },
  Syncing: { Icon: RefreshCw, label: 'Synchronizuji' },
  Disconnected: { Icon: CloudOff, label: 'Server nedostupný' },
  Error: { Icon: CloudAlert, label: 'Synchronizace selhala' }
}
const full = { Icon: CloudAlert, label: 'Server je plný' }

export const SyncStatus = () => {
  const status = useSyncStatus()
  if (!status || status.type === 'NoRelays') {
    return null
  }
  const { Icon, label } = isServerFull(status) ? full : states[status.type]
  const reason = status.type === 'Error' ? ` (${status.error.type})` : ''
  return (
    <span
      role="status"
      title={label + reason}
      className="flex items-center gap-2 text-sm text-fg-subtle"
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      <span className="sr-only xl:not-sr-only">{label}</span>
    </span>
  )
}
