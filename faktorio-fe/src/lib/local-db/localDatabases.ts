import {
  AppName,
  createEvoluApp,
  createOwnerSecret,
  createQueryBuilder,
  type Evolu,
  getOrThrow,
  NonEmptyTrimmedString100,
  type OwnerId,
  type OwnerSecret
} from '@evolu/common'
import { appOwnerTable, deviceEvoluSchema } from '@evolu/common/local-first'
import { createEvoluDeps, createRun } from '@evolu/web'
import { drizzle } from 'drizzle-orm/sql-js'
import * as schema from 'faktorio-db/schema'
import { compact, uniq } from 'lodash-es'
import { carryOver } from './carryOver'
import { evoluSchema } from './evoluSchema'
import {
  deleteDatabaseFile,
  getTrackedDbFiles,
  openMigratedDatabase,
  readDatabaseFile
} from './initSql'
import { openProjection } from './projection'

const ownersQuery = createQueryBuilder(deviceEvoluSchema)((db) =>
  db
    .selectFrom(appOwnerTable)
    .select(['id', 'name'])
    .where('secret', 'is not', null)
)

const startEvolu = async () => {
  const run = createRun(createEvoluDeps())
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
  const isListed = (ownerId: OwnerId) =>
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
  }
  const openOwner = async (id: OwnerId) => {
    while (!isListed(id)) {
      await loadOwners()
    }
    app.open(id)
    return app.current.get()!.evolu
  }
  return {
    app,
    loadOwners,
    findOwner,
    isListed,
    createSecret,
    storeOwner,
    nameOwner,
    removeOwner,
    openOwner
  }
}

let started: ReturnType<typeof startEvolu> | undefined
const getEvolu = () => (started ??= startEvolu())

const inOneTabAtATime = <Answer>(operation: () => Promise<Answer>) =>
  navigator.locks.request('faktorio-local-databases', operation)

const removeUnfinishedOwners = async () => {
  const { loadOwners, removeOwner } = await getEvolu()
  for (const { id, name } of await loadOwners()) {
    if (name === null) {
      await removeOwner(id).catch(console.error)
    }
  }
}

const carryOverFile = async (
  fileName: string,
  content: Uint8Array,
  oldUserId: string
) => {
  const name = NonEmptyTrimmedString100.orThrow(fileName)
  const { createSecret, storeOwner, nameOwner, openOwner } = await getEvolu()
  const oldDatabase = await openMigratedDatabase(content)
  const secret = createSecret()
  const evolu = await openOwner(await storeOwner(secret))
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
    throw new Error(`Databáze '${name}' v tomto zařízení není.`)
  }
  return carryOverFile(name, oldFile, oldUserId)
}

export const openLocalDatabase = (
  name: string,
  localUser: schema.UserSelectType
) =>
  inOneTabAtATime(async () => {
    await removeUnfinishedOwners()
    const evolu = await openOrCarryOver(name, localUser.id)
    const user = { ...localUser, id: evolu.appOwner.id }
    const database = await openMigratedDatabase()
    const projection = await openProjection(database, evolu, user)
    const { app, isListed } = await getEvolu()
    const subscribeToDeletion = (onDeleted: (name: string) => void) => {
      const tellIfDeleted = () => {
        if (!isListed(user.id)) {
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
      subscribeToDeletion
    }
  })

export type LocalDatabase = Awaited<ReturnType<typeof openLocalDatabase>>

export const listDatabases = async () => {
  const { loadOwners } = await getEvolu()
  const names = compact((await loadOwners()).map(({ name }) => name))
  return uniq([...getTrackedDbFiles(), ...names])
}

const refuseUsedName = async (name: string) => {
  if ((await listDatabases()).includes(name)) {
    throw new Error(`Databáze '${name}' již existuje.`)
  }
}

export const createDatabase = (name: string) =>
  inOneTabAtATime(async () => {
    await refuseUsedName(name)
    const { createSecret, storeOwner } = await getEvolu()
    await storeOwner(createSecret(), NonEmptyTrimmedString100.orThrow(name))
  })

export const importDatabase = (file: File, oldUserId: string) =>
  inOneTabAtATime(async () => {
    await removeUnfinishedOwners()
    await refuseUsedName(file.name)
    const content = new Uint8Array(await file.arrayBuffer())
    await carryOverFile(file.name, content, oldUserId)
  })

export const exportDatabase = async (
  name: string,
  localUser: schema.UserSelectType
) => {
  const { exportAndClose } = await openLocalDatabase(name, localUser)
  const url = URL.createObjectURL(new Blob([exportAndClose() as BlobPart]))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 100)
}

export const deleteDatabase = (name: string) =>
  inOneTabAtATime(async () => {
    await removeUnfinishedOwners()
    await deleteDatabaseFile(name)
    const { findOwner, removeOwner } = await getEvolu()
    const owner = await findOwner(name)
    if (owner) {
      await removeOwner(owner.id)
    }
  })
