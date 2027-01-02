import IconClose from '~icons/material-symbols/close-rounded'
import IconMore from '~icons/material-symbols/more-vert-rounded'
import IconZoomIn from '~icons/material-symbols/zoom-in-rounded'
import IconZoomOut from '~icons/material-symbols/zoom-out-rounded'
import { DropdownMenu } from 'radix-ui'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { FormError } from '@/components/Field'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { useBrowserOnline } from '@/pwa/OfflineBanner'
import {
  ReactionButtons,
  type CommentButton,
} from '@/reactions/ReactionButtons'

// 사진 위에 겹치는 막대. 밝은 사진 위에서도 흰 글자 대비 유지(검정 70%).
const BAR =
  'absolute inset-x-0 z-10 bg-black/70 px-2 transition-opacity duration-200'

const MENU_ITEM =
  'flex min-h-11 cursor-default items-center gap-3 rounded-lg px-3 text-sm outline-none select-none data-[disabled]:opacity-50 data-[highlighted]:bg-accent'

// 위: 닫기 / 시각, 나이 / 확대(데스크톱), 더 보기. 아래: 좋아요, 댓글. 나머지 동작은 모두 더 보기.
// 숨김 중엔 inert 로 포커스, 클릭 제외.
export function ViewerBars({
  visible,
  title,
  age,
  onClose,
  zoom,
  download,
  info,
  albums,
  frames,
  onEditTakenAt,
  trash,
  reactions,
  loading,
  moreRef,
  commentsRef,
  onCloseAutoFocus,
}: {
  visible: boolean
  title: string | null
  age: string
  onClose: () => void
  zoom: { zoomed: boolean; onToggle: () => void } | null
  download: { href: string; filename: string | undefined }
  info: { open: boolean; onToggle: () => void } | null
  // 앨범에 담기. 표지 지정, 빼기는 앨범에서 연 뷰어만. removing: 빼기 요청 중(다시 누름 방지).
  albums: {
    onAdd: () => void
    onSetCover: (() => void) | null
    onRemove: (() => void) | null
    removing: boolean
  } | null
  // 액자에서 제외, 다시 보이기. pending: 요청 중(다시 누름 방지).
  frames: { excluded: boolean; pending: boolean; onToggle: () => void } | null
  onEditTakenAt: (() => void) | null
  trash: {
    open: boolean
    onOpenChange: (open: boolean) => void
    onConfirm: () => void
    pending: boolean
    error: unknown
  } | null
  reactions: {
    liked: boolean
    likeCount: number
    favorited: boolean
    onLike: () => void
    onLikers: () => void
    onFavorite: () => void
    comments: CommentButton
  } | null
  // 상세 도착 전. 넘길 때 아래 막대가 깜박이지 않게 자리 유지.
  loading: boolean
  // 메뉴에서 연 시트, 댓글 시트를 닫은 뒤 포커스 복귀 대상.
  moreRef: RefObject<HTMLButtonElement | null>
  commentsRef: RefObject<HTMLButtonElement | null>
  onCloseAutoFocus: (e: Event) => void
}) {
  const { t } = useTranslation()
  const online = useBrowserOnline()
  const hidden = !visible && 'opacity-0'

  return (
    <>
      <div
        inert={!visible}
        className={cn(
          BAR,
          'top-0 grid grid-cols-[1fr_auto_1fr] items-center gap-2 pt-[env(safe-area-inset-top)]',
          hidden,
        )}
      >
        <div className="flex h-14 items-center">
          {/* 진입 시 포커스를 뷰어 안으로. */}
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('common.close')}
            onClick={onClose}
            autoFocus
          >
            <IconClose className="size-6" />
          </Button>
        </div>
        <div className="min-w-0 text-center tabular-nums">
          {title && <p className="truncate text-sm font-semibold">{title}</p>}
          {age && <p className="truncate text-xs text-white/80">{age}</p>}
        </div>
        <div className="flex items-center justify-end">
          {/* 휴대폰은 핀치·두 번 누르기. 키보드·마우스용. */}
          {zoom && (
            <Button
              variant="ghost"
              size="icon"
              className="hidden lg:inline-flex"
              aria-label={
                zoom.zoomed ? t('viewer.zoomOut') : t('viewer.zoomIn')
              }
              onClick={zoom.onToggle}
            >
              {zoom.zoomed ? (
                <IconZoomOut className="size-6" />
              ) : (
                <IconZoomIn className="size-6" />
              )}
            </Button>
          )}
          {/* 메뉴에서 시트·대화상자를 여니 비모달(닫힌 메뉴가 포커스·포인터 잠금을 남기지 않게). */}
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger asChild>
              <Button
                ref={moreRef}
                variant="ghost"
                size="icon"
                aria-label={t('viewer.more')}
              >
                <IconMore className="size-6" />
              </Button>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                collisionPadding={8}
                // 낮은 창에서는 메뉴 안에서 스크롤. 아래에 더 있으면 끝에 그늘.
                className="dark z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-48 overflow-y-auto rounded-xl border scroll-hint p-1 text-popover-foreground shadow-lg"
                // 정보 시트와 옆 패널은 주소 이동 뒤라 메뉴가 닫힌 다음 열림. 그 안으로 옮겨 간 포커스를 되찾지 않게.
                onCloseAutoFocus={(e) => {
                  if (
                    document.activeElement?.closest(
                      '[role="dialog"], [data-comment-panel]',
                    )
                  )
                    e.preventDefault()
                }}
              >
                {/* 오프라인이면 서버에 쓰는 항목은 막음. 대기한 요청이 재연결 때 나가 화면을 옮기지 않게. */}
                {reactions && (
                  <DropdownMenu.Item
                    className={MENU_ITEM}
                    disabled={!online}
                    onSelect={reactions.onFavorite}
                  >
                    {t(
                      reactions.favorited
                        ? 'reactions.favoriteRemove'
                        : 'reactions.favoriteAdd',
                    )}
                  </DropdownMenu.Item>
                )}
                {/* 0 이면 볼 사람 없음. 오프라인에도 저장된 목록은 열림. */}
                {reactions && reactions.likeCount > 0 && (
                  <DropdownMenu.Item
                    className={MENU_ITEM}
                    onSelect={reactions.onLikers}
                  >
                    {t('reactions.likersTitle')}
                  </DropdownMenu.Item>
                )}
                {info && (
                  <DropdownMenu.Item
                    className={MENU_ITEM}
                    onSelect={info.onToggle}
                  >
                    {t(info.open ? 'viewer.closeInfo' : 'viewer.info')}
                  </DropdownMenu.Item>
                )}
                <DropdownMenu.Item asChild className={MENU_ITEM}>
                  <a href={download.href} download={download.filename ?? true}>
                    {t('viewer.downloadOriginal')}
                  </a>
                </DropdownMenu.Item>
                {albums && (
                  <DropdownMenu.Item
                    className={MENU_ITEM}
                    disabled={!online}
                    onSelect={albums.onAdd}
                  >
                    {t('albums.addTo')}
                  </DropdownMenu.Item>
                )}
                {albums?.onSetCover && (
                  <DropdownMenu.Item
                    className={MENU_ITEM}
                    disabled={!online}
                    onSelect={albums.onSetCover}
                  >
                    {t('albums.setCover')}
                  </DropdownMenu.Item>
                )}
                {albums?.onRemove && (
                  <DropdownMenu.Item
                    className={MENU_ITEM}
                    disabled={!online || albums.removing}
                    onSelect={albums.onRemove}
                  >
                    {t('albums.removeFromAlbum')}
                  </DropdownMenu.Item>
                )}
                {frames && (
                  <DropdownMenu.Item
                    className={MENU_ITEM}
                    disabled={!online || frames.pending}
                    onSelect={frames.onToggle}
                  >
                    {t(frames.excluded ? 'frames.include' : 'frames.exclude')}
                  </DropdownMenu.Item>
                )}
                {onEditTakenAt && (
                  <DropdownMenu.Item
                    className={MENU_ITEM}
                    onSelect={onEditTakenAt}
                  >
                    {t('viewer.editTakenAt')}
                  </DropdownMenu.Item>
                )}
                {trash && (
                  <DropdownMenu.Item
                    className={cn(MENU_ITEM, 'text-destructive')}
                    onSelect={() => {
                      trash.onOpenChange(true)
                    }}
                  >
                    {t('viewer.trash')}
                  </DropdownMenu.Item>
                )}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>

      {/* 높이와 여백은 styles.css 의 --viewer-bar. 여백을 뺀 나머지가 버튼. */}
      {(reactions ?? loading) && (
        <div
          data-viewer-bar
          inert={!visible}
          className={cn(
            BAR,
            'bottom-0 h-(--viewer-bar) px-4 pt-(--viewer-bar-top) pb-(--viewer-bar-bottom)',
            hidden,
          )}
        >
          {reactions && (
            <ReactionButtons
              tone="dark"
              liked={reactions.liked}
              likeCount={reactions.likeCount}
              onLike={reactions.onLike}
              comments={reactions.comments}
              commentsRef={commentsRef}
            />
          )}
        </div>
      )}

      {trash && (
        <Dialog open={trash.open} onOpenChange={trash.onOpenChange}>
          <DialogContent
            className="text-foreground"
            onCloseAutoFocus={onCloseAutoFocus}
          >
            <DialogHeader>
              <DialogTitle>{t('viewer.trashTitle')}</DialogTitle>
              <DialogDescription>
                {t('viewer.trashDescription')}
              </DialogDescription>
            </DialogHeader>
            <FormError error={trash.error} />
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="outline">{t('common.cancel')}</Button>
              </DialogClose>
              <Button
                variant="destructive"
                disabled={trash.pending}
                onClick={trash.onConfirm}
              >
                {t('viewer.trash')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
