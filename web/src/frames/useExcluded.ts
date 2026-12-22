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
import type { Asset } from '@/api/types'
import { errorMessage } from '@/i18n'
import { sendInChunks } from '@/lib/chunks'
import { assetKey, frameCandidatesKey } from '@/timeline/useTimeline'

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
  // 다시 열 때 옛 후보가 보이지 않게 무효화 대신 비움.
  void qc.resetQueries({ queryKey: frameCandidatesKey })
}

// 알림 버튼은 화면을 떠난 뒤에도 눌림. 후처리는 mutate 가 아닌 훅 옵션에.
export function useExclude() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  // 결과: 비슷한 사진 ID.
  const exclude: UseMutationResult<string[], Error, ExcludeVars> = useMutation({
    mutationFn: async ({ ids }: ExcludeVars) => {
      const results = await sendInChunks(
        ids,
        (chunk) =>
          call(
            api.POST('/api/frames/excluded', { body: { asset_ids: chunk } }),
          ),
        (sent) => {
          applyExcluded(qc, sent, true)
        },
      )
      // 앞 요청의 응답에는 뒤 요청에서 제외한 사진도 있음.
      const similar = new Set(results.flatMap((r) => r.similar_ids))
      for (const id of ids) similar.delete(id)
      return [...similar]
    },
    onSuccess: (similarIds, { ids, similar }) => {
      if (similar) {
        toast(t('frames.similarExcluded', { count: ids.length }))
        return
      }
      toast(
        t('frames.excluded'),
        similarIds.length > 0
          ? {
              // 기본 4초는 읽고 누르기에 짧음.
              duration: 8000,
              action: {
                label: t('frames.excludeSimilar', {
                  count: similarIds.length,
                }),
                onClick: () => {
                  exclude.mutate({ ids: similarIds, similar: true })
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
      sendInChunks(
        ids,
        (chunk) =>
          call(
            api.POST('/api/frames/excluded/remove', {
              body: { asset_ids: chunk },
            }),
          ),
        (sent) => {
          applyExcluded(qc, sent, false)
        },
      ),
    onSuccess: () => {
      toast(t('frames.included'))
    },
    onError: (e) => {
      if (!isLogoutError(e)) toast.error(errorMessage(t, e))
    },
  })
}
