import { useMediaQuery } from 'usehooks-ts'

export const useIsPhone = () => useMediaQuery('(max-width: 767px)')
