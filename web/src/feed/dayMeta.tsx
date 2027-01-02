import type { TFunction } from 'i18next'
import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import IconMilestone from '~icons/material-symbols/celebration-outline-rounded'
import type { Baby, DaySummary, MilestoneSummary, User } from '@/api/types'
import { formatAgeLine, formatSpecialDay, specialDay } from '@/lib/age'
import { josa } from '@/lib/josa'
import { milestoneLabel } from '@/milestones/labels'

export function uploaderText(t: TFunction, names: string[]): string | null {
  const [first, second] = names
  if (!first) return null
  if (names.length >= 3) {
    return t('feed.uploadedByMany', { name: first, count: names.length - 1 })
  }
  if (!second) {
    return t('feed.uploadedBy', { name: first, context: josa(first) })
  }
  return t('feed.uploadedBy', {
    name: t('feed.pair', { a: first, b: second }),
    context: josa(second),
  })
}

// 마일스톤만 있는 날의 한 줄. 기록한 사람.
export function recordedByText(t: TFunction, name: string): string {
  return t('feed.recordedBy', { name, context: josa(name) })
}

// 앞 두 이름, 그 밖은 "외 N". 없으면 null. 여러 아기 중 누구 것인지 이름 표시(나이 줄과 같은 규칙).
export function milestonesText(
  t: TFunction,
  milestones: Pick<
    MilestoneSummary,
    'baby_id' | 'preset_key' | 'custom_label'
  >[],
  babies: Baby[] = [],
  filter?: string,
): string | null {
  if (milestones.length === 0) return null
  const named = !filter && babies.length > 1
  const names = milestones
    .slice(0, 2)
    .map((m) => {
      const baby = named && babies.find((b) => b.id === m.baby_id)
      const label = milestoneLabel(t, m)
      return baby ? `${baby.name} ${label}` : label
    })
    .join(', ')
  return milestones.length > 2
    ? t('feed.milestonesMore', { names, count: milestones.length - 2 })
    : names
}

// 날짜 아래 마일스톤 줄. oneLine: 한 줄 말줄임(고정 머리글).
export function MilestoneNames({
  text,
  oneLine = false,
}: {
  text: string | null
  oneLine?: boolean
}) {
  if (!text) return null
  return (
    <p className="flex items-start gap-1.5 text-base font-semibold">
      <IconMilestone aria-hidden className="mt-0.5 size-5.5 shrink-0" />
      <span className={oneLine ? 'truncate' : 'min-w-0'}>{text}</span>
    </p>
  )
}

export type AgePart = { text: string; special: boolean }

// 필터 아기, 아기가 1명이면 그 아기, 아니면 그날 태그된 아기 전부(아기 순서).
// 특별한 날은 나이 대신 배지.
export function ageParts(
  t: TFunction,
  day: Pick<DaySummary, 'date' | 'baby_ids'>,
  babies: Baby[],
  filter: string | undefined,
): AgePart[] {
  const targets = filter
    ? babies.filter((b) => b.id === filter)
    : babies.length === 1
      ? babies
      : babies.filter((b) => day.baby_ids.includes(b.id))
  // 여러 아기 중 누구 나이인지 이름 표시.
  const named = !filter && babies.length > 1
  return targets.flatMap((b) => {
    const special = specialDay(b.birth_date, day.date)
    const text = special
      ? formatSpecialDay(t, special)
      : formatAgeLine(t, b.birth_date, day.date)
    if (!text) return []
    return [{ text: named ? `${b.name} ${text}` : text, special: !!special }]
  })
}

// 멤버 목록 순서. 모르는 사용자(삭제 등)는 생략.
export function uploaderNames(
  users: User[] | undefined,
  ids: string[],
): string[] {
  return (users ?? [])
    .filter((u) => ids.includes(u.id))
    .map((u) => u.display_name)
}

// 나이 줄. 특별한 날은 배지. suffix 는 같은 줄 뒤에 이어 붙임. 둘 다 비면 그리지 않음.
export function AgeLine({
  parts,
  suffix,
  className = 'text-xs text-muted-foreground',
}: {
  parts: AgePart[]
  suffix?: string
  className?: string
}) {
  if (parts.length === 0 && !suffix) return null
  // 배지 뒤에는 쉼표 없이 띄어쓰기만.
  const separator = (before: AgePart | undefined) =>
    before && (before.special ? ' ' : ', ')
  return (
    <p className={`${className} tabular-nums`}>
      {parts.map((a, i) => (
        <Fragment key={a.text}>
          {separator(parts[i - 1])}
          {a.special ? (
            <span className="rounded-full bg-accent-soft px-2 py-0.5 font-semibold text-accent-ink">
              {a.text}
            </span>
          ) : (
            a.text
          )}
        </Fragment>
      ))}
      {suffix && (
        <>
          {separator(parts.at(-1))}
          {suffix}
        </>
      )}
    </p>
  )
}

// 좋아요와 댓글 합계 글자(읽기 전용). 0 인 항목은 생략, 둘 다 0 이면 그리지 않음.
export function ReactionCounts({
  likes,
  comments,
}: {
  likes: number
  comments: number
}) {
  const { t } = useTranslation()
  if (likes === 0 && comments === 0) return null
  return (
    <span className="flex shrink-0 gap-3 text-xs font-semibold text-foreground tabular-nums">
      {likes > 0 && <span>{t('feed.likes', { count: likes })}</span>}
      {comments > 0 && <span>{t('feed.comments', { count: comments })}</span>}
    </span>
  )
}

// 마일스톤만 있는 날 머리글 아래 한 줄. 첫 마일스톤의 메모, 없으면 기록한 사람.
export function MilestoneLine({
  day,
  users,
}: {
  day: Pick<DaySummary, 'milestones'>
  users: User[] | undefined
}) {
  const { t } = useTranslation()
  const [first] = day.milestones
  if (!first) return null
  const name = users?.find((u) => u.id === first.created_by)?.display_name
  const text = first.note ?? (name ? recordedByText(t, name) : null)
  if (!text) return null
  return (
    <p className="pb-2 text-xs wrap-anywhere text-muted-foreground">{text}</p>
  )
}
