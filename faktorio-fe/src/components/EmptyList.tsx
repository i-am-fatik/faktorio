import type { ReactNode } from 'react'

export const EmptyList = ({
  text,
  children
}: {
  text: string
  children?: ReactNode
}) => (
  <div className="m-4 flex flex-col items-center gap-4 rounded-lg border border-line p-6 text-center">
    <p>{text}</p>
    {children}
  </div>
)
