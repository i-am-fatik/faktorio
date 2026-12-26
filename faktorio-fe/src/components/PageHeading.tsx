import { type ReactNode, useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'

let headedAddress: string | undefined

export const focusPageHeading = () =>
  document.querySelector<HTMLElement>('main h1')?.focus()

export const PageHeading = ({
  title,
  children = title,
  className
}: {
  title: string
  children?: ReactNode
  className?: string
}) => {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const siteTitle = document.title
    document.title = `${title} – Faktorio`
    return () => {
      document.title = siteTitle
    }
  }, [title])
  useEffect(() => {
    const isTyping = document.activeElement?.matches(
      'input, textarea, [role=dialog] *'
    )
    const isNewPage =
      headedAddress !== undefined && headedAddress !== window.location.pathname
    headedAddress = window.location.pathname
    if (isNewPage && !isTyping) heading.current?.focus()
  }, [])
  return (
    <h1
      ref={heading}
      tabIndex={-1}
      className={cn('text-2xl font-bold outline-none', className)}
    >
      {children}
    </h1>
  )
}
