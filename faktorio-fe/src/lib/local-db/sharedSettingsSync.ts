import {
  constVoid,
  createStore,
  type RelayUrl,
  type Store
} from '@evolu/common'
import type { OwnerSyncStatus } from '@evolu/common/local-first'
import { difference, intersection, isEqual } from 'lodash-es'
import type { LocalEvolu } from './evoluSchema'
import { openOwnStart } from './ownStart'
import {
  addedServerChange,
  findOffer,
  forgottenAddedServerChange,
  isMoving,
  loadShared,
  loadUse,
  type SettingsUse,
  settingsUseChange,
  type SharedEvolu,
  storeShared,
  subscribeToShared,
  subscribeToUse
} from './sharedSettings'
import { watchSilence } from './silentServer'
import { type Change, storeTogether } from './storedChanges'
import {
  hasListedServers,
  listedServer,
  loadServers,
  mainServer,
  removedServer
} from './syncServers'

export type Sharing = {
  isShared: (servers: RelayUrl[]) => boolean
  isUnreachedAccepted: (removed: RelayUrl) => boolean
}

type OwnChange = {
  applyTo: (servers: RelayUrl[]) => RelayUrl[]
  removed?: RelayUrl
}

type Readable<Value> = Pick<Store<Value>, 'get' | 'subscribe'>
type ServerState = { url: RelayUrl; status: OwnerSyncStatus }

const findAddedToRemove = (use: SettingsUse) =>
  isMoving(use) ? [] : difference(use.added, use.taking)

