import { Link } from '@tanstack/react-router'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import IconBackup from '~icons/material-symbols/backup-outline-rounded'
import type { AssetSummary, AppNotification, User } from '@/api/types'
import { relativeTime } from '@/comments/relativeTime'
import { toSegments } from '@/comments/mentions'
import { josa } from '@/lib/josa'
import { cn } from '@/lib/utils'
import { milestoneLabel } from '@/milestones/labels'
import { Blurhash } from '@/timeline/Blurhash'
import { thumbUrl } from '@/timeline/media'
import { formatInZone } from '@/viewer/zoned'
import { notificationLink } from './links'

// 서버 100자 자르기로 끝에 남은 미완성 멘션 토큰.
const CUT_TOKEN = /<@[0-9a-f-]{0,36}$/

// 멘션 토큰 → `@현재 이름` 평문. 잘린 끝 토큰은 버림.
function plain(t: TFunction, body: string, users: User[]): string {
  return toSegments(
    body.replace(CUT_TOKEN, ''),
    users,
    t('comments.unknownUser'),
  )
    .map((s) => (s.kind === 'text' ? s.text : `@${s.name}`))
    .join('')
}

// 문장과 다음 줄에 보일 내용(댓글, 이야기, 마일스톤 이름).
function message(
  t: TFunction,
  n: AppNotification,
  meId: string | undefined,
  users: User[],
): { sentence: string; detail?: string } {
  const name = n.actor.display_name
  const who = { name, context: josa(name) }
  switch (n.kind) {
    case 'upload':
      // 영상 포함 1장도 "사진".
      return {
        sentence:
          n.count > 1
            ? t('notifications.uploadMany', { ...who, count: n.count })
            : t('notifications.uploadOne', who),
      }
    case 'comment':
      return {
        sentence: !n.asset
          ? t('notifications.commentStory', who)
          : n.asset.uploaded_by === meId
            ? t('notifications.commentMyPhoto', who)
            : t('notifications.commentPhoto', who),
        detail: plain(t, n.comment?.excerpt ?? '', users),
      }
    case 'mention':
      return {
        sentence: t('notifications.mention', who),
        // 이야기 본문 멘션은 댓글 없이 이야기 발췌.
        detail: plain(t, n.comment?.excerpt ?? n.story?.excerpt ?? '', users),
      }
    case 'story':
      return {
        sentence: t('notifications.story', who),
        detail: plain(t, n.story?.excerpt ?? '', users),
      }
    case 'milestone':
      return {
        sentence: t('notifications.milestone', who),
        detail: n.milestone ? milestoneLabel(t, n.milestone) : '',
      }
    case 'backup':
      // 같은 날 실패는 한 줄로 묶여 count 가 횟수.
      return {
        sentence:
          n.count > 1
            ? t('notifications.backupFailedMany', { count: n.count })
            : t('notifications.backupFailed'),
      }
  }
}

// 문장에서 처음 나오는 이름만 굵게.
function Sentence({ text, name }: { text: string; name: string }) {
  const at = name ? text.indexOf(name) : -1
  if (at < 0) return text
  return (
    <>
      {text.slice(0, at)}
      <b className="font-bold">{name}</b>
      {text.slice(at + name.length)}
    </>
  )
}

function Thumb({ a }: { a: AssetSummary }) {
  return (
    <span
      aria-hidden
      className="relative size-15 shrink-0 overflow-hidden rounded-xl bg-muted"
      style={a.dominant_color ? { backgroundColor: a.dominant_color } : {}}
    >
      {a.blurhash && (
        <Blurhash hash={a.blurhash} className="absolute inset-0 size-full" />
      )}
      {a.status === 'ready' && (
        <img
          src={thumbUrl(a.id)}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
        />
      )}
    </span>
  )
}

// 행동자 첫 글자(백업은 아이콘), 문장과 내용, 상대 시각, 대상 썸네일. 새 줄은 옅은 살구 바탕과 왼쪽 점.
export function NotificationRow({
  n,
  isNew,
  meId,
  users,
  now,
  timezone,
}: {
  n: AppNotification
  isNew: boolean
  meId: string | undefined
  users: User[]
  now: Date
  timezone: string
}) {
  const { t, i18n } = useTranslation()
  const link = notificationLink(n)
  const { sentence, detail } = message(t, n, meId, users)
  const thumb = n.asset ?? n.story?.cover ?? n.milestone?.cover ?? null
  const className = cn(
    'relative flex min-h-16 items-center gap-3 rounded-lg py-2 pr-2 pl-5',
    isNew && 'bg-accent-soft/60',
    link && 'hover:bg-accent',
  )
  const body = (
    <>
      {isNew && (
        <>
          <span
            aria-hidden
            className="absolute top-1/2 left-1.5 size-2 -translate-y-1/2 rounded-full bg-primary"
          />
          <span className="sr-only">{t('notifications.new')}</span>
        </>
      )}
      <span
        aria-hidden
        className="mt-0.5 inline-flex size-11.5 shrink-0 items-center justify-center self-start rounded-full bg-accent-soft text-base font-bold text-accent-ink"
      >
        {/* 백업은 행동자가 받는 소유자 자신이라 첫 글자 대신 아이콘. */}
        {n.kind === 'backup' ? (
          <IconBackup className="size-6" />
        ) : (
          (Array.from(n.actor.display_name)[0] ?? '?')
        )}
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        {/* 백업 문장에는 행동자 이름 없음. */}
        <span className="text-base">
          <Sentence
            text={sentence}
            name={n.kind === 'backup' ? '' : n.actor.display_name}
          />
        </span>
        {detail && (
          <span className="line-clamp-2 text-xs text-muted-foreground">
            {detail}
          </span>
        )}
        <time
          dateTime={n.updated_at}
          title={formatInZone(n.updated_at, timezone, i18n.language)}
          className="text-xs text-muted-foreground tabular-nums"
        >
          {relativeTime(n.updated_at, now, i18n.language, t)}
        </time>
      </span>
      {thumb && <Thumb a={thumb} />}
    </>
  )
  return (
    <li>
      {link ? (
        <Link {...link} data-new={isNew} className={className}>
          {body}
        </Link>
      ) : (
        <div data-new={isNew} className={className}>
          {body}
        </div>
      )}
    </li>
  )
}
