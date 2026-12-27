export const returnAddress = () => {
  const { origin, search } = window.location
  const next = new URLSearchParams(search).get('next')
  if (!next || !URL.canParse(next, origin)) return null
  const address = new URL(next, origin)
  return address.origin === origin && !address.pathname.startsWith('//')
    ? address.pathname + address.search + address.hash
    : null
}
