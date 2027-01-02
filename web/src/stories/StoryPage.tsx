import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useRouter } from '@tanstack/react-router'
import IconBack from '~icons/material-symbols/arrow-back-rounded'
import IconMore from '~icons/material-symbols/more-vert-rounded'
import { DropdownMenu } from 'radix-ui'
import { useId, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { api, call } from '@/api/client'
import { ApiError } from '@/api/errors'
import type { Story } from '@/api/types'
import { hasRole, useMe } from '@/auth/session'
import { CommentSheet, CommentThread } from '@/comments/Comments'
import { ActionBar } from '@/components/ActionBar'
import { FormError } from '@/components/Field'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { AgeLine, ageParts } from '@/feed/dayMeta'
import { errorMessage } from '@/i18n'
import { formatDay, formatDayWithYear } from '@/lib/dates'
import { leaveScreen, useSheetEntry } from '@/lib/sheetEntry'
import { useMediaQuery, WIDE } from '@/lib/useMediaQuery'
import { cn } from '@/lib/utils'
import { useUsers } from '@/members/useUsers'
import { LikersSheet } from '@/reactions/LikersSheet'
import {
  ReactionButtons,
  type CommentButton,
} from '@/reactions/ReactionButtons'
import { useToggleLike } from '@/reactions/useReactions'
import { useSettings, useToday } from '@/settings/useSettings'
import { Tile } from '@/timeline/Tile'
import { useBabies } from '@/timeline/useBabies'
import { MentionText } from './StoryBlock'
import { storyKey, storyQuery } from './useStory'

const route = getRouteApi('/authed/shell/stories/$id')

const MENU_ITEM =
  'flex min-h-11 cursor-default items-center gap-3 rounded-lg px-3 text-sm outline-none select-none data-[highlighted]:bg-accent'

// 처리 중 사진이 있으면 끝날 때까지 상세 재조회.
const POLL_MS = 5000

// 누른 가족 보기는 모두(좋아요 1명 이상), 고치기는 작성자(보호자 이상), 지우기는 작성자 또는 보호자 이상.
function StoryMenu({ story }: { story: Story }) {
  const { t } = useTranslation()
  const { user } = useMe()
  const router = useRouter()
  const qc = useQueryClient()
  const [deleting, setDeleting] = useState(false)
  const [likersOpen, setLikersOpen] = useState(false)
  // 메뉴에서 연 시트, 대화상자를 닫은 뒤 포커스 복귀 대상.
  const trigger = useRef<HTMLButtonElement>(null)
  function focusTrigger(e: Event) {
    e.preventDefault()
    trigger.current?.focus()
  }
  const mine = user?.id === story.author_id
  const canEdit = mine && hasRole(user, 'guardian')
  const canDelete = mine || hasRole(user, 'guardian')

  const remove = useMutation({
    mutationFn: () =>
      call(
        api.DELETE('/api/stories/{id}', {
          params: { path: { id: story.id } },
        }),
      ),
    onSuccess: () => {
      setDeleting(false)
      void qc.invalidateQueries({ queryKey: ['days'] })
      toast(t('stories.deleted'))
      // 다시 열면 캐시 대신 서버 응답(404). 화면을 떠난 뒤 제거(남은 화면의 재조회 404 깜박임 방지).
      const unsubscribe = router.subscribe('onRendered', () => {
        unsubscribe()
        qc.removeQueries({ queryKey: storyKey(story.id) })
      })
      if (!leaveScreen(router.history)) {
        void router.navigate({ to: '/', replace: true })
      }
    },
  })

  // 누른 가족을 보는 중에 좋아요가 0 이 되어도 닫을 때까지 유지.
  if (!canDelete && story.like_count === 0 && !likersOpen) return null
  return (
    <>
      {/* 메뉴에서 시트, 대화상자를 여니 비모달. */}
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger asChild>
          <Button
            ref={trigger}
            variant="ghost"
            size="icon"
            aria-label={t('stories.menu')}
          >
            <IconMore aria-hidden className="size-6" />
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={4}
            className="z-50 min-w-40 rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg"
          >
            {story.like_count > 0 && (
              <DropdownMenu.Item
                className={MENU_ITEM}
                onSelect={() => {
                  setLikersOpen(true)
                }}
              >
                {t('reactions.likersTitle')}
              </DropdownMenu.Item>
            )}
            {canEdit && (
              <DropdownMenu.Item
                className={MENU_ITEM}
                onSelect={() => {
                  void router.navigate({
                    to: '/stories/$id/edit',
                    params: { id: story.id },
                  })
                }}
              >
                {t('stories.edit')}
              </DropdownMenu.Item>
            )}
            {canDelete && (
              <DropdownMenu.Item
                className={cn(MENU_ITEM, 'text-destructive')}
                onSelect={() => {
                  remove.reset()
                  setDeleting(true)
                }}
              >
                {t('stories.delete')}
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <LikersSheet
        target={{ kind: 'story', id: story.id }}
        open={likersOpen}
        onOpenChange={setLikersOpen}
        onCloseAutoFocus={focusTrigger}
      />
      <Dialog open={deleting} onOpenChange={setDeleting}>
        <DialogContent onCloseAutoFocus={focusTrigger}>
          <DialogHeader>
            <DialogTitle>{t('stories.deleteTitle')}</DialogTitle>
            <DialogDescription>
              {t('stories.deleteDescription')}
            </DialogDescription>
          </DialogHeader>
          <FormError error={remove.error} />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setDeleting(false)
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => {
                remove.mutate()
              }}
            >
              {t('stories.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

// 담는 줄은 호출 측.
// comments: 휴대폰 댓글 시트. 데스크톱은 아래에 펼친 댓글이 있어 없음.
function Reactions({
  story,
  comments,
  commentsRef,
}: {
  story: Story
  comments?: Omit<CommentButton, 'count'>
  commentsRef?: RefObject<HTMLButtonElement | null>
}) {
  const like = useToggleLike({ kind: 'story', id: story.id })
  return (
    <ReactionButtons
      tone="page"
      liked={story.liked}
      likeCount={story.like_count}
      onLike={() => {
        like.mutate(!story.liked)
      }}
      {...(comments && {
        comments: { count: story.comment_count, ...comments },
      })}
      commentsRef={commentsRef}
    />
  )
}

// 데스크톱 오른쪽 댓글 패널. 사진 화면 패널과 같은 폭. 이야기를 받는 동안은 자리만.
function StoryPanel({
  story,
  reveal,
  onRevealed,
}: {
  story: Story | undefined
  reveal: boolean
  onRevealed: () => void
}) {
  const { t } = useTranslation()
  const headingId = useId()
  return (
    <aside
      data-comment-panel
      aria-labelledby={story && headingId}
      className="flex w-[360px] shrink-0 flex-col border-l border-border"
    >
      {story && (
        <>
          <h2
            id={headingId}
            className="flex h-14 shrink-0 items-center px-4 text-base font-bold tabular-nums"
          >
            {t('comments.title', { count: story.comment_count })}
          </h2>
          <CommentThread
            key={story.id}
            target={{ kind: 'story', id: story.id }}
            actions={
              <div className="shrink-0 border-t border-border px-4 py-2">
                <Reactions key={story.id} story={story} />
              </div>
            }
            reveal={reveal}
            onRevealed={onRevealed}
          />
        </>
      )}
    </aside>
  )
}

// /stories/$id. 날짜와 나이, 쓴 사람, 본문 전체, 사진 격자, 좋아요, 댓글(휴대폰은 아래 고정 줄과 시트, 데스크톱은 오른쪽 패널).
export function StoryPage() {
  const { t, i18n } = useTranslation()
  const { id } = route.useParams()
  const { panel } = route.useSearch()
  const wide = useMediaQuery(WIDE)
  const router = useRouter()
  const undoSheet = useSheetEntry(panel === 'comments')
  const commentsRef = useRef<HTMLButtonElement>(null)
  const today = useToday()
  const timezone = useSettings()?.timezone
  const babies = useBabies().data
  const users = useUsers().data?.users ?? []
  const story = useQuery({
    ...storyQuery(id),
    refetchInterval: (q) =>
      !q.state.error &&
      q.state.data?.assets.some((a) => a.status === 'processing')
        ? POLL_MS
        : false,
  })
  // 시트 열림은 주소 기준. 보고 있는 이야기의 댓글 알림을 눌러도 열림.
  // 휴대폰에서 열 때만 방문 기록 추가. 뒤로 가기는 시트만 닫음.
  function setPanel(open: boolean) {
    if (!open && undoSheet()) return
    const push = open && !wide && !router.history.location.state.sheet
    void router.navigate({
      to: '/stories/$id',
      params: { id },
      search: open ? { panel: 'comments' } : {},
      resetScroll: false,
      ...(push ? { state: { sheet: true } } : { replace: true, state: true }),
    })
  }
  // 다른 곳에서 지워진 이야기. 이전 응답이 남아 있어도 찾을 수 없음으로.
  const missing = story.error instanceof ApiError && story.error.status === 404
  const s = missing ? undefined : story.data

  const title = s
    ? s.entry_date.slice(0, 4) === today.slice(0, 4)
      ? formatDay(s.entry_date, i18n.language)
      : formatDayWithYear(s.entry_date, i18n.language)
    : t('stories.title')

  let content
  if (s) {
    const author =
      users.find((u) => u.id === s.author_id)?.display_name ??
      t('comments.unknownUser')
    const ages = babies
      ? ageParts(
          t,
          { date: s.entry_date, baby_ids: s.baby_ids },
          babies,
          undefined,
        )
      : []
    content = (
      <>
        <div className="grid gap-1">
          <AgeLine parts={ages} />
          <p className="flex flex-wrap gap-x-2 text-xs wrap-anywhere text-muted-foreground">
            <span className="font-semibold text-foreground">{author}</span>
            {s.edited_at && <span>{t('comments.edited')}</span>}
          </p>
        </div>
        <p className="text-sm leading-normal wrap-anywhere whitespace-pre-wrap">
          <MentionText body={s.body} users={users} />
        </p>
        {s.assets.length > 0 && (
          <ul
            aria-label={t('stories.photoGrid')}
            className="-mx-4 grid grid-cols-3 gap-[3px] sm:mx-0 sm:grid-cols-4"
          >
            {s.assets.map((a) => (
              <li key={a.id}>
                <Tile item={a} from="story" of={s.id} timezone={timezone} />
              </li>
            ))}
          </ul>
        )}
        {!wide && (
          <>
            <ActionBar className="px-4">
              <Reactions
                key={s.id}
                story={s}
                commentsRef={commentsRef}
                comments={{
                  open: panel === 'comments',
                  sheet: true,
                  onOpen: () => {
                    setPanel(true)
                  },
                }}
              />
            </ActionBar>
            <CommentSheet
              key={`comments-${s.id}`}
              target={{ kind: 'story', id: s.id }}
              open={panel === 'comments'}
              onOpenChange={setPanel}
              opener={commentsRef}
              count={s.comment_count}
              likeCount={s.like_count}
            />
          </>
        )}
      </>
    )
  } else if (story.isError) {
    content = (
      <div className="grid justify-items-start gap-3 py-4">
        <p className="text-sm">{errorMessage(t, story.error)}</p>
        {missing ? (
          <Button asChild>
            <Link to="/">{t('day.home')}</Link>
          </Button>
        ) : (
          <Button variant="outline" onClick={() => void story.refetch()}>
            {t('common.retry')}
          </Button>
        )}
      </div>
    )
  } else {
    content = (
      <p className="py-4 text-sm text-muted-foreground">
        {t('common.loading')}
      </p>
    )
  }

  const page = (
    // 키보드로 위로 이동할 때 포커스가 머리글(56px) 뒤에 숨지 않게. 늘 보이는 머리글 안은 제외.
    <div className="-mt-4 grid gap-4 lg:mx-auto lg:mt-0 lg:max-w-[672px] lg:px-4 lg:pb-8 [&_:is(a,button):not(header_*)]:scroll-mt-16">
      <header className="sticky top-0 z-10 -mx-4 flex min-h-14 items-center gap-1 bg-background px-2 py-1">
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('stories.back')}
          onClick={() => {
            if (!leaveScreen(router.history)) {
              void router.navigate({ to: '/', replace: true })
            }
          }}
        >
          <IconBack aria-hidden className="size-6" />
        </Button>
        <h1 className="min-w-0 flex-1 truncate text-lg font-bold tabular-nums">
          {title}
        </h1>
        {s && <StoryMenu key={s.id} story={s} />}
      </header>
      {content}
    </div>
  )
  if (!wide) return page
  return (
    // 창 대신 두 칸이 따로 스크롤. 높이는 셸이 창에 맞춤. id 는 사진을 보고 돌아올 때 위치 복원용(이야기마다 따로).
    <div className="flex h-full">
      <div
        key={id}
        data-scroll-restoration-id={`story-${id}`}
        className="min-w-0 flex-1 overflow-y-auto"
      >
        {page}
      </div>
      {(s ?? !story.isError) && (
        <StoryPanel
          story={s}
          reveal={panel === 'comments'}
          onRevealed={() => {
            // 다른 화면으로 이동하는 중이면 그 이동을 되돌리지 않게.
            if (router.latestLocation.pathname === `/stories/${id}`)
              setPanel(false)
          }}
        />
      )}
    </div>
  )
}
