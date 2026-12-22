import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
} from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { api, call } from '@/api/client'
import { isLogoutError } from '@/api/errors'
import type { Asset, ExcludePhotosResponse } from '@/api/types'
import { errorMessage } from '@/i18n'
import { assetKey } from '@/timeline/useTimeline'

export const excludedKey = ['frames-excluded'] as const

// 제외한 시각 최신순. 휴지통 제외는 서버.
export function useExcludedPhotos() {
  const query = useInfiniteQuery({
    queryKey: excludedKey,
    queryFn: ({ pageParam }) =>
      call(
        api.GET('/api/frames/excluded', {
          params: { query: { limit: 100, cursor: pageParam } },
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (p) => p.next_cursor ?? undefined,
  })
  const { data } = query
  const items = useMemo(() => data?.pages.flatMap((p) => p.items) ?? [], [data])
  // 쓰는 필드만 읽음. 추적 속성이 늘면 그만큼 다시 그림.
  return {
    items,
    fetchNextPage: query.fetchNextPage,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
    isFetchNextPageError: query.isFetchNextPageError,
    isLoadingError: query.isLoadingError,
    status: query.status,
    error: query.error,
    refetch: query.refetch,
  }
}

// similar: 알림 버튼으로 비슷한 사진까지 제외하는 요청.
type ExcludeVars = { ids: string[]; similar?: boolean }

function applyExcluded(qc: QueryClient, ids: string[], excluded: boolean) {
  for (const id of ids) {
    qc.setQueryData<Asset>(
      assetKey(id),
      (a) => a && { ...a, frame_excluded: excluded },
    )
  }
  void qc.invalidateQueries({ queryKey: ['asset'] })
  void qc.invalidateQueries({ queryKey: excludedKey })
}

// 알림 버튼은 화면을 떠난 뒤에도 눌림. 후처리는 mutate 가 아닌 훅 옵션에.
export function useExclude() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const exclude: UseMutationResult<ExcludePhotosResponse, Error, ExcludeVars> =
    useMutation({
      mutationFn: ({ ids }: ExcludeVars) =>
        call(api.POST('/api/frames/excluded', { body: { asset_ids: ids } })),
      onSuccess: ({ similar_ids }, { ids, similar }) => {
        applyExcluded(qc, ids, true)
        if (similar) {
          toast(t('frames.similarExcluded', { count: ids.length }))
          return
        }
        toast(
          t('frames.excluded'),
          similar_ids.length > 0
            ? {
                // 기본 4초는 읽고 누르기에 짧음.
                duration: 8000,
                action: {
                  label: t('frames.excludeSimilar', {
                    count: similar_ids.length,
                  }),
                  onClick: () => {
                    exclude.mutate({ ids: similar_ids, similar: true })
                  },
                },
              }
            : undefined,
        )
      },
      onError: (e) => {
        if (!isLogoutError(e)) toast.error(errorMessage(t, e))
      },
    })
  return exclude
}

export function useInclude() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (ids: string[]) =>
      call(
        api.POST('/api/frames/excluded/remove', { body: { asset_ids: ids } }),
      ),
    onSuccess: (_, ids) => {
      applyExcluded(qc, ids, false)
      toast(t('frames.included'))
    },
    onError: (e) => {
      if (!isLogoutError(e)) toast.error(errorMessage(t, e))
    },
  })
}
