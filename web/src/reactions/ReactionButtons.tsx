import IconComment from '~icons/material-symbols/chat-bubble-outline-rounded'
import IconLike from '~icons/material-symbols/favorite-outline-rounded'
import IconLiked from '~icons/material-symbols/favorite-rounded'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useBrowserOnline } from '@/pwa/OfflineBanner'

// 글자가 길면(영어, 큰 수) 그만큼 넓어지게 min-width 는 기본값 유지.
const BUTTON =
  "flex-1 rounded-full text-base font-bold tabular-nums has-[>svg]:px-2 [&_svg:not([class*='size-'])]:size-6"

// sheet: 누르면 시트. 데스크톱 사진 화면은 옆 패널이라 false.
export interface CommentButton {
  count: number
  open: boolean
  onOpen: () => void
  sheet?: boolean
}

// 사진 화면과 이야기의 좋아요, 댓글. 보이는 글자가 곧 이름이고 0 이면 숫자 없음.
// tone: dark 는 사진 위 막대(높이는 막대가 정함), page 는 앱 바탕.
// comments: 이야기의 데스크톱 패널은 댓글이 늘 펼쳐져 있어 없음. commentsRef: 댓글 시트를 닫은 뒤 포커스 복귀 대상.
export function ReactionButtons({
  liked,
  likeCount,
  onLike,
  comments,
  commentsRef,
  tone,
}: {
  liked: boolean
  likeCount: number
  onLike: () => void
  comments?: CommentButton
  commentsRef?: RefObject<HTMLButtonElement | null>
  tone: 'dark' | 'page'
}) {
  const { t } = useTranslation()
  const online = useBrowserOnline()
  const button = cn(
    BUTTON,
    tone === 'dark'
      ? 'h-full bg-white/14 text-white hover:bg-white/20'
      : 'h-12',
  )
  return (
    <div className="mx-auto flex h-full w-full max-w-160 items-center gap-2.5">
      {/* 오프라인이면 포커스는 유지하고 동작만 막음. */}
      <Button
        variant="secondary"
        className={cn(
          button,
          'aria-disabled:opacity-50',
          tone === 'dark' &&
            liked &&
            'bg-white text-like [--like:var(--like-on-white)] hover:bg-white/90',
        )}
        aria-pressed={liked}
        aria-disabled={!online}
        onClick={online ? onLike : undefined}
      >
        {liked ? (
          <IconLiked aria-hidden className="text-like" />
        ) : (
          <IconLike aria-hidden />
        )}
        {withCount(t('reactions.like'), likeCount)}
      </Button>
      {comments && (
        <Button
          ref={commentsRef}
          variant="secondary"
          className={button}
          aria-haspopup={comments.sheet ? 'dialog' : undefined}
          aria-pressed={comments.open}
          onClick={comments.onOpen}
        >
          <IconComment aria-hidden />
          {withCount(t('comments.label'), comments.count)}
        </Button>
      )}
    </div>
  )
}

function withCount(label: string, count: number): string {
  return count > 0 ? `${label} ${String(count)}` : label
}
