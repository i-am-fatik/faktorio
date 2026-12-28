import {
  bytesToHex,
  createIdFromString,
  OwnerSecret,
  ownerSecretToMnemonic,
  ownerSecretToOwnerId,
  RelayUrl
} from '@evolu/common'
import { describe, expect, it, test } from 'vitest'
import { openTestDevice } from './openTestEvolu'
import { phraseToOwnerSecret } from './recoveryPhrase'
import {
  findOffer,
  loadShared,
  phraseToSharedOwner,
  type SettingsUse,
  sharedSettingsSchema,
  storeShared
} from './sharedSettings'

const phraseOf = (byte: number) =>
  ownerSecretToMnemonic(OwnerSecret.orThrow(new Uint8Array(32).fill(byte)))
const phrase = phraseOf(0)
const [a, b, c] = ['a', 'b', 'c'].map((name) =>
  RelayUrl.orThrow(`wss://${name}.example/`)
)

test('makes one owner of the shared settings for one phrase', async () => {
  const shared = phraseToSharedOwner(phrase)
  expect(phraseToSharedOwner(phrase).id).toBe(shared.id)
  expect(phraseToSharedOwner(phraseOf(1)).id).not.toBe(shared.id)
  for (const password of ['', 'dvanact znaku']) {
    const secret = await phraseToOwnerSecret(phrase, password)
    expect(shared.id).not.toBe(ownerSecretToOwnerId(secret))
  }
})

test('keeps the key of the shared settings', () => {
  const { id, encryptionKey } = phraseToSharedOwner(phrase)
  expect([id, bytesToHex(encryptionKey)]).toMatchInlineSnapshot(`
    [
      "8lfp4a5GVPL8RFaeNDS-wA",
      "405fff507cf2730f97bc00ca7372068ed8105b4de0528b31f2ad3d0e47e4e200",
    ]
  `)
})

describe('stored settings', () => {
  const openStored = async () =>
    (await openTestDevice()).openShared(phraseToSharedOwner(phrase))

  it('keeps the servers in their order', async () => {
    const evolu = await openStored()
    expect(await loadShared(evolu)).toEqual([])
    await storeShared(evolu, [b, a])
    await storeShared(evolu, [c, b])
    expect(await loadShared(evolu)).toEqual([c, b])
  })

  it.each([
    ['["https://a.example/","wss://b.example/",7]', [b]],
    ['["wss://b.example/","wss://b.example/"]', [b]],
    ['{"servers":1}', []],
    ['not json', []]
  ])('reads %s as valid addresses only', async (servers, expected) => {
    const evolu = await openStored()
    const id = sharedSettingsSchema.shared_settings.id.orThrow(
      createIdFromString('shared_settings')
    )
    await new Promise<void>((onSuccess, onError) => {
      evolu.upsert('shared_settings', { id, servers }, { onSuccess, onError })
    })
    expect(await loadShared(evolu)).toEqual(expected)
  })
})

describe('offer', () => {
  const unused: SettingsUse = {
    taken: [],
    kept: [],
    taking: [],
    repeated: [],
    added: [],
    leaving: []
  }
  const offer = (
    shared: RelayUrl[],
    own: RelayUrl[],
    use: Partial<SettingsUse> = {}
  ) => findOffer(shared, own, { ...unused, ...use })

  it('is missing without a difference or without shared settings', () => {
    expect(offer([a, b], [a, b])).toBeNull()
    expect(offer([a, b], [a, c, b])).toBeNull()
    expect(offer([], [a])).toBeNull()
  })

  it('adds a missing server', () => {
    expect(offer([a, b], [a])).toMatchObject({
      added: [b],
      removed: [],
      changesMain: false,
      isKept: false
    })
  })

  it('changes the main server', () => {
    expect(offer([b, a], [a, b])).toMatchObject({
      added: [],
      changesMain: true
    })
  })

  it('removes a server that is no longer shared', () => {
    expect(offer([b], [b, a], { taken: [a, b] })).toMatchObject({
      removed: [a],
      staying: []
    })
  })

  it('keeps a server of its own', () => {
    expect(offer([b], [a, c], { taken: [a] })).toMatchObject({
      added: [b],
      removed: [a],
      staying: [c]
    })
  })

  it('is kept away until the settings really change', () => {
    expect(offer([b], [a], { kept: [b] })?.isKept).toBe(true)
    expect(offer([b, c], [a], { kept: [b] })?.isKept).toBe(false)
  })

  it('waits while the same settings are being taken', () => {
    const use = { taken: [a], taking: [b], added: [b] }
    expect(offer([b], [a, b], use)).toBeNull()
    expect(offer([c], [a, b], use)).toMatchObject({
      added: [c],
      removed: [a, b]
    })
  })
})
