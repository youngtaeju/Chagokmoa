import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { commentsKey } from '@/comments/useComments'
import { notificationsKey } from '@/notifications/useUnreadCount'
import { targetKey, type ReactionTarget } from '@/reactions/useReactions'
import type { AppRouter } from '@/router'

// 사진, 이야기 알림 주소. panel 은 댓글 알림만.
const TARGET = /^\/(photos|stories)\/([^/?]+)(\?panel=comments)?$/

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
        const [, screen, id, panel] = TARGET.exec(d.url) ?? []
        if (
          screen &&
          id &&
          router.latestLocation.pathname === `/${screen}/${id}`
        ) {
          // 보고 있는 화면이면 방문 기록 추가 없음. 보던 위치, 이전/다음 목록, 시트 기록 표시 유지.
          // panel 없는 알림은 열린 시트까지 그대로.
          if (panel) {
            void router.navigate({
              to: '.',
              search: (prev) => ({ ...prev, panel: 'comments' }),
              replace: true,
              resetScroll: false,
              state: true,
            })
          }
        } else {
          void router.navigate({ href: d.url })
        }
        // 보고 있는 화면은 다시 마운트되지 않음. 새 댓글이 보이게 재조회.
        if (id && panel) {
          const target: ReactionTarget = {
            kind: screen === 'photos' ? 'asset' : 'story',
            id,
          }
          void qc.invalidateQueries({ queryKey: targetKey(target) })
          void qc.invalidateQueries({ queryKey: commentsKey(target) })
        }
      }
    }
    sw.addEventListener('message', onMessage)
    return () => {
      sw.removeEventListener('message', onMessage)
    }
  }, [qc, router])
}
