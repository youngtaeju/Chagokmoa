import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import { useEffect, useId, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Baby, MilestoneSummary } from '@/api/types'
import { Button } from '@/components/ui/button'
import { BabyChips } from '@/feed/BabyChips'
import { EmptyFeed } from '@/feed/DayFeed'
import { AgeLine, ageParts, milestonesText } from '@/feed/dayMeta'
import { Cell } from '@/feed/Mosaic'
import { errorMessage } from '@/i18n'
import { addDays, formatShortDate } from '@/lib/dates'
import { milestonesQuery } from '@/milestones/useMilestones'
import { useSettings, useToday } from '@/settings/useSettings'
import { Tile } from '@/timeline/Tile'
import { useBabies } from '@/timeline/useBabies'
import { useTimeline } from '@/timeline/useTimeline'
import { groupByDate, type DateGroup } from './byDate'

const route = getRouteApi('/authed/shell/gather/dates')

// 그날 사진 전부. 기준 아기가 하나면 나이가 제목이고 날짜와 마일스톤이 옆, 아니면 날짜가 제목이고 이름 붙은 나이가 옆.
function DateSection({
  group,
  babies,
  single,
  milestones,
  baby,
  today,
  timezone,
}: {
  group: DateGroup
  babies: Baby[]
  // 기준 아기 하나(고른 아기 또는 하나뿐인 아기).
  single: boolean
  // 기준 아기의 그날 마일스톤.
  milestones: MilestoneSummary[]
  baby: string | undefined
  today: string
  timezone: string | undefined
}) {
  const { t, i18n } = useTranslation()
  const titleId = useId()
  const sideId = useId()
  const { date } = group
  const day =
    date === today
      ? t('feed.today')
      : date === addDays(today, -1)
        ? t('feed.yesterday')
        : formatShortDate(date, today, i18n.language)
  const ages = ageParts(t, { date, baby_ids: group.babyIds }, babies, baby)
  const age = single ? ages[0]?.text : undefined
  return (
    <section aria-labelledby={`${titleId} ${sideId}`} className="pt-4">
      {/* 옆 글자가 길면 다음 줄로. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 pb-1">
        <h2 id={titleId} className="text-lg font-extrabold tabular-nums">
          <Link
            to="/days/$date"
            params={{ date }}
            search={{ baby }}
            aria-describedby={sideId}
            className="inline-flex min-h-11 min-w-11 items-center"
          >
            {age ?? day}
          </Link>
        </h2>
        <div
          id={sideId}
          className="min-w-0 pb-1.5 text-xs text-muted-foreground tabular-nums"
        >
          {age ? (
            [day, milestonesText(t, milestones)].filter(Boolean).join(', ')
          ) : (
            <AgeLine parts={ages} />
          )}
        </div>
      </div>
      <ul className="-mx-4 grid grid-cols-3 gap-[3px] sm:mx-0 sm:grid-cols-4 lg:grid-cols-6">
        {group.items.map((item) => (
          <Cell key={item.id} item={item}>
            <Tile item={item} baby={baby} timezone={timezone} />
          </Cell>
        ))}
      </ul>
    </section>
  )
}

// 모아보기 날짜. 날짜별 사진 전부, 최신순 무한 스크롤. 글만 있는 날은 없음(달력과 홈).
export function DatesPage() {
  const { t } = useTranslation()
  const { baby } = route.useSearch()
  const navigate = route.useNavigate()
  const timezone = useSettings()?.timezone
  const today = useToday()
  const loadedBabies = useBabies().data
  const babies = loadedBabies ?? []
  const {
    items,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    isLoadingError,
    isPlaceholderData,
    status,
    error,
    refetch,
  } = useTimeline(baby)
  const groups = useMemo(() => groupByDate(items), [items])

  const target = baby
    ? babies.find((b) => b.id === baby)
    : babies.length === 1
      ? babies[0]
      : undefined
  const milestones =
    useQuery({ ...milestonesQuery(target?.id ?? ''), enabled: !!target })
      .data ?? []
  // 지워진 아기 주소로 들어와도 전체로 돌아갈 수 있게.
  const showChips = loadedBabies && (babies.length >= 2 || (baby && !target))

  // 화면 끝 1000px 전부터 다음 페이지. 실패 시 자동 재시도 대신 버튼.
  // 아기 전환 중 이전 목록(placeholder)의 커서로는 요청 안 함.
  const sentinel = useRef<HTMLDivElement>(null)
  const autoLoad =
    hasNextPage &&
    !isFetchingNextPage &&
    !isFetchNextPageError &&
    !isPlaceholderData
  // 이전 목록이 비어 있으면 빈 화면 대신 불러오는 중.
  const loading =
    status === 'pending' || (isPlaceholderData && items.length === 0)
  useEffect(() => {
    const el = sentinel.current
    if (!el || !autoLoad) return
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void fetchNextPage()
      },
      { rootMargin: '1000px 0px' },
    )
    io.observe(el)
    return () => {
      io.disconnect()
    }
  }, [autoLoad, fetchNextPage])

  return (
    <>
      {showChips && (
        <BabyChips
          babies={babies}
          selected={baby}
          onSelect={(id) => {
            void navigate({ search: { baby: id }, replace: true })
          }}
        />
      )}
      {loading && (
        <p className="py-4 text-sm text-muted-foreground">
          {t('common.loading')}
        </p>
      )}
      {/* 첫 페이지 실패만. 다음 페이지 실패는 목록 끝, 갱신 실패는 목록 유지. */}
      {isLoadingError && (
        <div className="grid justify-items-start gap-3 py-4">
          <p className="text-sm">{errorMessage(t, error)}</p>
          <Button variant="outline" onClick={() => void refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      )}
      {status === 'success' && !isPlaceholderData && items.length === 0 && (
        <EmptyFeed filtered={!!baby} />
      )}
      {/* 이전 목록이 보이는 동안은 고른 아기 없는 것으로. 다른 아기 날에 새 아기 나이 방지. */}
      {groups.map((group) => (
        <DateSection
          key={group.date}
          group={group}
          babies={babies}
          single={!!target && !isPlaceholderData}
          milestones={milestones.filter((m) => m.achieved_on === group.date)}
          baby={isPlaceholderData ? undefined : baby}
          today={today}
          timezone={timezone}
        />
      ))}
      <div ref={sentinel} />
      {isFetchingNextPage && (
        <p className="py-4 text-center text-sm text-muted-foreground">
          {t('common.loading')}
        </p>
      )}
      {isFetchNextPageError && (
        <div className="grid justify-items-center gap-3 py-4">
          <p className="text-sm">{errorMessage(t, error)}</p>
          <Button variant="outline" onClick={() => void fetchNextPage()}>
            {t('common.retry')}
          </Button>
        </div>
      )}
    </>
  )
}
