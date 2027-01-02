import IconMovie from '~icons/material-symbols/movie-outline-rounded'
import { useTranslation } from 'react-i18next'
import { hasRole, useMe } from '@/auth/session'
import { EmptyState } from '@/components/EmptyState'
import { useSettings } from '@/settings/useSettings'
import { AssetGrid } from '@/timeline/AssetGrid'
import { useTimeline } from '@/timeline/useTimeline'

// 모아보기 영상. 모든 영상, 촬영 최신순(자산 목록 순서).
export function VideosPage() {
  const { t } = useTranslation()
  const timezone = useSettings()?.timezone
  const canUpload = hasRole(useMe().user, 'guardian')
  const videos = useTimeline(undefined, { kind: 'video' })
  return (
    <div className="pt-3">
      <AssetGrid
        {...videos}
        timezone={timezone}
        linkSearch={{ from: 'videos' }}
        empty={
          <EmptyState
            icon={IconMovie}
            title={t('albums.videosEmpty')}
            hint={
              canUpload
                ? t('albums.videosEmptyHint')
                : t('albums.videosEmptyFamilyHint')
            }
          />
        }
      />
    </div>
  )
}
