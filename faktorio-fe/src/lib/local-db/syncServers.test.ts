import { RelayUrl } from '@evolu/common'
import { expect, it, vi } from 'vitest'
import { openTestEvolu } from './openTestEvolu'
import {
  hasListedServers,
  loadServers,
  removeStoredServer,
  storeMainServer,
  storeServer,
  subscribeToServers
} from './syncServers'

const oldest = RelayUrl.orThrow('wss://z.example.test/')
const newest = RelayUrl.orThrow('wss://a.example.test/secret/')

const openWithServers = async () => {
  const evolu = await openTestEvolu()
  await storeServer(evolu, oldest)
  await new Promise((resolve) => setTimeout(resolve, 5))
  await storeServer(evolu, newest)
  return evolu
}

it('puts the main server first, otherwise the oldest one', async () => {
  const evolu = await openWithServers()
  expect(await loadServers(evolu)).toEqual([oldest, newest])
  await storeMainServer(evolu, newest)
  expect(await loadServers(evolu)).toEqual([newest, oldest])
  await removeStoredServer(evolu, newest)
  expect(await loadServers(evolu)).toEqual([oldest])
})

it('keeps the oldest server when every server was removed', async () => {
  const evolu = await openWithServers()
  await storeMainServer(evolu, newest)
  expect(await hasListedServers(evolu)).toBe(true)
  await removeStoredServer(evolu, newest)
  await removeStoredServer(evolu, oldest)
  expect(await loadServers(evolu)).toEqual([oldest])
  expect(await hasListedServers(evolu)).toBe(false)
})

it('tells about every change of the list', async () => {
  const evolu = await openWithServers()
  const onChanged = vi.fn()
  const unsubscribe = subscribeToServers(evolu, onChanged)
  await vi.waitFor(() =>
    expect(onChanged).toHaveBeenLastCalledWith([oldest, newest])
  )
  await removeStoredServer(evolu, newest)
  await vi.waitFor(() => expect(onChanged).toHaveBeenLastCalledWith([oldest]))
  unsubscribe()
})
