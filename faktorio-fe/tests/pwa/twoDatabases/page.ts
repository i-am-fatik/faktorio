import {
  AppName,
  type AppOwnerEvolu,
  createEvolu,
  createEvoluApp,
  createIdFromString,
  createOwnerWebSocketTransport,
  createQueryBuilder,
  type EvoluSchema,
  getOrThrow,
  Mnemonic,
  RelayUrl
} from '@evolu/common'
import {
  relaySyncStateToStatus,
  syncStateToRelaySyncStates
} from '@evolu/common/local-first'
import { createEvoluDeps, createRun } from '@evolu/web'
import { evoluSchema } from '../../../src/lib/local-db/evoluSchema'
import { phraseToOwnerSecret } from '../../../src/lib/local-db/recoveryPhrase'
import {
  loadShared,
  phraseToSharedOwner,
  sharedSettingsSchema,
  storeShared
} from '../../../src/lib/local-db/sharedSettings'

const contacts = createQueryBuilder(evoluSchema)((db) =>
  db.selectFrom('contact').select('name').orderBy('name')
)
const run = createRun(createEvoluDeps())

const connect = <Schema extends EvoluSchema>(
  evolu: AppOwnerEvolu<Schema>,
  relay: string
) =>
  evolu.useOwner(evolu.appOwner, {
    transports: [
      createOwnerWebSocketTransport({
        url: RelayUrl.orThrow(relay),
        ownerId: evolu.appOwner.id
      })
    ]
  })

const statusOf = <Schema extends EvoluSchema>({
  name,
  appOwner
}: AppOwnerEvolu<Schema>) =>
  syncStateToRelaySyncStates(run.deps.syncState.get(), name, appOwner.id).map(
    (state) => relaySyncStateToStatus(state).type
  )

const openInvoices = async (phrase: Mnemonic, password: string) => {
  if ((await run.deps.getDevicePersistence()) === 'NotPersisted') {
    throw new Error('The browser does not keep the data.')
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
  const secret = await phraseToOwnerSecret(phrase, password)
  const ownerId = getOrThrow(await app.add(secret))
  app.open(ownerId)
  return app.current.get()!.evolu
}

const openShared = (phrase: Mnemonic) =>
  run.ok(
    createEvolu(sharedSettingsSchema, {
      appName: AppName.orThrow('FaktorioShared'),
      appOwner: phraseToSharedOwner(phrase),
      transports: []
    })
  )

const open = async (words: string, password: string, relay: string) => {
  const phrase = Mnemonic.orThrow(words)
  const [invoices, shared] = await Promise.all([
    openInvoices(phrase, password),
    openShared(phrase)
  ])
  connect(invoices, relay)
  connect(shared, relay)

  return {
    addContact: (name: string) =>
      new Promise<void>((onSuccess, onError) => {
        invoices.upsert(
          'contact',
          { id: evoluSchema.contact.id.orThrow(createIdFromString(name)), name },
          { onSuccess, onError }
        )
      }),
    addServer: (address: string) =>
      storeShared(shared, [RelayUrl.orThrow(address)]),
    listContacts: async () =>
      (await invoices.loadQuery(contacts, { cache: false })).map(
        ({ name }) => name
      ),
    listServers: () => loadShared(shared),
    readStatuses: () => [...statusOf(invoices), ...statusOf(shared)]
  }
}

const forge = async (
  words: string,
  name: string,
  relay: string
) => {
  const forged = await run.ok(
    createEvolu(evoluSchema, {
      appName: AppName.orThrow('Changed'),
      appOwner: phraseToSharedOwner(Mnemonic.orThrow(words)),
      transports: []
    })
  )
  connect(forged, relay)
  await new Promise<void>((onSuccess, onError) => {
    forged.upsert(
      'contact',
      { id: evoluSchema.contact.id.orThrow(createIdFromString(name)), name },
      { onSuccess, onError }
    )
  })
  Object.assign(window, { readForgedStatus: () => statusOf(forged) })
}

export type TwoDatabases = Awaited<ReturnType<typeof open>>

Object.assign(window, { open, forge })
