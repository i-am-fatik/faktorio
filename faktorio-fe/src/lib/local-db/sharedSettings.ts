import {
  type AppOwnerEvolu,
  createAppOwner,
  createIdFromString,
  createQueryBuilder,
  id,
  type Mnemonic,
  mnemonicToOwnerSecret,
  nullOr,
  OwnerSecret,
  RelayUrl,
  String as EvoluString
} from '@evolu/common'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { compact, difference, isEqual, isString, uniq } from 'lodash-es'
import { evoluSchema, type LocalEvolu } from './evoluSchema'
import type { Change } from './storedChanges'

export const sharedSettingsSchema = {
  shared_settings: { id: id('SharedSettings'), servers: nullOr(EvoluString) }
}
export type SharedEvolu = AppOwnerEvolu<typeof sharedSettingsSchema>

const ownerLabel = new TextEncoder().encode('faktorio-shared-servers-1')

export const phraseToSharedOwner = (phrase: Mnemonic) =>
  createAppOwner(
    OwnerSecret.orThrow(
      hkdf(sha256, mnemonicToOwnerSecret(phrase), undefined, ownerLabel, 32)
    )
  )

const parseServers = (stored: string | null | undefined): RelayUrl[] => {
  try {
    const addresses: unknown = JSON.parse(stored ?? '[]')
    return Array.isArray(addresses)
      ? uniq(
          compact(
            addresses
              .filter(isString)
              .map((address) => RelayUrl.orNull(address))
          )
        )
      : []
  } catch {
    return []
  }
}

const sharedSettings = createQueryBuilder(sharedSettingsSchema)((db) =>
  db.selectFrom('shared_settings').select('servers')
)

const sharedIn = ([row]: readonly { servers: string | null }[]) =>
  parseServers(row?.servers)

export const loadShared = async (evolu: SharedEvolu) =>
  sharedIn(await evolu.loadQuery(sharedSettings, { cache: false }))

export const subscribeToShared = (
  evolu: SharedEvolu,
  onChanged: (servers: RelayUrl[]) => void
) => {
  const unsubscribe = evolu.subscribeQuery(sharedSettings)(() =>
    onChanged(sharedIn(evolu.getQueryRows(sharedSettings)))
  )
  void evolu.loadQuery(sharedSettings)
  return unsubscribe
}

export const storeShared = (evolu: SharedEvolu, servers: RelayUrl[]) =>
  new Promise<void>((onSuccess, onError) => {
    evolu.upsert(
      'shared_settings',
      {
        id: sharedSettingsSchema.shared_settings.id.orThrow(
          createIdFromString('shared_settings')
        ),
        servers: JSON.stringify(servers)
      },
      { onSuccess, onError }
    )
  })

const settingsUse = createQueryBuilder(evoluSchema)((db) =>
  db.selectFrom('shared_settings_use').select(['state', 'servers', 'leaving'])
)

type UseRow = Record<'state' | 'servers' | 'leaving', string | null>

const readUse = (rows: readonly UseRow[]) => {
  const find = (state: UseState) => rows.find((row) => row.state === state)
  const taking = find('taking')
  return {
    taken: parseServers(find('taken')?.servers),
    kept: parseServers(find('kept')?.servers),
    taking: parseServers(taking?.servers),
    repeated: parseServers(find('repeated')?.servers),
    added: rows
      .filter((row) => row.state === 'added')
      .flatMap((row) => parseServers(row.servers)),
    leaving: parseServers(taking?.leaving)
  }
}
export type SettingsUse = ReturnType<typeof readUse>

export const loadUse = async (evolu: LocalEvolu) =>
  readUse(await evolu.loadQuery(settingsUse, { cache: false }))

export const subscribeToUse = (
  evolu: LocalEvolu,
  onChanged: (use: SettingsUse) => void
) => {
  const unsubscribe = evolu.subscribeQuery(settingsUse)(() =>
    onChanged(readUse(evolu.getQueryRows(settingsUse)))
  )
  void evolu.loadQuery(settingsUse)
  return unsubscribe
}

type UseState = 'taken' | 'kept' | 'taking' | 'repeated'

export const settingsUseChange = (
  state: UseState,
  columns: Partial<Record<'servers' | 'leaving', RelayUrl[]>>
): Change => ({
  table: 'shared_settings_use',
  key: state,
  values: {
    state,
    ...Object.fromEntries(
      Object.entries(columns).map(([name, servers]) => [
        name,
        JSON.stringify(servers)
      ])
    )
  }
})

const addedRowChange = (url: RelayUrl, servers: RelayUrl[]): Change => ({
  table: 'shared_settings_use',
  key: `added ${url}`,
  values: { state: 'added', servers: JSON.stringify(servers) }
})

export const addedServerChange = (url: RelayUrl) => addedRowChange(url, [url])

export const forgottenAddedServerChange = (url: RelayUrl) =>
  addedRowChange(url, [])

export const isMoving = ({ taking, taken, repeated }: SettingsUse) =>
  taking.length > 0 && (!isEqual(taking, taken) || isEqual(taking, repeated))

export const findOffer = (
  shared: RelayUrl[],
  own: RelayUrl[],
  use: SettingsUse
) => {
  const added = difference(shared, own)
  const others = difference(own, shared)
  const isFromEarlierSettings = (url: RelayUrl) =>
    use.taken.includes(url) || (isMoving(use) && use.added.includes(url))
  const removed = others.filter(isFromEarlierSettings)
  const changesMain = shared[0] !== own[0]
  const isDifferent = added.length > 0 || removed.length > 0 || changesMain
  const isBeingTaken = isMoving(use) && isEqual(use.taking, shared)
  if (shared.length === 0 || !isDifferent || isBeingTaken) {
    return null
  }
  return {
    servers: shared,
    added,
    removed,
    staying: difference(others, removed),
    changesMain,
    isKept: isEqual(use.kept, shared)
  }
}
export type Offer = NonNullable<ReturnType<typeof findOffer>>
