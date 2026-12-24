import type { ReactNode } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'

export const SetupScreen = ({
  title,
  problem,
  children
}: {
  title: string
  problem?: string
  children: ReactNode
}) => (
  <section className="mx-auto max-w-lg space-y-4">
    <h1 className="text-2xl font-bold">{title}</h1>
    {problem && (
      <Alert variant="destructive">
        <AlertDescription>{problem}</AlertDescription>
      </Alert>
    )}
    {children}
  </section>
)
