import { expect, it } from 'vitest'
import { mergeBankAccounts } from './mergeBankAccounts'

const accounts = (ids: string, defaultId = ids[0]) =>
  [...ids].map((id, order) => ({
    id,
    iban: `CZ-${id}`,
    label: '',
    order,
    is_default: id === defaultId
  }))
const change = (
  list: ReturnType<typeof accounts>,
  changedId: string,
  values: { iban?: string; label?: string }
) =>
  list.map((account) =>
    account.id === changedId ? { ...account, ...values } : account
  )
const summary = (list: ReturnType<typeof accounts>) =>
  list.map(({ id, is_default }) => (is_default ? `${id}*` : id)).join(' ')

it.each([
  ['added on both sides', 'abx', 'ab', 'aby', 'a* b y x'],
  ['removed here', 'ac', 'abc', 'abc', 'a* c'],
  ['removed elsewhere', 'abc', 'abc', 'ac', 'a* c'],
  ['removed here, the next one elsewhere', 'bc', 'abc', 'ab', 'b*']
])('merges accounts %s', (_, typed, loaded, stored, merged) => {
  expect(
    summary(
      mergeBankAccounts(accounts(typed), accounts(loaded), accounts(stored))
    )
  ).toBe(merged)
})

it.each([
  ['picked here', 'b', 'a', 'a', 'a b* c'],
  ['picked elsewhere', 'a', 'a', 'c', 'a b c*'],
  ['picked on both sides, the one from here', 'b', 'c', 'a', 'a b* c']
])('keeps the default %s', (_, typed, loaded, stored, merged) => {
  const abc = (defaultId: string) => accounts('abc', defaultId)
  expect(summary(mergeBankAccounts(abc(typed), abc(loaded), abc(stored)))).toBe(
    merged
  )
})

it('does not bring back an account removed elsewhere when only the default moves', () => {
  expect(
    summary(
      mergeBankAccounts(accounts('ab', 'b'), accounts('ab', 'a'), accounts('b'))
    )
  ).toBe('b*')
})

it('keeps an account edited here although it was removed elsewhere', () => {
  const loaded = accounts('ab')
  expect(
    mergeBankAccounts(
      change(loaded, 'b', { iban: 'CZ-new' }),
      loaded,
      accounts('a')
    )
  ).toMatchObject([{ id: 'a' }, { id: 'b', iban: 'CZ-new' }])
})

it('joins different fields of one account changed on both sides', () => {
  const loaded = accounts('a')
  expect(
    mergeBankAccounts(
      change(loaded, 'a', { label: 'Hlavní' }),
      loaded,
      change(loaded, 'a', { iban: 'CZ-new' })
    )
  ).toMatchObject([{ id: 'a', label: 'Hlavní', iban: 'CZ-new' }])
})
