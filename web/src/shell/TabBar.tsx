import { Link, useRouterState } from '@tanstack/react-router'
import IconAdd from '~icons/material-symbols/add-rounded'
import { useTranslation } from 'react-i18next'
import { hasRole, useMe } from '@/auth/session'
import { cn } from '@/lib/utils'
import { isNavActive, useNavItems, type NavItem } from './navItems'

// 좁은 화면(360px 미만)만 13px.
const CELL =
  'flex h-full w-full flex-col items-center justify-center gap-0.5 text-2xs whitespace-nowrap min-[360px]:text-[14px]'

function Tab({ item, active }: { item: NavItem; active: boolean }) {
  const Icon = active ? item.activeIcon : item.icon
  return (
    <li className="min-w-0 flex-1">
      <Link
        to={item.to}
        // 선택은 isNavActive 기준. 라우터 자체 판정은 정확히 일치만(둘이 어긋나지 않게).
        activeOptions={{ exact: true, includeSearch: false }}
        aria-current={active ? 'page' : undefined}
        className={cn(
          CELL,
          'font-semibold text-muted-foreground',
          active && 'font-extrabold text-foreground',
        )}
      >
        <Icon aria-hidden className="size-6" />
        {item.label}
      </Link>
    </li>
  )
}

// 1024px 미만 아래 메뉴. 링크 넷은 역할 무관, 오른쪽 끝 올리기는 보호자 이상.
// 높이는 --tab-bar. 아래 안전 영역 또는 12px 을 비운 나머지가 메뉴 줄.
export function TabBar({ onAdd }: { onAdd: () => void }) {
  const { t } = useTranslation()
  const { user } = useMe()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const items = useNavItems(pathname)
  return (
    <nav
      aria-label={t('nav.main')}
      data-testid="tab-bar"
      data-tab-bar
      className="fixed inset-x-0 bottom-0 z-20 h-(--tab-bar) border-t border-border bg-background/95 backdrop-blur-md lg:hidden"
    >
      <ul className="mx-auto flex h-16 max-w-[640px] gap-0.5 px-1.5 pt-1.5 min-[360px]:px-2.5">
        {items.map((item) => (
          <Tab
            key={item.label}
            item={item}
            active={isNavActive(item, pathname)}
          />
        ))}
        {hasRole(user, 'guardian') && (
          <li className="ml-1 min-w-0 flex-[1.15]">
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={onAdd}
              className={cn(
                CELL,
                'rounded-2xl bg-primary font-extrabold text-primary-foreground',
              )}
            >
              <IconAdd aria-hidden className="size-6" />
              {t('addSheet.open')}
            </button>
          </li>
        )}
      </ul>
    </nav>
  )
}
