import { Link, Outlet, useLocation, useSearch } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'

// byBaby: 고른 아기(?baby=)를 서로 넘기는 화면.
const TABS = [
  { to: '/dates', label: 'gather.dates', byBaby: true },
  { to: '/calendar', label: 'gather.calendar', byBaby: true },
  { to: '/albums', label: 'gather.albums', byBaby: false },
  { to: '/albums/favorites', label: 'gather.favorites', byBaby: false },
  { to: '/albums/videos', label: 'gather.videos', byBaby: false },
] as const

// 모아보기 틀. 제목, 화면 맨 위에 붙는 고르기 줄, 고른 화면.
// 줄은 화면을 바꿔도 유지, 이동은 기록을 쌓지 않음.
export function GatherLayout() {
  const { t } = useTranslation()
  const { baby } = useSearch({ strict: false })
  const pathname = useLocation({ select: (l) => l.pathname })
  const title = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [stuck, setStuck] = useState(false)

  // 줄 바로 위 제목이 화면 밖이면 줄이 붙은 상태.
  useEffect(() => {
    const el = title.current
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

  // 고른 칩이 좁은 화면에서 잘리면 보이는 데까지 가로 스크롤.
  useEffect(() => {
    const ul = list.current
    const current = ul?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!ul || !current) return
    const margin = 16
    const left = current.offsetLeft - ul.offsetLeft - margin
    const right = left + current.offsetWidth + margin * 2 - ul.clientWidth
    ul.scrollLeft = Math.min(left, Math.max(right, ul.scrollLeft))
  }, [pathname])

  return (
    <div>
      <h1
        ref={title}
        className="mx-auto max-w-[960px] pb-3.5 text-2xl font-extrabold"
      >
        {t('gather.title')}
      </h1>
      <nav
        aria-label={t('gather.views')}
        className={cn(
          'sticky top-0 z-10 -mx-4 h-(--gather-bar) border-b bg-background',
          stuck ? 'border-border' : 'border-transparent',
        )}
      >
        {/* 본문 폭(960px)에 좌우 여백 16px 씩. */}
        <ul
          ref={list}
          className="mx-auto flex max-w-[992px] gap-2 overflow-x-auto px-4 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {TABS.map(({ to, label, byBaby }) => (
            <li key={to} className="shrink-0">
              <Link
                to={to}
                search={byBaby ? { baby } : {}}
                replace
                activeOptions={{ exact: true, includeSearch: false }}
                className="flex h-11 items-center rounded-full bg-muted px-4 text-sm font-bold data-[status=active]:bg-foreground data-[status=active]:text-background"
              >
                {t(label)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {/* 키보드로 위로 이동할 때 포커스가 줄 뒤에 숨지 않게. */}
      <div className="mx-auto max-w-[960px] [&_:is(a,button)]:scroll-mt-[calc(var(--gather-bar)+0.5rem)]">
        <Outlet />
      </div>
    </div>
  )
}
