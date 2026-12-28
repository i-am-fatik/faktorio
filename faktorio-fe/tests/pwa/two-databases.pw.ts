import {
  type BrowserContext,
  expect as playwrightExpect,
  type Page,
  test as playwrightTest
} from '@playwright/test'
import {
  createOwnerSecret,
  createRandomBytes,
  ownerSecretToMnemonic
} from '@evolu/common'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type PreviewServer, preview } from 'vite'
import {
  findFreePort,
  openTestRelay
} from '../../src/lib/local-db/openTestRelay'
import type { TwoDatabases } from './twoDatabases/page'

const expect = playwrightExpect.configure({ timeout: 15_000 })
const root = fileURLToPath(new URL('./twoDatabases/', import.meta.url))
const outDir = path.join(tmpdir(), 'faktorio-two-databases')
const server = 'wss://b.example/'

let site: PreviewServer
let relay: Awaited<ReturnType<typeof openTestRelay>>
let port: number
let phrase: string

const test = playwrightTest.extend<{
  createDevice: () => Promise<BrowserContext>
}>({
  createDevice: async ({ browser }, use) => {
    const devices: BrowserContext[] = []
    await use(async () => {
      const device = await browser.browserType().launchPersistentContext('')
      devices.push(device)
      return device
    })
    await Promise.all(devices.map((device) => device.close()))
  }
})

type TestWindow = {
  open: (...entry: string[]) => Promise<TwoDatabases>
  forge: (...entry: string[]) => Promise<void>
  readForgedStatus: () => string[]
  device: TwoDatabases
}

test.beforeAll(async () => {
  await build({
    configFile: false,
    root,
    logLevel: 'silent',
    build: { outDir, emptyOutDir: true },
    worker: { format: 'es' }
  })
  site = await preview({
    configFile: false,
    logLevel: 'silent',
    build: { outDir },
    preview: { port: 0 }
  })
})
test.afterAll(() => site.close())

test.beforeEach(async () => {
  port = await findFreePort()
  relay = await openTestRelay(port)
  phrase = ownerSecretToMnemonic(
    createOwnerSecret({ randomBytes: createRandomBytes() })
  )
})
test.afterEach(() => relay.stop())

const openBoth = async (page: Page, password: string) => {
  await page.goto(site.resolvedUrls!.local[0])
  await page.evaluate(
    async (entry) => {
      const testWindow = window as unknown as TestWindow
      testWindow.device = await testWindow.open(...entry)
    },
    [phrase, password, relay.url]
  )
}
const openDevice = async (context: BrowserContext, password: string) => {
  const page = await context.newPage()
  await openBoth(page, password)
  return page
}
const ask = <Name extends keyof TwoDatabases>(
  page: Page,
  name: Name,
  ...values: Parameters<TwoDatabases[Name]>
) =>
  page.evaluate(
    ([name, values]) => {
      const { device } = window as unknown as TestWindow
      return (device[name] as (...values: string[]) => unknown)(...values)
    },
    [name, values as string[]] as const
  )

const synced = ['Synced', 'Synced']

test('shares the servers and not the contacts of two passwords', async ({
  createDevice
}) => {
  const jana = await openDevice(await createDevice(), 'heslo-jany-123')
  const petr = await openDevice(await createDevice(), 'heslo-petra-123')
  await ask(jana, 'addContact', 'Klient Jany')
  await ask(jana, 'addServer', server)
  await ask(petr, 'addContact', 'Klient Petra')

  await expect.poll(() => ask(petr, 'listServers')).toEqual([server])
  await expect.poll(() => ask(jana, 'readStatuses')).toEqual(synced)
  await expect.poll(() => ask(petr, 'readStatuses')).toEqual(synced)
  expect(await ask(petr, 'listContacts')).toEqual(['Klient Petra'])
  expect(await ask(jana, 'listContacts')).toEqual(['Klient Jany'])
  expect(relay.readStored()).not.toMatch(/b\.example|Klient/)

  const janaElsewhere = await openDevice(await createDevice(), 'heslo-jany-123')
  await expect
    .poll(() => ask(janaElsewhere, 'listContacts'))
    .toEqual(['Klient Jany'])
  await expect.poll(() => ask(janaElsewhere, 'listServers')).toEqual([server])
})

test('keeps both databases on the device without a server', async ({
  createDevice
}) => {
  const page = await openDevice(await createDevice(), 'heslo-jany-123')
  await ask(page, 'addContact', 'Klient Jany')
  await ask(page, 'addServer', server)
  await expect.poll(() => ask(page, 'readStatuses')).toEqual(synced)
  await relay.stop()

  await openBoth(page, 'heslo-jany-123')
  await expect.poll(() => ask(page, 'listContacts')).toEqual(['Klient Jany'])
  await expect.poll(() => ask(page, 'listServers')).toEqual([server])

  relay = await openTestRelay(port)
})

test('opens both databases in two tabs', async ({ createDevice }) => {
  const context = await createDevice()
  const first = await openDevice(context, 'heslo-jany-123')
  const second = await openDevice(context, 'heslo-jany-123')
  await ask(first, 'addContact', 'Klient Jany')
  await ask(second, 'addServer', server)

  await expect.poll(() => ask(second, 'listContacts')).toEqual(['Klient Jany'])
  await expect.poll(() => ask(first, 'listServers')).toEqual([server])
})

test('takes no contact written with the key of the servers', async ({
  createDevice
}) => {
  const jana = await openDevice(await createDevice(), 'heslo-jany-123')
  await ask(jana, 'addContact', 'Klient Jany')
  const stranger = await openDevice(await createDevice(), 'jine-heslo-123')
  await stranger.evaluate(
    (entry) => (window as unknown as TestWindow).forge(...entry),
    [phrase, 'Podvržený klient', relay.url]
  )
  await expect
    .poll(() =>
      stranger.evaluate(() =>
        (window as unknown as TestWindow).readForgedStatus()
      )
    )
    .toEqual(['Synced'])
  await ask(stranger, 'addServer', server)

  await expect.poll(() => ask(jana, 'listServers')).toEqual([server])
  await expect.poll(() => ask(jana, 'readStatuses')).toEqual(synced)
  expect(await ask(jana, 'listContacts')).toEqual(['Klient Jany'])
})
