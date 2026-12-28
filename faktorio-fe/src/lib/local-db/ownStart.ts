import { createStore, type RelayUrl } from '@evolu/common'
import { difference, union } from 'lodash-es'
import type { LocalEvolu } from './evoluSchema'
import {
  addedServerChange,
  loadShared,
  settingsUseChange,
  type SharedEvolu
} from './sharedSettings'
import type { Change } from './storedChanges'
import { hasServerRows, listedServer, mainServer } from './syncServers'

const longestReconnect = 45_000
const answerLimit = 10_000
const retryAfter = 500

export const openOwnStart = ({
  evolu,
  shared,
  mark,
  listServers,
  isSynced,
  isConnected,
  finishSync,
  store
}: {
  evolu: LocalEvolu
  shared: SharedEvolu | null
  mark: { isSet: () => boolean; clear: () => void }
  listServers: () => readonly RelayUrl[]
  isSynced: (url: RelayUrl) => boolean
  isConnected: (shared: SharedEvolu, url: RelayUrl) => boolean
  finishSync: (shared: SharedEvolu, url: RelayUrl) => Promise<boolean>
  store: (changes: Change[]) => Promise<void>
}) => {
  const isStarting = createStore(mark.isSet())

  const isEntered = (url: RelayUrl) => listServers()[0] === url

  const waitForShared = async (url: RelayUrl) => {
    let giveUpAt = Date.now() + longestReconnect
    while (shared && isEntered(url) && Date.now() < giveUpAt) {
      if (await finishSync(shared, url)) {
        return loadShared(shared)
      }
      if (isConnected(shared, url)) {
        giveUpAt = Math.min(giveUpAt, Date.now() + answerLimit)
      }
      await new Promise((resolve) => setTimeout(resolve, retryAfter))
    }
    return []
  }

  const takeShared = async (entered: RelayUrl) => {
    const offered = await waitForShared(entered)
    const added = difference(offered, [entered])
    if (
      offered.length > 0 &&
      isEntered(entered) &&
      !(await hasServerRows(evolu))
    ) {
      await store([
        ...union([entered], offered).map(listedServer),
        mainServer(entered),
        ...added.map((url) => addedServerChange(url, true)),
        settingsUseChange('taking', {
          servers: offered,
          leaving: difference([entered], offered)
        })
      ])
    }
  }

  let isFinishing = false
  const finish = async (): Promise<void> => {
    if (!isStarting.get() || isFinishing) {
      return
    }
    isFinishing = true
    const [entered] = listServers()
    try {
      const existedBefore = await hasServerRows(evolu)
      if (!existedBefore && !isSynced(entered)) {
        return
      }
      if (!existedBefore) {
        await takeShared(entered)
      }
      if (existedBefore || isEntered(entered)) {
        mark.clear()
        isStarting.set(false)
      }
    } finally {
      isFinishing = false
    }
    await finish()
  }

  return { isStarting, finish }
}
