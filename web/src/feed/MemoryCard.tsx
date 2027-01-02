import { Link } from '@tanstack/react-router'
import IconClose from '~icons/material-symbols/close-rounded'
import IconStory from '~icons/material-symbols/edit-note-rounded'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDate } from '@/lib/dates'
import { useUsers } from '@/members/useUsers'
import { useToday } from '@/settings/useSettings'
import { MentionText } from '@/stories/StoryBlock'
import { thumbUrl } from '@/timeline/media'
import { useMemory } from './useMemory'

const DISMISSED_KEY = 'cgm.memory.dismissed'

// 숨긴 날짜(기기 저장). 저장소 접근 실패는 없는 것으로.
function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISSED_KEY)
  } catch {
    return null
  }
}

function writeDismissed(date: string): void {
  try {
    localStorage.setItem(DISMISSED_KEY, date)
  } catch {
    // 저장 실패 시 화면 떠날 때까지만 숨김(상태).
  }
}

// 홈 맨 위 오늘의 추억 한 줄. 작은 사진, 제목, 날짜와 장수. 사진 없는 날은 글 아이콘과 이야기 첫 줄.
// 추억 없음, 조회 실패는 자리 없음. ✕ 는 오늘 하루 숨김.
export function MemoryCard({ baby }: { baby: string | undefined }) {
  const { t, i18n } = useTranslation()
  const today = useToday()
  const memory = useMemory(baby).data
  const users = useUsers().data?.users ?? []
  const [dismissed, setDismissed] = useState(readDismissed)
  if (!memory || dismissed === today) return null

  const { day } = memory
  const first = day.preview[0]
  const cover = first?.status === 'ready' ? first : undefined
  const title = t(`memory.${memory.kind}`, { count: memory.n })
  const meta = [
    formatDate(day.date, i18n.language),
    day.photo_count > 0 ? t('feed.photos', { count: day.photo_count }) : null,
    day.video_count > 0 ? t('feed.videos', { count: day.video_count }) : null,
  ]
    .filter((v) => v != null)
    .join(', ')
  const story = first ? undefined : day.stories[0]?.body.split('\n')[0]

  return (
    <section className="flex items-center rounded-2xl bg-muted p-2.5">
      <Link
        to="/days/$date"
        params={{ date: day.date }}
        search={{ baby }}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg"
      >
        {/* 처리 중, 실패 사진은 이미지 없이 옅은 면. */}
        <span className="grid size-15 shrink-0 place-items-center overflow-hidden rounded-lg bg-accent-soft text-accent-ink">
          {cover ? (
            <img
              src={thumbUrl(cover.id)}
              alt=""
              className="size-full object-cover"
            />
          ) : (
            !first && <IconStory aria-hidden className="size-7" />
          )}
        </span>
        <span className="grid min-w-0">
          <span className="font-bold">{title}</span>
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {story ? <MentionText body={story} users={users} /> : meta}
          </span>
        </span>
      </Link>
      <button
        type="button"
        aria-label={t('memory.dismiss')}
        onClick={() => {
          setDismissed(today)
          writeDismissed(today)
        }}
        className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground"
      >
        <IconClose aria-hidden className="size-5.5" />
      </button>
    </section>
  )
}
