import { getRouteApi, Link } from '@tanstack/react-router'
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { Baby } from '@/api/types'
import { Avatar } from '@/babies/Avatar'
import { usePrimaryBaby } from '@/babies/usePrimaryBaby'
import { dayNumber, dueIn } from '@/lib/age'
import { NotificationBell } from '@/notifications/NotificationBell'
import { useToday } from '@/settings/useSettings'
import { useBabies } from '@/timeline/useBabies'
import { BabyChips } from './BabyChips'

const route = getRouteApi('/authed/shell/')

// 태어난 날 = D+1. 출산 전이면 D-남은 일수.
function DayBadge({
  id,
  birthDate,
  today,
}: {
  id: string
  birthDate: string
  today: string
}) {
  const { t } = useTranslation()
  const due = dueIn(birthDate, today)
  return (
    <span id={id} className="shrink-0 text-muted-foreground tabular-nums">
      {due === null
        ? t('feed.dPlus', { n: dayNumber(birthDate, today) })
        : t('feed.dMinus', { n: due })}
    </span>
  )
}

// 아기 화면 링크. 접근성 이름은 아기 이름, D+ 는 설명.
// 줄어들지 않고 머리글 폭 55% 까지. 남는 폭은 우리 집 이름(말줄임).
function BabyPill({ baby, today }: { baby: Baby; today: string }) {
  const badgeId = useId()
  return (
    <Link
      to="/babies/$id"
      params={{ id: baby.id }}
      aria-label={baby.name}
      aria-describedby={badgeId}
      className="flex h-11 max-w-[55%] shrink-0 items-center gap-1.5 rounded-full bg-muted pr-3.5 pl-[5px] text-xs"
    >
      <Avatar baby={baby} size={34} />
      <span className="min-w-0 truncate font-semibold">{baby.name}</span>
      <DayBadge id={badgeId} birthDate={baby.birth_date} today={today} />
    </Link>
  )
}

// 한 줄: 왼쪽 우리 집 이름, 오른쪽 아기 알약(칩으로 고른 아이, 아니면 대표 아기)과 알림 종.
// 아기 2명 이상이면 아래 칩 줄.
export function HomeHeader({ instanceName }: { instanceName?: string }) {
  const { baby } = route.useSearch()
  const babies = useBabies().data
  const primary = usePrimaryBaby()
  const today = useToday()
  const target = babies?.find((b) => b.id === baby) ?? primary
  return (
    <div className="px-4">
      <div className="flex h-17 items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <img
            src="/icon.svg"
            alt=""
            width={30}
            height={30}
            className="size-7.5 shrink-0 rounded-sm lg:hidden"
          />
          <p className="min-w-0 truncate text-lg font-bold">{instanceName}</p>
        </div>
        {target && <BabyPill baby={target} today={today} />}
        <NotificationBell />
      </div>
      {babies &&
        (babies.length >= 2 ||
          (baby && !babies.some((b) => b.id === baby))) && (
          <div className="pb-2">
            <BabyChips babies={babies} selected={baby} />
          </div>
        )}
    </div>
  )
}
