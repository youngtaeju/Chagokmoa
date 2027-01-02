import { getRouteApi, Link, Navigate } from '@tanstack/react-router'
import IconProgress from '~icons/material-symbols/progress-activity-rounded'
import IconWarning from '~icons/material-symbols/warning-outline-rounded'
import type { TFunction } from 'i18next'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgeMonth, Baby, BabyStats } from '@/api/types'
import { hasRole, useMe } from '@/auth/session'
import { Button } from '@/components/ui/button'
import { GrowthSection } from '@/growth/GrowthSection'
import { errorMessage } from '@/i18n'
import { MilestoneSection } from '@/milestones/MilestoneSection'
import {
  dayNumber,
  dueIn,
  formatAgeLine,
  formatNextAnniversary,
  nextAnniversary,
} from '@/lib/age'
import { formatDate } from '@/lib/dates'
import { useToday } from '@/settings/useSettings'
import { Blurhash } from '@/timeline/Blurhash'
import { thumbUrl } from '@/timeline/media'
import { useBabies } from '@/timeline/useBabies'
import { Avatar } from './Avatar'
import { BabyMenu } from './BabyMenu'
import { BabySwitcher } from './BabySwitcher'
import { saveLastBaby } from './lastBaby'
import { ageMonthLabel, ageParam, useBabyStats } from './useBabyStats'

const route = getRouteApi('/authed/shell/babies/$id')

// 얼굴, 이름, 나이(출생 전은 남은 날)와 D+N, 생일, 다음 기념일.
// 얼굴 옆에 안 들어가는 긴 낱말이 있으면 글 전체가 얼굴 아래 줄로. 한 줄보다 긴 낱말만 중간에서 나눔.
function ProfileHeader({ baby }: { baby: Baby }) {
  const { t, i18n } = useTranslation()
  const today = useToday()
  const birth = formatDate(baby.birth_date, i18n.language)
  const due = dueIn(baby.birth_date, today)
  const next = nextAnniversary(baby.birth_date, today)
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
      <Avatar baby={baby} size={92} />
      <div className="max-w-full flex-1 wrap-break-word text-muted-foreground tabular-nums">
        <h1 className="text-2xl font-extrabold text-foreground">{baby.name}</h1>
        <p className="text-sm">
          <span className="font-bold text-foreground">
            {due === null
              ? formatAgeLine(t, baby.birth_date, today)
              : t('feed.dMinus', { n: due })}
          </span>
          {due === null && (
            <>
              {', '}
              <span>
                {t('feed.dPlus', { n: dayNumber(baby.birth_date, today) })}
              </span>
            </>
          )}
        </p>
        <p className="text-sm">
          {due === null
            ? t('babies.bornOn', { date: birth })
            : t('babies.dueDate', { date: birth })}
        </p>
        {next && <p className="text-sm">{formatNextAnniversary(t, next)}</p>}
      </div>
    </div>
  )
}

// 정사각 사진, 아래에 이름과 장수. 표지는 서버가 ready 우선으로 고름.
// 처리 중과 실패(그 개월에 ready 없음)는 blurhash 와 상태 표시.
function MonthCard({ babyId, month }: { babyId: string; month: AgeMonth }) {
  const { t } = useTranslation()
  const { cover } = month
  const label = ageMonthLabel(t, month.age_month)
  const count = t('babies.count', { count: month.count })
  return (
    <li>
      <Link
        to="/babies/$id/age/$age"
        params={{ id: babyId, age: ageParam(month.age_month) }}
        aria-label={`${label}, ${count}`}
        className="block rounded-xl"
      >
        <span
          className="relative block aspect-square overflow-hidden rounded-xl bg-muted"
          style={
            cover.dominant_color
              ? { backgroundColor: cover.dominant_color }
              : undefined
          }
        >
          {cover.blurhash && (
            <Blurhash
              hash={cover.blurhash}
              className="absolute inset-0 size-full"
            />
          )}
          {cover.status === 'ready' && (
            <img
              src={thumbUrl(cover.id)}
              alt=""
              loading="lazy"
              decoding="async"
              className="absolute inset-0 size-full object-cover"
            />
          )}
          {cover.status === 'processing' && (
            <span className="absolute top-1 right-1 rounded-full bg-black/50 p-1 text-white">
              <IconProgress
                role="img"
                aria-label={t('timeline.processing')}
                className="size-4 animate-spin motion-reduce:animate-none"
              />
            </span>
          )}
          {cover.status === 'failed' && (
            <IconWarning
              role="img"
              aria-label={t('timeline.failed')}
              className="absolute inset-0 m-auto size-6 text-muted-foreground"
            />
          )}
        </span>
        <span className="mt-1.5 block text-sm font-bold">{label}</span>
        <span className="block text-xs text-muted-foreground tabular-nums">
          {count}
        </span>
      </Link>
    </li>
  )
}

