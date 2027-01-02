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
    // 키보드로 위로 이동할 때 포커스가 머리글(아이 고르기까지 121px) 뒤에 숨지 않게.
    <div className="mx-auto max-w-[640px] [&_:is(a,button)]:scroll-mt-[calc(121px+0.5rem)]">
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
