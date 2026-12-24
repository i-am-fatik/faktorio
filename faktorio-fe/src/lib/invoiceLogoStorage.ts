import { getOpfsRoot } from './local-db/initSql'

const LOCAL_LOGO_PREFIX = 'opfs-logo://'
const LOGO_DIRECTORY = 'invoice-logos'
const LONGEST_LOGO_SIDE = 600
const LONGEST_LOGO_DATA_URL = 300_000

const readFileAsDataUrl = async (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('Unable to read logo file'))
    reader.readAsDataURL(file)
  })
}

const readFileAsText = async (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('Unable to read logo file'))
    reader.readAsText(file)
  })
}

const isSvgLogo = (logoUrl: string) =>
  logoUrl.split('?')[0]?.toLowerCase().endsWith('.svg') ||
  logoUrl.startsWith('data:image/svg+xml')

const svgTextToDataUrl = (svgText: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`

const getLogoFileName = (logoUrl: string): string | null => {
  if (!logoUrl.startsWith(LOCAL_LOGO_PREFIX)) {
    return null
  }
  return logoUrl.slice(LOCAL_LOGO_PREFIX.length) || null
}

export const isLocalLogoUrl = (logoUrl?: string | null) =>
  Boolean(logoUrl && logoUrl.startsWith(LOCAL_LOGO_PREFIX))

export const readLocalLogo = async (logoUrl: string) => {
  const root = await getOpfsRoot()
  const logosDir = await root.getDirectoryHandle(LOGO_DIRECTORY, {
    create: true
  })
  try {
    const handle = await logosDir.getFileHandle(getLogoFileName(logoUrl) ?? '')
    return await handle.getFile()
  } catch (error) {
    if ((error as DOMException).name !== 'NotFoundError') {
      throw error
    }
    return null
  }
}

const drawToFit = (
  image: HTMLImageElement,
  type: string,
  scale: number
): string => {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.naturalWidth * scale)
  canvas.height = Math.round(image.naturalHeight * scale)
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  const drawn = canvas.toDataURL(type)
  return drawn.length > LONGEST_LOGO_DATA_URL
    ? drawToFit(image, type, scale / 2)
    : drawn
}

export const toStoredLogo = async (file: File) => {
  const isSvg = isSvgLogo(file.name)
  const original = isSvg
    ? svgTextToDataUrl(await readFileAsText(file))
    : await readFileAsDataUrl(file)
  if (isSvg && original.length <= LONGEST_LOGO_DATA_URL) {
    return original
  }
  const image = new Image()
  image.src = original
  await image.decode()
  const scale =
    LONGEST_LOGO_SIDE / Math.max(image.naturalWidth, image.naturalHeight)
  return drawToFit(
    image,
    file.type === 'image/jpeg' ? file.type : 'image/png',
    isSvg ? scale : Math.min(1, scale)
  )
}

export const deleteLocalLogo = async (logoUrl?: string | null) => {
  const fileName = logoUrl ? getLogoFileName(logoUrl) : null
  if (!fileName) {
    return
  }

  const root = await getOpfsRoot()
  const logosDir = await root.getDirectoryHandle(LOGO_DIRECTORY, {
    create: true
  })

  try {
    await logosDir.removeEntry(fileName)
  } catch (error) {
    if ((error as DOMException).name !== 'NotFoundError') {
      throw error
    }
  }
}

export const resolveLogoForDisplay = async (
  logoUrl?: string | null
): Promise<string | null> => {
  if (!logoUrl) {
    return null
  }

  const fileName = getLogoFileName(logoUrl)
  if (!fileName) {
    if (isSvgLogo(logoUrl)) {
      const svgText = await fetch(logoUrl).then((response) => response.text())
      return svgTextToDataUrl(svgText)
    }
    return logoUrl
  }

  const file = await readLocalLogo(logoUrl)
  if (!file) {
    return null
  }

  if (isSvgLogo(file.name)) {
    return svgTextToDataUrl(await readFileAsText(file))
  }

  return readFileAsDataUrl(file)
}
