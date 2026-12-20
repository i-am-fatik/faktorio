import {
  type AppOwner,
  createStore,
  type Mnemonic,
  mnemonicToOwnerSecret,
  type OwnerId,
  OwnerSecret
} from '@evolu/common'
import { argon2idAsync } from '@noble/hashes/argon2.js'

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

export const openRecoveryPhrase = ({ id, mnemonic }: AppOwner) => {
  const isSaved = createStore(localStorage.getItem(savedKey(id)) !== null)
  const confirmSaved = () => {
    rememberPhraseSaved(id)
    isSaved.set(true)
  }
  return { words: mnemonic, isSaved, confirmSaved }
}
