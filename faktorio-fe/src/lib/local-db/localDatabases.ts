import {
  AppName,
  createEvolu,
  createEvoluApp,
  createOwnerSecret,
  createQueryBuilder,
  type Evolu,
  getOrThrow,
  Mnemonic,
  MnemonicFromString,
  NonEmptyTrimmedString100,
  type OwnerId,
  type OwnerSecret,
  ownerSecretToMnemonic,
  ownerSecretToOwnerId
} from '@evolu/common'
import { appOwnerTable, deviceEvoluSchema } from '@evolu/common/local-first'
import { createEvoluDeps, createRun } from '@evolu/web'
import { drizzle } from 'drizzle-orm/sql-js'
import * as schema from 'faktorio-db/schema'
import { compact, uniq } from 'lodash-es'
import type { Database } from 'sql.js'
import { downloadBlob } from '../downloadBlob'
import { readLocalLogo, toStoredLogo } from '../invoiceLogoStorage'
import { carryOver } from './carryOver'
import { EvoluFailure, runUntilEvoluFails, waitForAnswer } from './evoluFailure'
import { evoluSchema, type LocalEvolu } from './evoluSchema'
import {
  deleteDatabaseFile,
  getTrackedDbFiles,
  openMigratedDatabase,
  readDatabaseFile
} from './initSql'
import { databaseTitle, isPasswordShort } from './localUser'
import { openProjection } from './projection'
import {
  forgetPhraseSaved,
  keepPhrase,
  openRecoveryPhrase,
  phraseToOwnerSecret,
  rememberPhraseSaved
} from './recoveryPhrase'
import {
  loadShared,
  phraseToSharedOwner,
  type SharedEvolu,
  sharedSettingsSchema
} from './sharedSettings'
import { holdsNothing } from './storedChanges'
import {
  forgetSync,
  openSync,
  rememberRelay,
  rememberRestored,
  rememberSharing,
  rememberStarted
} from './sync'

const ownersQuery = createQueryBuilder(deviceEvoluSchema)((db) =>
  db
    .selectFrom(appOwnerTable)
    .select(['id', 'name'])
    .where('secret', 'is not', null)
)

const startRun = () => {
  if (!('withResolvers' in Promise)) {
    throw new Error(
      'Tento prohlížeč je na lokální databáze příliš starý. Aktualizujte ho a otevřete Faktorio znovu, data v něm zůstanou.'
    )
  }
  let refuseTab: (failure: EvoluFailure) => void
  const tabRefused = new Promise<never>((_, reject) => {
    refuseTab = reject
  })
  const run = createRun(
    createEvoluDeps({
      onSharedWorkerUnsupported: () =>
        refuseTab(new EvoluFailure('OneTabOnlyError'))
    })
  )
  return { run, tabRefused }
}
let startedRun: ReturnType<typeof startRun> | undefined
const getRun = () => (startedRun ??= startRun())

const startEvolu = async () => {
  const { run } = getRun()
  if ((await run.deps.getDevicePersistence()) === 'NotPersisted') {
    throw new Error(
      'Prohlížeč v tomto okně data neuchová, například protože je soukromé. Otevřete Faktorio v běžném okně.'
    )
  }
  const app = await run.orThrow(
    createEvoluApp(evoluSchema, {
      appName: AppName.orThrow('Faktorio'),
      auth: { type: 'InstantStart' },
      createFirstAppOwner: false,
      startAppOwnerId: null,
      transports: []
    })
  )
  const device = app.device as unknown as Pick<
    Evolu<typeof deviceEvoluSchema>,
    'loadQuery'
  >
  const loadOwners = () => device.loadQuery(ownersQuery, { cache: false })
  const findOwner = async (name: string) =>
    (await loadOwners()).find((owner) => owner.name === name)
  const isListedInThisTab = (ownerId: OwnerId) =>
    app.appOwners.get().some(({ id }) => id === ownerId)
  const createSecret = () => createOwnerSecret(run.deps)
  const storeOwner = async (
    secret: OwnerSecret,
    name?: NonEmptyTrimmedString100
  ) => getOrThrow(await app.add(secret, name))
  const nameOwner = (secret: OwnerSecret, name: NonEmptyTrimmedString100) =>
    storeOwner(secret, name)
  const removeOwner = async (id: OwnerId) => {
    app.rename(id, null)
    getOrThrow(await app.remove(id))
    forgetSync(id)
    forgetPhraseSaved(id)
  }
  const openOwner = async (id: OwnerId) => {
    while (!isListedInThisTab(id)) {
      await loadOwners()
    }
    app.open(id)
    return app.current.get()!.evolu
  }
  return {
    app,
    deps: run.deps,
    loadOwners,
    findOwner,
    isListedInThisTab,
    createSecret,
    storeOwner,
    nameOwner,
    removeOwner,
    openOwner
  }
}

