import { createId } from '@paralleldrive/cuid2'
import type { UserSelectType } from 'faktorio-db/schema'

export const defaultUser: UserSelectType = {
  id: createId(),
  name: 'uzivatel',
  email: '',
  passwordHash: null,
  pictureUrl: null,
  googleId: null,
  createdAt: new Date(),
  updatedAt: new Date()
}

export const userNotLoaded =
  'Uložené uživatelské údaje se nenačetly. Obnovte stránku a zkuste to znovu.'

// Helper function to store authentication token for local mode
export const storeLocalAuthToken = (user: UserSelectType) => {
  // Store auth info in localStorage, similar to how regular login works
  localStorage.setItem('auth_token', `local_${user.id}`)
  localStorage.setItem(
    'auth_user',
    JSON.stringify({
      id: user.id,
      email: user.email,
      fullName: user.name,
      isLocalUser: true // Add a flag to indicate this is a local user
    })
  )
}

export const shortestPassword = 12

export const isPasswordShort = (password: string) => {
  const { length } = [...password.normalize('NFC')]
  return length > 0 && length < shortestPassword
}

export const findPasswordLengthProblem = (password: string) =>
  isPasswordShort(password)
    ? `Heslo musí mít alespoň ${shortestPassword} znaků.`
    : undefined

export const findPasswordProblem = (password: string, repeated: string) => {
  if (password !== repeated) {
    return 'Hesla se liší.'
  }
  return findPasswordLengthProblem(password)
}

const passwordAlphabet = 'abcdefghijkmnpqrstuvwxyz23456789'

export const generatePassword = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(20)), (byte) =>
    passwordAlphabet.charAt(byte % passwordAlphabet.length)
  )
    .join('')
    .replace(/.{5}(?=.)/g, '$&-')

export const findNameProblem = (name: string) => {
  if (!name) {
    return 'Název databáze nemůže být prázdný.'
  }
  // Basic validation for filename characters (optional but good practice)
  return /^[a-zA-Z0-9_-]+$/.test(name)
    ? undefined
    : 'Název databáze může obsahovat pouze písmena, číslice, podtržítka a pomlčky.'
}

export const databaseTitle = (fileName: string) =>
  fileName.replace(/\.sqlite$/, '')

export const findFreeName = (fileNames: string[]) => {
  let name = 'firma'
  for (let number = 2; fileNames.includes(`${name}.sqlite`); number++) {
    name = `firma-${number}`
  }
  return name
}
