import type { Store } from '@evolu/common'
import type { OwnerSyncStatus } from '@evolu/common/local-first'

const silenceLimit = 60_000

export const watchSilence = (
  servers: Pick<Store<{ status: OwnerSyncStatus }[]>, 'get' | 'subscribe'>,
  onChange: (isMainSilent: boolean) => void
) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const stopTimer = () => {
    clearTimeout(timer)
    timer = undefined
  }
  const watch = () => {
    const type = servers.get()[0]?.status.type
    if (type === 'Disconnected' || type === 'Syncing') {
      timer ??= setTimeout(
        () => onChange(navigator.onLine !== false),
        silenceLimit
      )
    } else {
      stopTimer()
      onChange(false)
    }
  }
  const watchAgain = () => {
    stopTimer()
    watch()
  }
  const stopFollowing = servers.subscribe(watch)
  window.addEventListener('online', watchAgain)
  watch()
  return () => {
    window.removeEventListener('online', watchAgain)
    stopFollowing()
    stopTimer()
  }
}
