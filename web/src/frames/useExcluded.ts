import {
  useMutation,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
} from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { api, call } from '@/api/client'
import { isLogoutError } from '@/api/errors'
import type { Asset, ExcludePhotosResponse } from '@/api/types'
import { errorMessage } from '@/i18n'
import { assetKey } from '@/timeline/useTimeline'

export const excludedKey = ['frames-excluded'] as const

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
