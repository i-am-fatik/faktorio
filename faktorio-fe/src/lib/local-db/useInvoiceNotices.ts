import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useDb } from './DbContext'

export const useInvoiceNotices = () => {
  const { localDatabase } = useDb()
  const { data } = useQuery({
    queryKey: ['invoiceNotices'],
    queryFn: () => ({
      conflicts: localDatabase!.findConflicts(),
      sharedNumbers: localDatabase!.findSharedNumbers()
    }),
    enabled: localDatabase !== null
  })
  const { mutateAsync: store, isPending: isStoring } = useMutation({
    mutationFn: (decision: () => Promise<unknown>) => decision(),
    onError: ({ message }) => toast.error(message)
  })
  return { localDatabase, ...data, store, isStoring }
}
