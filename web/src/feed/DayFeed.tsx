import IconAddPhoto from '~icons/material-symbols/add-photo-alternate-outline-rounded'
import IconPhotos from '~icons/material-symbols/photo-library-outline-rounded'
import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Baby, DaySummary } from '@/api/types'
import { hasRole, useMe } from '@/auth/session'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/i18n'
import { formatMonth } from '@/lib/dates'
import { useUsers } from '@/members/useUsers'
import { useSettings, useToday } from '@/settings/useSettings'
import { useBabies } from '@/timeline/useBabies'
import { useUploadPicker } from '@/upload/picker'
import { DayCard } from './DayCard'
import { useDays, type DaysFilter } from './useDays'

type MonthGroup = { month: string; days: DaySummary[] }

// 조회 전 빈 목록. 매번 새 배열이면 DayCard memo 무효.
const NO_BABIES: Baby[] = []

// 서버 날짜(인스턴스 시간대) 순서 그대로 달마다 묶음.
function byMonth(days: DaySummary[]): MonthGroup[] {
  const months: MonthGroup[] = []
  for (const day of days) {
    const month = day.date.slice(0, 7)
    const last = months.at(-1)
    if (last?.month === month) last.days.push(day)
    else months.push({ month, days: [day] })
  }
  return months
}

// 사진이 하나도 없을 때. 홈, 모아보기 날짜 공용.
export function EmptyFeed({ filtered }: { filtered: boolean }) {
  const { t } = useTranslation()
  const { user } = useMe()
  const picker = useUploadPicker()
  if (filtered) {
    return <EmptyState icon={IconPhotos} title={t('feed.emptyFiltered')} />
  }
  if (!hasRole(user, 'guardian')) {
    return (
      <EmptyState
        icon={IconPhotos}
        title={t('feed.emptyFamily')}
        hint={t('feed.emptyFamilyHint')}
      />
    )
  }
  return (
    <EmptyState
      icon={IconAddPhoto}
      title={t('feed.empty')}
      hint={t('feed.emptyHint')}
      action={
        <Button
          size="lg"
          onClick={() => {
            picker.open()
          }}
        >
          {t('feed.emptyAction')}
        </Button>
      }
    />
  )
}

// 하루 묶음 최신순 무한 스크롤. 홈·개월 앨범 공용.
export function DayFeed({ filter }: { filter: DaysFilter }) {
  const { t, i18n } = useTranslation()
  const timezone = useSettings()?.timezone
  const babies = useBabies().data ?? NO_BABIES
  const users = useUsers().data?.users
  const {
    days,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    isLoadingError,
    isPlaceholderData,
    status,
    error,
    refetch,
  } = useDays(filter)
  const months = useMemo(() => byMonth(days), [days])
  const today = useToday()

  // 화면 끝 1000px 전부터 다음 페이지. 실패 시 자동 재시도 대신 버튼.
  // 필터 전환 중 이전 목록(placeholder)의 커서로는 요청 안 함.
  const sentinel = useRef<HTMLDivElement>(null)
  const autoLoad =
    hasNextPage &&
    !isFetchingNextPage &&
    !isFetchNextPageError &&
    !isPlaceholderData
  // 이전 목록이 비어 있으면 빈 화면 대신 불러오는 중.
  const loading =
    status === 'pending' || (isPlaceholderData && days.length === 0)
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
      {status === 'success' && !isPlaceholderData && days.length === 0 && (
        <EmptyFeed filtered={!!filter.baby} />
      )}
      {/* 하루 사이 30px. 날짜 링크(44px) 위 여백과 합쳐 보이는 간격은 37px. */}
      {months.map((month, i) => (
        <section key={month.month} className={i > 0 ? 'pt-11' : undefined}>
          <h2 className="text-xs font-semibold text-muted-foreground tabular-nums">
            {formatMonth(month.month, i18n.language)}
          </h2>
          <div className="space-y-7.5">
            {month.days.map((day) => (
              <DayCard
                key={day.date}
                day={day}
                babies={babies}
                users={users}
                // 이전 목록이 보이는 동안은 고른 아기 없는 것으로. 다른 아기 날에 새 아기 나이 방지.
                baby={isPlaceholderData ? undefined : filter.baby}
                today={today}
                timezone={timezone}
              />
            ))}
          </div>
        </section>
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
