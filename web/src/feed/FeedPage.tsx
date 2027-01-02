import { getRouteApi } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { PushPromptCard } from '@/push/PushPromptCard'
import { DayFeed } from './DayFeed'
import { MemoryCard } from './MemoryCard'

const route = getRouteApi('/authed/shell/')

// 홈. 머리글(HomeHeader)은 셸이 그림(오프라인 배너 위).
export function FeedPage() {
  const { t } = useTranslation()
  const { baby } = route.useSearch()
  return (
    <div className="mx-auto max-w-[640px]">
      <h1 className="sr-only">{t('nav.home')}</h1>
      {/* 카드는 머리글에 가깝게. 하나도 없으면 여백 그대로. */}
      <div className="grid grid-cols-1 gap-3 not-empty:-mt-3 not-empty:mb-7">
        <PushPromptCard />
        <MemoryCard baby={baby} />
      </div>
      <DayFeed filter={{ baby }} />
    </div>
  )
}
