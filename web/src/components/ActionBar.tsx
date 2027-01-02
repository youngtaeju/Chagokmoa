import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

// 화면 아래 고정 줄(이야기 반응, 고르기). 1024px 미만은 아래 메뉴 위, 이상은 본문 폭으로 창 맨 아래.
// 떠 있는 동안 본문 아래 여백, 업로드 알약, 토스트가 --action-bar 만큼 올라감(styles.css).
export function ActionBar({
  className,
  children,
}: {
  className?: string
  children: ReactNode
}) {
  return (
    <div
      data-action-bar
      className={cn(
        'fixed inset-x-0 bottom-(--tab-bar) z-10 flex h-(--action-bar) items-center border-t border-border bg-background lg:bottom-0 lg:left-(--sidebar)',
        className,
      )}
    >
      {children}
    </div>
  )
}
