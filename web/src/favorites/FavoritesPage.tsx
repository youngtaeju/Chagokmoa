import IconStar from '~icons/material-symbols/star-outline-rounded'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/EmptyState'
import { useSettings } from '@/settings/useSettings'
import { AssetGrid } from '@/timeline/AssetGrid'
import { useFavorites } from './useFavorites'

// 모아보기 즐겨찾기. 최근에 담은 순서.
export function FavoritesPage() {
  const { t } = useTranslation()
  const timezone = useSettings()?.timezone
  const favorites = useFavorites()
  return (
    <div className="pt-3">
      <AssetGrid
        {...favorites}
        timezone={timezone}
        linkSearch={{ from: 'favorites' }}
        empty={
          <EmptyState
            icon={IconStar}
            title={t('favorites.empty')}
            hint={t('favorites.emptyHint')}
          />
        }
      />
    </div>
  )
}
