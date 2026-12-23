import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { commentsKey } from '@/comments/useComments'
import { notificationsKey } from '@/notifications/useUnreadCount'
import type { AppRouter } from '@/router'
import { storyKey } from '@/stories/useStory'

// 이야기 댓글 알림 주소.
const STORY_COMMENTS = /^\/stories\/([^/?]+)\?panel=comments$/

// 서비스 워커 메시지: cgm.push 는 알림 목록 갱신, cgm.navigate 는 알림 클릭 이동.
export function useSwMessages(router: AppRouter): void {
  const qc = useQueryClient()
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const sw = navigator.serviceWorker
    const onMessage = (e: MessageEvent<unknown>) => {
      const d = e.data as { type?: string; url?: unknown } | null
      if (d?.type === 'cgm.push') {
        void qc.invalidateQueries({ queryKey: notificationsKey })
      } else if (d?.type === 'cgm.navigate' && typeof d.url === 'string') {
        const storyId = STORY_COMMENTS.exec(d.url)?.[1]
        // 보고 있는 이야기면 보던 위치 유지, 방문 기록 추가 없음.
        const viewing =
          storyId !== undefined &&
          router.latestLocation.pathname === `/stories/${storyId}`
        void router.navigate({
          href: d.url,
          ...(viewing && { replace: true, resetScroll: false }),
        })
        // 이때는 다시 마운트되지 않음. 새 댓글이 보이게 재조회.
        if (storyId) {
          void qc.invalidateQueries({ queryKey: storyKey(storyId) })
          void qc.invalidateQueries({
            queryKey: commentsKey({ kind: 'story', id: storyId }),
          })
        }
      }
    }
    sw.addEventListener('message', onMessage)
    return () => {
      sw.removeEventListener('message', onMessage)
    }
  }, [qc, router])
}