export const openSharedSettings = async ({
  evolu,
  shared,
  relay,
  storedServers,
  servers,
  restore,
  leavingServers,
  listServers,
  storeFirstServer,
  isConnected,
  isSharedSynced,
  finishSync,
  startMark
}: {
  evolu: LocalEvolu
  shared: SharedEvolu | null
  relay: Readable<RelayUrl | null>
  storedServers: Readable<readonly RelayUrl[]>
  servers: Readable<ServerState[]>
  restore: Readable<'pending' | 'empty' | 'done'>
  leavingServers: Store<readonly RelayUrl[]>
  listServers: () => readonly RelayUrl[]
  storeFirstServer: () => Promise<void>
  isConnected: (synced: SharedEvolu, url: RelayUrl) => boolean
  isSharedSynced: () => boolean
  finishSync: (
    synced: LocalEvolu | SharedEvolu,
    url: RelayUrl
  ) => Promise<boolean>
  startMark: { isSet: () => boolean; clear: () => void }
}) => {
  const sharedServers = createStore(
    shared ? await loadShared(shared) : [],
    isEqual
  )
  const use = createStore(await loadUse(evolu), isEqual)
  const isSharedKnown = createStore(false)
  const isMainSilent = createStore(false)
  const unsyncedBeforeMove = createStore<RelayUrl[]>([], isEqual)

  const statusOf = (url: RelayUrl) =>
    servers.get().find((server) => server.url === url)?.status.type
  const isSynced = (url: RelayUrl) => statusOf(url) === 'Synced'
  const isMainSynced = () => isSynced(listServers()[0])

  const reload = async () => {
    use.set(await loadUse(evolu))
  }
  const store = async (changes: Change[]) => {
    await storeTogether(evolu, changes)
    await reload()
  }
  const ownStart = openOwnStart({
    evolu,
    shared,
    mark: startMark,
    listServers,
    isSynced,
    isConnected,
    finishSync,
    store
  })
  const { isStarting } = ownStart

  const describe = () => {
    const isReady =
      shared !== null && restore.get() !== 'pending' && !isStarting.get()
    const current = use.get()
    return {
      number: shared?.appOwner.id ?? null,
      isStarting: isStarting.get(),
      isMainSilent: isMainSilent.get(),
      isUsed: current.taken.length > 0,
      shared: sharedServers.get(),
      isSharedKnown: isSharedKnown.get(),
      leftovers: intersection(listServers(), findAddedToRemove(current)),
      offer: isReady
        ? findOffer(sharedServers.get(), [...listServers()], current)
        : null,
      move: isMoving(current)
        ? { servers: current.taking, unsynced: unsyncedBeforeMove.get() }
        : null
    }
  }
  const state = createStore(describe(), isEqual)
  const refresh = () => state.set(describe())

  const learnShared = async () => {
    if (shared && !isSharedKnown.get() && isSharedSynced()) {
      sharedServers.set(await loadShared(shared))
      isSharedKnown.set(true)
    }
  }

  const changesForgettingAddedExcept = (waiting: RelayUrl[]) =>
    difference(listServers(), waiting).map(forgottenAddedServerChange)

  const changesAfterSharing = (chosen: RelayUrl[]) => [
    settingsUseChange('taken', { servers: chosen }),
    settingsUseChange('kept', { servers: chosen }),
    settingsUseChange('taking', { servers: [] }),
    ...changesForgettingAddedExcept(
      difference(findAddedToRemove(use.get()), chosen)
    )
  ]

  const share = async (chosen: RelayUrl[]) => {
    await storeFirstServer()
    await storeShared(shared!, chosen)
    await store(changesAfterSharing(chosen))
  }

  const storeOwnChange = async (
    changes: Change[],
    { applyTo, removed }: OwnChange,
    sharing?: Sharing
  ) => {
    const current = await loadUse(evolu)
    if (current.taken.length === 0) {
      await store(changes)
      return
    }
    const previous = shared ? await loadShared(shared) : []
    if (!shared || previous.length === 0) {
      await store([
        ...changes,
        settingsUseChange('kept', { servers: current.taken })
      ])
      return
    }
    const chosen = applyTo(previous)
    const offer = findOffer(previous, await loadServers(evolu), current)
    const isOfferOpen = offer !== null && !offer.isKept
    if (isEqual(chosen, previous) || isOfferOpen) {
      await store(changes)
      return
    }
    if (chosen.length === 0 || !sharing?.isShared(chosen)) {
      await store([
        ...changes,
        settingsUseChange('kept', { servers: previous })
      ])
      return
    }
    await storeShared(shared, chosen)
    if (
      removed &&
      !(await finishSync(shared, removed)) &&
      !sharing.isUnreachedAccepted(removed)
    ) {
      if (isEqual(await loadShared(shared), chosen)) {
        await storeShared(shared, previous)
      }
      return
    }
    await store([...changes, ...changesAfterSharing(chosen)])
  }

  const take = async (
    offered: RelayUrl[],
    alsoLeft: RelayUrl[] = [],
    isStillWanted = async () => true
  ) => {
    const unlisted = (await hasListedServers(evolu))
      ? []
      : listServers().slice(0, 1)
    const missing = difference(offered, unlisted, await loadServers(evolu))
    const { taken } = await loadUse(evolu)
    if (!(await isStillWanted())) {
      return false
    }
    await store([
      ...unlisted.flatMap((url) => [listedServer(url), mainServer(url)]),
      ...missing.map(listedServer),
      ...missing.map(addedServerChange),
      settingsUseChange('taking', { servers: offered, leaving: alsoLeft }),
      settingsUseChange('repeated', {
        servers: isEqual(taken, offered) ? offered : []
      })
    ])
    await move()
    return true
  }

  const keep = async (offered: RelayUrl[]) => {
    const current = await loadUse(evolu)
    await store([
      ...changesForgettingAddedExcept(
        isMoving(current) ? current.added : findAddedToRemove(current)
      ),
      settingsUseChange('kept', { servers: offered }),
      settingsUseChange('taking', { servers: [] }),
      settingsUseChange('repeated', { servers: [] })
    ])
    await move()
  }

  const settleAdded = async (current: SettingsUse) => {
    const [, ...others] = await loadServers(evolu)
    await store([
      ...intersection(others, findAddedToRemove(current)).map(removedServer),
      ...current.added.map(forgottenAddedServerChange)
    ])
  }

  let consent: { taking: RelayUrl[]; unsynced: RelayUrl[] } | null = null
  const finishMove = async ({ taking }: SettingsUse) => {
    const isReplaced = async () =>
      !isEqual((await loadUse(evolu)).taking, taking)
    const syncAll = (urls: RelayUrl[]) =>
      Promise.all(urls.map((url) => finishSync(evolu, url)))

    if (!(await syncAll(taking)).every(Boolean) || (await isReplaced())) {
      return
    }
    const others = difference(await loadServers(evolu), taking)
    const results = await syncAll(others)
    const unsynced = others.filter((_, index) => !results[index])
    const accepted = isEqual(consent?.taking, taking) ? consent?.unsynced : []
    if (difference(unsynced, accepted ?? []).length > 0) {
      unsyncedBeforeMove.set(unsynced)
      return
    }

    const current = await loadUse(evolu)
    if (!isEqual(current.taking, taking)) {
      return
    }
    const { taken, added, leaving } = current
    const left = intersection(others, [...taken, ...added, ...leaving])
    leavingServers.set(left)
    try {
      await store([
        ...taking.map(listedServer),
        mainServer(taking[0]),
        ...left.map(removedServer),
        ...added.map(forgottenAddedServerChange),
        settingsUseChange('taken', { servers: taking }),
        settingsUseChange('repeated', { servers: [] })
      ])
      consent = null
      await syncAll(left)
    } finally {
      leavingServers.set([])
    }
  }

  let isRunning = false
  const move = async (): Promise<void> => {
    const current = use.get()
    if (isRunning || !relay.get() || restore.get() === 'pending') {
      return
    }
    const removedElsewhere = isMoving(current)
      ? difference(current.taking, listServers())
      : []
    if (removedElsewhere.length > 0) {
      const mayBringCancel = servers
        .get()
        .some(({ status }) => status.type === 'Syncing')
      if (mayBringCancel) {
        return
      }
      await store(removedElsewhere.map(listedServer))
      return
    }
    const hasAddedToSettle =
      !isMoving(current) && current.added.length > 0 && isMainSynced()
    const isWaitingForAnswer = unsyncedBeforeMove
      .get()
      .some((url) => !isSynced(url))
    const canFinish =
      isMoving(current) && current.taking.every(isSynced) && !isWaitingForAnswer
    if (!hasAddedToSettle && !canFinish) {
      return
    }
    isRunning = true
    try {
      await (hasAddedToSettle ? settleAdded(current) : finishMove(current))
    } finally {
      isRunning = false
    }
    if (!isEqual(use.get(), current)) {
      await move()
    }
  }
  const continueMove = async () => {
    consent = {
      taking: use.get().taking,
      unsynced: unsyncedBeforeMove.get()
    }
    unsyncedBeforeMove.set([])
    await move()
  }

  const start = () => {
    const moveOn = () => {
      move().catch(console.error)
    }
    const forgetQuestion = () => {
      unsyncedBeforeMove.set([])
      if (!isEqual(use.get().taking, consent?.taking)) {
        consent = null
      }
    }
    const stopFollowing = [
      watchSilence(servers, isMainSilent.set),
      use.subscribe(forgetQuestion),
      use.subscribe(moveOn),
      ...[
        sharedServers,
        isSharedKnown,
        use,
        isStarting,
        isMainSilent,
        unsyncedBeforeMove,
        relay,
        storedServers,
        restore
      ].map(({ subscribe }) => subscribe(refresh)),
      subscribeToUse(evolu, use.set),
      shared ? subscribeToShared(shared, sharedServers.set) : constVoid
    ]
    refresh()
    return () => {
      stopFollowing.forEach((stop) => stop())
    }
  }

  return {
    state,
    share,
    storeOwnChange,
    take,
    keep,
    move,
    continueMove,
    learnShared,
    isStarting: isStarting.get,
    finishStart: ownStart.finish,
    start
  }
}