// "사진 30장, 영상 2개, 기록한 날 22일". 0 인 사진과 영상은 생략.
function summaryText(t: TFunction, stats: BabyStats): string {
  return [
    stats.photo_count > 0
      ? t('babies.summary.photos', { count: stats.photo_count })
      : null,
    stats.video_count > 0
      ? t('babies.summary.videos', { count: stats.video_count })
      : null,
    t('babies.summary.days', { count: stats.day_count }),
  ]
    .filter(Boolean)
    .join(', ')
}

function MonthAlbums({ id }: { id: string }) {
  const { t } = useTranslation()
  const stats = useBabyStats(id)
  return (
    <section aria-labelledby="age-albums" className="grid gap-3">
      <div>
        <h2
          id="age-albums"
          className="flex min-h-11 items-center text-lg font-bold"
        >
          {t('babies.albums')}
        </h2>
        {stats.data && stats.data.age_months.length > 0 && (
          <p className="text-xs text-muted-foreground tabular-nums">
            {summaryText(t, stats.data)}
          </p>
        )}
      </div>
      {stats.isPending && (
        <p className="text-sm text-muted-foreground">{t('common.loading')}</p>
      )}
      {stats.isError && (
        <div className="grid justify-items-start gap-3">
          <p className="text-sm">{errorMessage(t, stats.error)}</p>
          <Button variant="outline" onClick={() => void stats.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      )}
      {stats.data?.age_months.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('babies.noPhotos')}</p>
      )}
      {stats.data && stats.data.age_months.length > 0 && (
        <ul className="grid grid-cols-3 gap-x-2 gap-y-3.5">
          {stats.data.age_months.map((m) => (
            <MonthCard key={m.age_month} babyId={id} month={m} />
          ))}
        </ul>
      )}
    </section>
  )
}

// 아기 탭. 아이 바꾸기(둘 이상), 얼굴과 이름, 개월별 앨범, 성장, 마일스톤.
export function BabyProfilePage() {
  const { t } = useTranslation()
  const { id } = route.useParams()
  const { user } = useMe()
  const babies = useBabies()
  const baby = babies.data?.find((b) => b.id === id)

  useEffect(() => {
    if (baby) saveLastBaby(baby.id)
  }, [baby])

  if (babies.isError && !babies.data) {
    return (
      <div className="grid justify-items-start gap-3 py-4">
        <p className="text-sm">{errorMessage(t, babies.error)}</p>
        <Button variant="outline" onClick={() => void babies.refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    )
  }
  if (!babies.data) {
    return (
      <p className="py-4 text-sm text-muted-foreground">
        {t('common.loading')}
      </p>
    )
  }
  // 지운 아기·잘못된 주소 → 마지막 본 아기 또는 첫째(없으면 빈 화면).
  if (!baby) return <Navigate to="/babies" replace />

  return (
    <div className="mx-auto grid max-w-[640px] grid-cols-1 gap-7.5">
      <div className="grid grid-cols-1 gap-4">
        {babies.data.length > 1 && <BabySwitcher babies={babies.data} />}
        <div className="flex items-center gap-2">
          <ProfileHeader baby={baby} />
          {/* 아이콘 오른쪽 끝을 본문 끝에 맞춤. */}
          {hasRole(user, 'guardian') && (
            <div className="-mr-2.5 shrink-0">
              <BabyMenu baby={baby} count={babies.data.length} />
            </div>
          )}
        </div>
      </div>
      <MonthAlbums id={baby.id} />
      <GrowthSection key={baby.id} baby={baby} />
      <MilestoneSection baby={baby} />
    </div>
  )
}
