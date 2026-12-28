import { expect, it } from 'vitest'
import { findPasswordProblem, generatePassword } from './localUser'

it('generates a different password of 100 random bits every time', () => {
  const passwords = Array.from({ length: 200 }, generatePassword)
  expect(new Set(passwords).size).toBe(200)
  for (const password of passwords) {
    expect(password).toMatch(/^[a-km-np-z2-9]{5}(-[a-km-np-z2-9]{5}){3}$/)
    expect(findPasswordProblem(password, password)).toBeUndefined()
  }
  expect(new Set(passwords.join('').replace(/-/g, '')).size).toBe(32)
})
