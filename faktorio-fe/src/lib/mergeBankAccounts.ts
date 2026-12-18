import { get, isEqual, omit, pickBy } from 'lodash-es'

type BankAccount = { id?: string; order?: unknown; is_default?: unknown }

const contentOf = (account?: BankAccount) =>
  omit(account, ['order', 'is_default'])

const defaultIdOf = (accounts: BankAccount[]) =>
  accounts.find((account) => account.is_default === true)?.id

const byId = <Account extends BankAccount>(accounts: Account[]) =>
  new Map(accounts.map((account) => [account.id, account]))

export const mergeBankAccounts = <Account extends BankAccount>(
  typed: Account[],
  loaded: Account[],
  stored: Account[]
): Account[] => {
  const typedById = byId(typed)
  const loadedById = byId(loaded)
  const storedById = byId(stored)

  const typedContent = ({ id }: Account) =>
    pickBy(
      contentOf(typedById.get(id)),
      (value, field) => !isEqual(value, get(loadedById.get(id), field))
    )
  const notRemovedHere = stored.filter(
    ({ id }) => typedById.has(id) || !loadedById.has(id)
  )
  const onlyHere = typed.filter(
    (account) =>
      !storedById.has(account.id) &&
      !isEqual(contentOf(account), contentOf(loadedById.get(account.id)))
  )
  const defaultId =
    defaultIdOf(typed) === defaultIdOf(loaded)
      ? defaultIdOf(stored)
      : defaultIdOf(typed)

  return [
    ...notRemovedHere.map((account) => ({
      ...account,
      ...typedContent(account)
    })),
    ...onlyHere
  ].map((account) => ({ ...account, is_default: account.id === defaultId }))
}
