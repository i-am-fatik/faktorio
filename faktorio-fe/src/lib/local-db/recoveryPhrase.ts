import { type AppOwner, createStore, type OwnerId } from '@evolu/common'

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