let started: ReturnType<typeof startEvolu> | undefined
const getEvolu = () => (started ??= startEvolu())

const openedShared = new Map<OwnerId, Promise<SharedEvolu>>()
const openShared = (phrase: Mnemonic) => {
  const appOwner = phraseToSharedOwner(phrase)
  const opened =
    openedShared.get(appOwner.id) ??
    getRun().run.ok(
      createEvolu(sharedSettingsSchema, {
        appName: AppName.orThrow('FaktorioShared'),
        appOwner,
        transports: [],
        onDatabaseDeleted: () => openedShared.delete(appOwner.id)
      })
    )
  openedShared.set(appOwner.id, opened)
  return opened
}

const sharedKeyPrefix = 'faktorio_shared_settings_'
const openSharedOf = async (evolu: LocalEvolu) => {
  const { words, hasPassword } = await openRecoveryPhrase(evolu)
  if (!hasPassword) {
    return null
  }
  const shared = await openShared(Mnemonic.orThrow(words))
  await loadShared(shared)
  localStorage.setItem(sharedKeyPrefix + evolu.appOwner.id, shared.appOwner.id)
  return shared
}
const sharedAnswerTimeout = 5_000
const openSharedIfItWorks = (evolu: LocalEvolu) =>
  Promise.race([
    openSharedOf(evolu),
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error('Společné nastavení se neotevřelo.')),
        sharedAnswerTimeout
      )
    )
  ]).catch((error) => {
    console.error(error)
    openedShared.clear()
    return null
  })
const openSharedUsedOnlyBy = async (ownerId: OwnerId) => {
  const sharedId = localStorage.getItem(sharedKeyPrefix + ownerId)
  const users = Object.entries(localStorage).filter(
    ([key, value]) => key.startsWith(sharedKeyPrefix) && value === sharedId
  )
  const { openOwner } = await getEvolu()
  return users.length === 1
    ? openSharedIfItWorks(await openOwner(ownerId))
    : null
}
const removeWithShared = async (
  ownerId: OwnerId,
  shared: SharedEvolu | null
) => {
  const { removeOwner } = await getEvolu()
  const deleted = await shared?.deleteDatabase()
  if (deleted?.ok === false) {
    console.error(deleted.error)
  }
  localStorage.removeItem(sharedKeyPrefix + ownerId)
  await removeOwner(ownerId)
}

let hasOpenedDatabase = false
let isRefused = false
let runningOperations = 0

const releaseRefused = () => {
  if (isRefused && !hasOpenedDatabase && runningOperations === 0) {
    startedRun?.run.deps[Symbol.dispose]()
    startedRun = undefined
    openedShared.clear()
    started = undefined
    isRefused = false
  }
}

const onceEvoluAnswers = async <Answer>(operation: () => Promise<Answer>) => {
  const { run, tabRefused } = getRun()
  const { evoluError } = run.deps
  runningOperations++
  try {
    await Promise.race([
      tabRefused,
      waitForAnswer(evoluError, async () => (await getEvolu()).loadOwners())
    ])
    return await runUntilEvoluFails(evoluError, operation)
  } catch (error) {
    isRefused ||=
      error instanceof EvoluFailure && error.type !== 'OtherBuildRunningError'
    throw error
  } finally {
    runningOperations--
    releaseRefused()
  }
}

const inOneTabAtATime = <Answer>(operation: () => Promise<Answer>) =>
  navigator.locks.request('faktorio-local-databases', () =>
    onceEvoluAnswers(operation)
  )

