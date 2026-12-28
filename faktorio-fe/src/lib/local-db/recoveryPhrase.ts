import {
  createQueryBuilder,
  createStore,
  Mnemonic,
  mnemonicToOwnerSecret,
  type OwnerId,
  OwnerSecret,
  ownerSecretToOwnerId
} from '@evolu/common'
import { argon2idAsync } from '@noble/hashes/argon2.js'
import { evoluSchema, type LocalEvolu } from './evoluSchema'
import { storeTogether } from './storedChanges'

const passwordSalt = new TextEncoder().encode('faktorio-phrase-password')

export const phraseToOwnerSecret = async (
  phrase: Mnemonic,
  password: string
) => {
  const phraseSecret = mnemonicToOwnerSecret(phrase)
  if (password === '') {
    return phraseSecret
  }
  const salt = new Uint8Array([...passwordSalt, ...phraseSecret])
  return OwnerSecret.orThrow(
    await argon2idAsync(password.normalize('NFC'), salt, {
      t: 2,
      m: 19 * 1024,
      p: 1,
      dkLen: 32
    })
  )
}

const savedKey = (ownerId: OwnerId) => `faktorio_saved_phrase_${ownerId}`

export const rememberPhraseSaved = (ownerId: OwnerId) =>
  localStorage.setItem(savedKey(ownerId), 'true')

export const forgetPhraseSaved = (ownerId: OwnerId) =>
  localStorage.removeItem(savedKey(ownerId))

export const keepPhrase = (evolu: LocalEvolu, phrase: Mnemonic) =>
  storeTogether(evolu, [
    { table: '_recovery_phrase', key: 'words', values: { words: phrase } }
  ])

const keptPhrase = createQueryBuilder(evoluSchema)((db) =>
  db.selectFrom('_recovery_phrase').select('words')
)

export const openRecoveryPhrase = async (evolu: LocalEvolu) => {
  const { id, mnemonic } = evolu.appOwner
  const [kept] = await evolu.loadQuery(keptPhrase, { cache: false })
  const isSaved = createStore(localStorage.getItem(savedKey(id)) !== null)
  const confirmSaved = () => {
    rememberPhraseSaved(id)
    isSaved.set(true)
  }
  const words = Mnemonic.orThrow(kept?.words ?? mnemonic)
  const hasSamePassword = async (password: string) =>
    ownerSecretToOwnerId(await phraseToOwnerSecret(words, password)) === id
  return {
    words,
    hasPassword: kept !== undefined,
    hasSamePassword,
    isSaved,
    confirmSaved
  }
}
