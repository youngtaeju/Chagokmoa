import IconMilestone from '~icons/material-symbols/celebration-outline-rounded'
import IconStory from '~icons/material-symbols/edit-note-rounded'
import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { DaySummary } from '@/api/types'
import { milestoneLabel } from '@/milestones/labels'
import { dayNumber } from '@/lib/age'
import { formatMonthDay } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { thumbUrl } from '@/timeline/media'
import { monthCells } from './month'

const weekdayFormats = new Map<string, Intl.DateTimeFormat>()

// 일요일부터 요일 이름. 2026-11-01 = 일요일.
function weekdays(lng: string): string[] {
  let f = weekdayFormats.get(lng)
  if (!f) {
    f = new Intl.DateTimeFormat(lng, { weekday: 'short', timeZone: 'UTC' })
    weekdayFormats.set(lng, f)
  }
  const fmt = f
  return Array.from({ length: 7 }, (_, i) =>
    fmt.format(new Date(Date.UTC(2026, 10, 1 + i))),
  )
}

// 사진 위 글자와 아이콘의 그늘. 밝은 사진 대비용.
const ON_PHOTO =
  'text-white [filter:drop-shadow(0_0_1px_rgb(0_0_0/0.9))_drop-shadow(0_0_2px_rgb(0_0_0/0.8))]'

const MARK_ICON = 'absolute right-1 bottom-1 size-4.5'

// 칸 하나. 사진 날 = 대표 사진, 사진 없이 기록만 = 옅은 강조 바탕.
// 오른쪽 아래 표시는 하나만. 마일스톤, 글(사진 없을 때), 10단위 일수 순서. 이름에는 모두 포함.
// 미래 날은 누를 수 없음. age: 기준 아기 생후 일수(출생 전, 기준 아기 없음은 undefined).
const DayCell = memo(function DayCell({
  date,
  day,
  age,
  showAge,
  today,
  selected,
  onSelect,
}: {
  date: string
  day: DaySummary | undefined
  age: number | undefined
  // 일수 표시 여부. 누구 일수인지 정해졌을 때만.
  showAge: boolean
  today: string
  selected: boolean
  onSelect: (date: string) => void
}) {
  const { t, i18n } = useTranslation()
  const future = date > today
  const photo = day?.preview[0]
  const label = [
    formatMonthDay(date, i18n.language),
    age !== undefined ? t('age.days', { days: age }) : null,
    day && day.photo_count > 0
      ? t('feed.photos', { count: day.photo_count })
      : null,
    day && day.video_count > 0
      ? t('feed.videos', { count: day.video_count })
      : null,
    day && day.stories.length > 0
      ? t('calendar.stories', { count: day.stories.length })
      : null,
    day && day.milestones.length > 0
      ? t('calendar.milestones', {
          names: day.milestones.map((m) => milestoneLabel(t, m)).join(', '),
        })
      : null,
  ]
    .filter((v) => v != null)
    .join(', ')

  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={selected}
      aria-current={date === today ? 'date' : undefined}
      disabled={future}
      onClick={() => {
        onSelect(date)
      }}
      // 고른 날 테두리와 포커스 선이 옆 칸에 덮이지 않게. 포커스가 고른 날보다 위.
      className={cn(
        'relative aspect-square min-w-0 rounded-lg text-xs tabular-nums focus-visible:z-2 aria-pressed:z-1',
        day && !photo && 'bg-accent-soft',
      )}
    >
      {photo && (
        <span
          aria-hidden
          className="absolute inset-0 overflow-hidden rounded-lg bg-muted"
          style={
            photo.dominant_color
              ? { backgroundColor: photo.dominant_color }
              : undefined
          }
        >
          {photo.status === 'ready' && (
            <img
              src={thumbUrl(photo.id)}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-full object-cover"
            />
          )}
        </span>
      )}
      <span
        aria-hidden
        className={cn(
          'absolute top-1 left-1.5 font-semibold',
          photo
            ? cn('font-extrabold', ON_PHOTO)
            : future && 'text-muted-foreground',
        )}
      >
        {Number(date.slice(8))}
      </span>
      {day && day.milestones.length > 0 ? (
        <IconMilestone
          aria-hidden
          data-testid="milestone-mark"
          className={cn(MARK_ICON, photo ? ON_PHOTO : 'text-accent-ink')}
        />
      ) : day && !photo && day.stories.length > 0 ? (
        <IconStory
          aria-hidden
          data-testid="story-mark"
          className={cn(MARK_ICON, 'text-accent-ink')}
        />
      ) : (
        showAge &&
        age !== undefined &&
        age % 10 === 0 && (
          <span
            aria-hidden
            data-testid="day-mark"
            className={cn(
              // 좁은 화면(칸 42px)에서도 네 자리 일수가 칸 안에.
              'absolute right-1 bottom-1 text-[12px] leading-none font-bold whitespace-nowrap proportional-nums max-[359px]:right-0.5 max-[359px]:tracking-tighter',
              photo
                ? ON_PHOTO
                : future
                  ? 'text-muted-foreground'
                  : 'text-accent-ink',
            )}
          >
            {t('calendar.dayMark', { n: age })}
          </span>
        )
      )}
      {date === today && (
        <span
          aria-hidden
          className={cn(
            'absolute ring-2 ring-accent-ink ring-inset',
            selected
              ? 'inset-px rounded-[calc(var(--radius)-1px)]'
              : 'inset-0 rounded-lg',
          )}
        />
      )}
      {selected && (
        <span
          aria-hidden
          className="absolute -inset-0.5 rounded-[calc(var(--radius)+2px)] ring-3 ring-foreground ring-inset"
        />
      )}
    </button>
  )
})

// 일요일 시작 7열. 앞 빈칸은 빈 자리. birthDate: 일수 기준 아기 생일. showAge: 칸에 10단위 일수 표시.
export function MonthGrid({
  month,
  label,
  days,
  today,
  birthDate,
  showAge,
  selected,
  onSelect,
}: {
  month: string
  label: string
  days: Map<string, DaySummary>
  today: string
  birthDate?: string
  showAge: boolean
  selected: string | undefined
  onSelect: (date: string) => void
}) {
  const { t, i18n } = useTranslation()
  const cells = useMemo(() => monthCells(month), [month])
  return (
    <div>
      <div
        aria-hidden
        className="grid grid-cols-7 gap-[3px] pb-1 text-center text-xs text-muted-foreground"
      >
        {weekdays(i18n.language).map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div
        role="group"
        aria-label={t('calendar.dates', { month: label })}
        className="grid grid-cols-7 gap-[3px]"
      >
        {cells.map((date, i) => {
          if (!date) return <span key={`lead-${String(i)}`} />
          const n = birthDate ? dayNumber(birthDate, date) : 0
          return (
            <DayCell
              key={date}
              date={date}
              day={days.get(date)}
              age={n >= 1 ? n : undefined}
              showAge={showAge}
              today={today}
              selected={date === selected}
              onSelect={onSelect}
            />
          )
        })}
      </div>
    </div>
  )
}
