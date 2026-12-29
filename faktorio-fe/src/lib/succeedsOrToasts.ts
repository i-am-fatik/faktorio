import { toast } from 'sonner'

export const succeedsOrToasts = async (change: () => unknown) => {
  try {
    await change()
    return true
  } catch (error) {
    toast.error((error as Error).message)
    return false
  }
}