const removeUnfinishedOwners = async () => {
  const { loadOwners, removeOwner } = await getEvolu()
  for (const { id, name } of await loadOwners()) {
    if (name === null) {
      await removeOwner(id).catch(console.error)
    }
  }
}

const storeLogos = async (oldDatabase: Database) => {
  const [found] = oldDatabase.exec(
    `SELECT user_id, logo_url FROM user_invoicing_detail
     WHERE logo_url LIKE 'opfs-logo://%'`
  )
  for (const [userId, logoUrl] of found?.values ?? []) {
    const file = await readLocalLogo(String(logoUrl))
    oldDatabase.run(
      'UPDATE user_invoicing_detail SET logo_url = ? WHERE user_id = ?',
      [file && (await toStoredLogo(file)), userId]
    )
  }
}

const carryOverFile = async (
  fileName: string,
  content: Uint8Array,
  oldUserId: string,
  password = ''
) => {
  const name = NonEmptyTrimmedString100.orThrow(fileName)
  const { createSecret, storeOwner, nameOwner, openOwner } = await getEvolu()
  const oldDatabase = await openMigratedDatabase(content)
  await storeLogos(oldDatabase).catch(console.error)
  const phrase = ownerSecretToMnemonic(createSecret())
  const secret = await phraseToOwnerSecret(phrase, password)
  const evolu = await openOwner(await storeOwner(secret))
  if (password) {
    await keepPhrase(evolu, phrase)
  }
  await carryOver(oldDatabase, evolu, oldUserId)
  oldDatabase.close()
  await nameOwner(secret, name)
  return evolu
}

const openOrCarryOver = async (name: string, oldUserId: string) => {
  const { findOwner, openOwner } = await getEvolu()
  const owner = await findOwner(name)
  if (owner) {
    return openOwner(owner.id)
  }
  const oldFile = await readDatabaseFile(name)
  if (!oldFile) {
    throw new Error(`Databáze '${databaseTitle(name)}' v tomto zařízení není.`)
  }
  return carryOverFile(name, oldFile, oldUserId)
}

const open = async (name: string, localUser: schema.UserSelectType) => {
  await removeUnfinishedOwners()
  const evolu = await openOrCarryOver(name, localUser.id)
  const user = { ...localUser, id: evolu.appOwner.id }
  const database = await openMigratedDatabase()
  const projection = await openProjection(database, evolu, user)
  const { app, deps, isListedInThisTab } = await getEvolu()
  const subscribeToDeletion = (onDeleted: (name: string) => void) => {
    const tellIfDeleted = () => {
      if (!isListedInThisTab(user.id)) {
        onDeleted(name)
      }
    }
    tellIfDeleted()
    return app.appOwners.subscribe(tellIfDeleted)
  }
  return {
    ...projection,
    database,
    db: drizzle(database, { schema }),
    user,
    openSync: async () =>
      openSync(evolu, deps, localStorage, await openSharedIfItWorks(evolu)),
    recoveryPhrase: await openRecoveryPhrase(evolu),
    subscribeToDeletion
  }
}

const pausesUntilEvoluForgetsRefusal = [4_000, 7_000]

const retryRefused = async <Answer>(operation: () => Promise<Answer>) => {
  for (const pause of pausesUntilEvoluForgetsRefusal) {
    try {
      return await operation()
    } catch (error) {
      const isStorageFailure =
        error instanceof EvoluFailure && error.type === 'UnknownError'
      if (!isStorageFailure || hasOpenedDatabase) {
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, pause))
    }
  }
  return operation()
}

export const openLocalDatabase = async (
  name: string,
  localUser: schema.UserSelectType
) => {
  const { openSync, ...database } = await retryRefused(() =>
    inOneTabAtATime(async () => {
      const opened = await open(name, localUser)
      hasOpenedDatabase = true
      return opened
    })
  )
  return { ...database, sync: await openSync() }
}

export type LocalDatabase = Awaited<ReturnType<typeof openLocalDatabase>>

const readNames = async () => {
  const { loadOwners } = await getEvolu()
  const names = compact((await loadOwners()).map(({ name }) => name))
  return uniq([...getTrackedDbFiles(), ...names])
}

export const listDatabases = () => onceEvoluAnswers(readNames)

