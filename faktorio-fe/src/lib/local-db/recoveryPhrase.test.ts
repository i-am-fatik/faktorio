import {
  bytesToHex,
  mnemonicToOwnerSecret,
  OwnerSecret,
  ownerSecretToMnemonic
} from '@evolu/common'
import { expect, test } from 'vitest'
import { phraseToOwnerSecret } from './recoveryPhrase'

const phrase = ownerSecretToMnemonic(OwnerSecret.orThrow(new Uint8Array(32)))

test('makes the owner of the phrase alone without a password', async () => {
  expect(await phraseToOwnerSecret(phrase, '')).toEqual(
    mnemonicToOwnerSecret(phrase)
  )
})

test('makes another owner for each password of one phrase', async () => {
  const [alice, bob] = await Promise.all([
    phraseToOwnerSecret(phrase, 'alice horse battery staple'),
    phraseToOwnerSecret(phrase, 'bob horse battery staple')
  ])
  expect(alice).not.toEqual(bob)
  expect(alice).not.toEqual(mnemonicToOwnerSecret(phrase))
})

test('makes one owner of a password typed composed or decomposed', async () => {
  const composed = 'příliš žluťoučký kůň'.normalize('NFC')
  expect(await phraseToOwnerSecret(phrase, composed)).toEqual(
    await phraseToOwnerSecret(phrase, composed.normalize('NFD'))
  )
})

test('keeps the key of a phrase and a password', async () => {
  expect(
    bytesToHex(await phraseToOwnerSecret(phrase, 'správná kůň baterie sponka'))
  ).toBe('d70ca98f8d9d50fd0cbb3208ae1db47b9cc15b609b1bbca8de75fb4c0db10ffa')
})
