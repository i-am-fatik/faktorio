import { PageHeading } from '@/components/PageHeading'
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
    <PageHeading title={title} />
    {problem && (
      <Alert variant="destructive">
        <AlertDescription>{problem}</AlertDescription>
      </Alert>
    )}
    {children}
  </section>
)