const refuseUsedName = async (name: string) => {
  if ((await readNames()).includes(name)) {
    throw new Error(`Databáze '${databaseTitle(name)}' již existuje.`)
  }
}

const storeNamedOwner = async (
  secret: OwnerSecret,
  name: string,
  keptPhrase?: Mnemonic
) => {
  const { storeOwner, nameOwner, openOwner } = await getEvolu()
  const ownerName = NonEmptyTrimmedString100.orThrow(name)
  if (!keptPhrase) {
    return storeOwner(secret, ownerName)
  }
  const evolu = await openOwner(await storeOwner(secret))
  await keepPhrase(evolu, keptPhrase)
  return nameOwner(secret, ownerName)
}

export const createDatabase = (name: string, password: string, relay: string) =>
  inOneTabAtATime(async () => {
    await refuseUsedName(name)
    const { createSecret } = await getEvolu()
    const phrase = ownerSecretToMnemonic(createSecret())
    const secret = await phraseToOwnerSecret(phrase, password)
    rememberRelay(ownerSecretToOwnerId(secret), relay)
    await storeNamedOwner(secret, name, password ? phrase : undefined)
  })

export const addDatabaseUnderPhrase = (
  name: string,
  {
    phrase,
    password,
    relay,
    isNew
  }: Record<'phrase' | 'password' | 'relay', string> & { isNew: boolean }
) =>
  inOneTabAtATime(async () => {
    await removeUnfinishedOwners()
    await refuseUsedName(name)
    const mnemonic = MnemonicFromString.fromUnknown(phrase)
    if (!mnemonic.ok) {
      throw new Error('Obnovovací fráze není platná.')
    }
    const secret = await phraseToOwnerSecret(mnemonic.value, password)
    const ownerId = ownerSecretToOwnerId(secret)
    const { loadOwners } = await getEvolu()
    const known = (await loadOwners()).find(({ id }) => id === ownerId)
    if (known) {
      throw new Error(
        `Tuto databázi už zde máte pod názvem '${databaseTitle(known.name!)}'.`
      )
    }
    rememberRelay(ownerId, relay)
    rememberSharing(ownerId)
    if (isNew) {
      rememberStarted(ownerId)
    } else {
      rememberRestored(ownerId, isPasswordShort(password))
    }
    rememberPhraseSaved(ownerId)
    await storeNamedOwner(secret, name, password ? mnemonic.value : undefined)
  })

export const importDatabase = (
  file: File,
  oldUserId: string,
  password: string
) =>
  inOneTabAtATime(async () => {
    await removeUnfinishedOwners()
    await refuseUsedName(file.name)
    const content = new Uint8Array(await file.arrayBuffer())
    if (content.length === 0) {
      throw new Error('Soubor je prázdný.')
    }
    await carryOverFile(file.name, content, oldUserId, password)
  })

export const exportDatabase = async (
  name: string,
  localUser: schema.UserSelectType
) => {
  const { exportAndClose } = await retryRefused(() =>
    inOneTabAtATime(() => open(name, localUser))
  )
  downloadBlob(new Blob([exportAndClose() as BlobPart]), name)
}

const findOwnerId = async (name: string) =>
  (await (await getEvolu()).findOwner(name))?.id

const openSharedToDelete = (name: string) =>
  inOneTabAtATime(async () => {
    const ownerId = await findOwnerId(name)
    return ownerId ? openSharedUsedOnlyBy(ownerId) : null
  }).catch((error) => {
    console.error(error)
    return null
  })

export const deleteDatabase = async (name: string) => {
  const shared = await openSharedToDelete(name)
  await inOneTabAtATime(async () => {
    await removeUnfinishedOwners()
    await deleteDatabaseFile(name)
    const ownerId = await findOwnerId(name)
    if (ownerId) {
      await removeWithShared(ownerId, shared)
    }
  })
}

export const deleteIfEmpty = async (name: string) => {
  const shared = await openSharedToDelete(name)
  return inOneTabAtATime(async () => {
    const { findOwner, openOwner } = await getEvolu()
    const owner = await findOwner(name)
    if (!owner || !(await holdsNothing(await openOwner(owner.id)))) {
      return false
    }
    await removeWithShared(owner.id, shared)
    return true
  })
}
