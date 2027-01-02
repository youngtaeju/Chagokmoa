import { getRouteApi, useCanGoBack, useRouter } from '@tanstack/react-router'
import IconBack from '~icons/material-symbols/arrow-back-rounded'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { formatDayTitle } from '@/lib/dates'
import { useToday } from '@/settings/useSettings'
import { useBabies } from '@/timeline/useBabies'
import {
  AgeLine,
  ageParts,
  MilestoneNames,
  milestonesText,
  ReactionCounts,
} from './dayMeta'
import { DayStrip } from './DayStrip'
import { useDay } from './useDay'

const route = getRouteApi('/authed/shell/days/$date')

// 그날 화면 머리글. 셸이 그림(오프라인 배너 위). 날짜, 나이와 개수, 마일스톤, 날짜 띠.
// 뒤로: 기록이 있으면 되돌아가고, 직접 진입이면 홈.
export function DayHeader() {
  const { t, i18n } = useTranslation()
  const { date } = route.useParams()
  const { baby } = route.useSearch()
  const navigate = route.useNavigate()
  const router = useRouter()
  const canGoBack = useCanGoBack()
  const today = useToday()
  const day = useDay(date, baby).data
  // 띠 범위. 다음 날 받는 동안 이전 범위 유지(띠 다시 그리지 않음).
  const bounds = useDay(date, baby, { keepPrevious: true }).data
  const babies = useBabies().data
  const ages = day && babies ? ageParts(t, day, babies, baby) : []
  const milestones = day
    ? milestonesText(t, day.milestones, babies, baby)
    : null
  const counts = day
    ? [
        day.photo_count > 0
          ? t('feed.photos', { count: day.photo_count })
          : null,
        day.video_count > 0
          ? t('feed.videos', { count: day.video_count })
          : null,
      ]
        .filter((v) => v != null)
        .join(', ')
    : undefined

  return (
    <div>
      <div className="flex min-h-14 items-start gap-1 px-2 py-1.5">
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('day.back')}
          onClick={() => {
            if (canGoBack) router.history.back()
            else void navigate({ to: '/', search: { baby } })
          }}
        >
          <IconBack aria-hidden className="size-6" />
        </Button>
        {/* 좁으면 날짜 줄바꿈. 첫 줄이 뒤로 버튼과 나란함. */}
        <div className="min-w-0 pt-1.5 pb-0.5">
          <h1 className="text-xl font-extrabold tabular-nums">
            {formatDayTitle(date, today, i18n.language)}
          </h1>
          <div className="flex flex-wrap items-center gap-x-3">
            <AgeLine
              parts={ages}
              suffix={counts}
              className="text-sm text-muted-foreground"
            />
            {day && (
              <ReactionCounts
                likes={day.like_count}
                comments={day.comment_count}
              />
            )}
          </div>
          <MilestoneNames text={milestones} oneLine />
        </div>
      </div>
      {bounds?.first_date && bounds.last_date && (
        <DayStrip
          date={date}
          first={bounds.first_date}
          last={bounds.last_date}
          baby={baby}
        />
      )}
    </div>
  )
}
