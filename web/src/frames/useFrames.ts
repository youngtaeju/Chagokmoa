import { queryOptions } from '@tanstack/react-query'
import { api, call } from '@/api/client'

export const framesKey = ['frames'] as const

export const framesQuery = queryOptions({
  queryKey: framesKey,
  queryFn: () => call(api.GET('/api/frames')),
})
