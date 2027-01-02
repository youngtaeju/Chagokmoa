import {
  Outlet,
  useLocation,
  useNavigate,
  useSearch,
} from '@tanstack/react-router'
import IconCalendar from '~icons/material-symbols/calendar-month-outline-rounded'
import IconCheck from '~icons/material-symbols/check-rounded'
import IconDown from '~icons/material-symbols/keyboard-arrow-down-rounded'
import IconVideos from '~icons/material-symbols/movie-outline-rounded'
import IconAlbums from '~icons/material-symbols/photo-album-outline-rounded'
import IconDates from '~icons/material-symbols/photo-library-outline-rounded'
import IconFavorites from '~icons/material-symbols/star-outline-rounded'
import { DropdownMenu } from 'radix-ui'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import {
  GATHER_PATHS,
  gatherView,
  saveLastView,
  type GatherPath,
} from './lastView'

// byBaby: 고른 아기(?baby=)를 서로 넘기는 화면.
const VIEWS = {
  '/dates': { label: 'gather.dates', icon: IconDates, byBaby: true },
  '/calendar': { label: 'gather.calendar', icon: IconCalendar, byBaby: true },
  '/albums': { label: 'gather.albums', icon: IconAlbums, byBaby: false },
  '/albums/favorites': {
    label: 'gather.favorites',
    icon: IconFavorites,
    byBaby: false,
  },
  '/albums/videos': { label: 'gather.videos', icon: IconVideos, byBaby: false },
} as const satisfies Record<GatherPath, unknown>

// 모아보기 틀. 화면 맨 위에 붙는 제목과 화면 고르기 메뉴, 고른 화면.
// 줄은 화면을 바꿔도 유지, 이동은 기록을 쌓지 않음.
export function GatherLayout() {
  const { t } = useTranslation()
  const { baby } = useSearch({ strict: false })
  const navigate = useNavigate()
  const view = useLocation({ select: (l) => gatherView(l.pathname) })
  const top = useRef<HTMLDivElement>(null)
  const [stuck, setStuck] = useState(false)

  useEffect(() => {
    saveLastView(view)
  }, [view])

  // 줄의 원래 자리가 화면 밖이면 줄이 붙은 상태.
  useEffect(() => {
    const el = top.current
    if (!el) return
    const io = new IntersectionObserver((entries) => {
      const last = entries.at(-1)
      if (last) setStuck(!last.isIntersecting)
    })
    io.observe(el)
    return () => {
      io.disconnect()
    }
  }, [])

  const choose = (to: GatherPath) => {
    if (to === view) return
    void navigate({
      to,
      search: VIEWS[to].byBaby ? { baby } : {},
      replace: true,
    })
  }
  const Icon = VIEWS[view].icon
  const label = t(VIEWS[view].label)

  return (
    // 제목 높이를 다른 탭 화면과 맞춤.
    <div className="-mt-[11px]">
      <div ref={top} />
      <div
        data-testid="gather-bar"
        className={cn(
          'sticky top-0 z-10 -mx-4 h-(--gather-bar) border-b bg-background',
          stuck ? 'border-border' : 'border-transparent',
        )}
      >
        {/* 본문 폭(960px)에 좌우 여백 16px 씩. */}
        <div className="mx-auto flex h-full max-w-[992px] items-center justify-between gap-3 px-4">
          <h1 className="text-2xl font-extrabold">{t('gather.title')}</h1>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger
              aria-label={`${t('gather.views')}, ${label}`}
              className="flex h-11 items-center gap-1.5 rounded-full bg-muted pr-3 pl-3.5 text-sm font-bold whitespace-nowrap"
            >
              <Icon aria-hidden className="size-5.5" />
              {label}
              <IconDown aria-hidden className="size-5" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={4}
                className="z-50 min-w-52 rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg"
              >
                <DropdownMenu.RadioGroup value={view}>
                  {GATHER_PATHS.map((to) => {
                    const { icon: ItemIcon, label } = VIEWS[to]
                    return (
                      <DropdownMenu.RadioItem
                        key={to}
                        value={to}
                        onSelect={() => {
                          choose(to)
                        }}
                        className="flex min-h-12 cursor-default items-center gap-3 rounded-lg px-3 text-sm outline-none select-none data-[highlighted]:bg-accent data-[state=checked]:font-bold"
                      >
                        <ItemIcon aria-hidden className="size-5.5" />
                        {t(label)}
                        <DropdownMenu.ItemIndicator className="ml-auto">
                          <IconCheck aria-hidden className="size-5" />
                        </DropdownMenu.ItemIndicator>
                      </DropdownMenu.RadioItem>
                    )
                  })}
                </DropdownMenu.RadioGroup>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
      {/* 키보드로 위로 이동할 때 포커스가 줄 뒤에 숨지 않게. */}
      <div className="mx-auto max-w-[960px] [&_:is(a,button)]:scroll-mt-[calc(var(--gather-bar)+0.5rem)]">
        <Outlet />
      </div>
    </div>
  )
}
