import { Link } from '@tanstack/react-router'
import { memo, useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { Baby, DaySummary, User } from '@/api/types'
import { addDays, formatMonthDay } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { StoryBlock } from '@/stories/StoryBlock'
import {
  AgeLine,
  ageParts,
  MilestoneLine,
  MilestoneNames,
  milestonesText,
  ReactionCounts,
  uploaderNames,
  uploaderText,
} from './dayMeta'
import { Mosaic } from './Mosaic'

// 날짜(오늘, 어제, 월 일)와 나이, 마일스톤, 모자이크, 올린 사람과 개수 줄, 이야기.
// 사진 없는 날은 머리글 + 이야기, 마일스톤만 있으면 머리글 + 한 줄.
// today: 인스턴스 시간대 오늘(YYYY-MM-DD).
export const DayCard = memo(function DayCard({
  day,
  label: givenLabel,
  babies,
  users,
  baby,
  today,
  timezone,
}: {
  day: DaySummary
  // 날짜 글자 직접 지정. 없으면 오늘, 어제, 월 일.
  label?: string
  babies: Baby[]
  users: User[] | undefined
  baby: string | undefined
  today: string
  timezone: string | undefined
}) {
  const { t, i18n } = useTranslation()
  const headingId = useId()
  const label =
    givenLabel ??
    (day.date === today
      ? t('feed.today')
      : day.date === addDays(today, -1)
        ? t('feed.yesterday')
        : formatMonthDay(day.date, i18n.language))
  const ages = ageParts(t, day, babies, baby)
  const milestones = milestonesText(t, day.milestones, babies, baby)
  const hasMedia = day.photo_count + day.video_count > 0
  const names = uploaderNames(users, day.uploader_ids)
  const meta = [
    uploaderText(t, names),
    day.photo_count > 0 ? t('feed.photos', { count: day.photo_count }) : null,
    day.video_count > 0 ? t('feed.videos', { count: day.video_count }) : null,
  ]
    .filter((v) => v != null)
    .join(', ')
  const dayLink = {
    to: '/days/$date',
    params: { date: day.date },
    search: { baby },
  } as const

  return (
    <article aria-labelledby={headingId}>
      {/* 나이가 길면 다음 줄로. 이름이 붙으면 작게. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-xl font-extrabold tabular-nums">
          <Link
            {...dayLink}
            id={headingId}
            className="inline-flex min-h-11 min-w-11 items-center"
          >
            {label}
          </Link>
        </h3>
        <AgeLine
          parts={ages}
          className={cn(
            'font-semibold',
            !baby && babies.length > 1 && 'text-xs',
          )}
        />
      </div>
      <MilestoneNames text={milestones} />
      {hasMedia && (
        <>
          <div className="-mx-4 mt-3 sm:mx-0">
            <Mosaic day={day} label={label} baby={baby} timezone={timezone} />
          </div>
          <Link
            {...dayLink}
            className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 py-1.5 text-xs text-muted-foreground tabular-nums"
          >
            <span className="min-w-0">{meta}</span>
            <ReactionCounts
              likes={day.like_count}
              comments={day.comment_count}
            />
          </Link>
        </>
      )}
      {day.stories.length > 0 ? (
        <div className={cn('grid gap-3', !hasMedia && 'pt-3')}>
          {day.stories.map((story) => (
            <StoryBlock key={story.id} story={story} compact />
          ))}
        </div>
      ) : (
        !hasMedia && <MilestoneLine day={day} users={users} />
      )}
    </article>
  )
})
