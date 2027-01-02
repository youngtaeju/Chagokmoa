import { cleanup, screen, waitFor, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initI18n } from '@/i18n'
import ko from '@/locales/ko.json'
import { json, mockFetch } from '@/test/fetch'
import {
  albumFixture,
  babyFixture,
  emptyFeedRoutes,
  settingsFixture,
  userFixture,
} from '@/test/fixtures'
import { renderApp } from '@/test/router'

beforeEach(() => {
  initI18n('ko')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})

const B1 = babyFixture({ id: 'b1' })
const B2 = babyFixture({ id: 'b2', name: '바다', sort_order: 1 })

function renderGather(path: string) {
  mockFetch({
    ...emptyFeedRoutes,
    'GET /api/auth/me': () => json(200, { user: userFixture('family') }),
    'GET /api/settings': () => json(200, settingsFixture),
    'GET /api/babies': () => json(200, [B1, B2]),
    'GET /api/babies/b1/milestones': () => json(200, []),
    'GET /api/assets': () => json(200, { items: [], next_cursor: null }),
    'GET /api/favorites': () => json(200, { items: [], next_cursor: null }),
    'GET /api/albums': () => json(200, []),
    'GET /api/albums/x': () => json(200, albumFixture('x')),
    'GET /api/albums/x/assets': () =>
      json(200, { items: [], next_cursor: null }),
  })
  return renderApp(path)
}

// 지금 화면 이름이 적힌 고르기 버튼.
function picker(name: string) {
  return screen.findByRole('button', { name: `보는 방법, ${name}` })
}

async function choose(user: UserEvent, from: string, to: string) {
  await user.click(await picker(from))
  await user.click(await screen.findByRole('menuitemradio', { name: to }))
}

async function gatherTab() {
  return within(await screen.findByTestId('tab-bar')).getByRole('link', {
    name: ko.nav.gather,
  })
}

const VIEWS = [
  ['날짜', '/dates'],
  ['달력', '/calendar'],
  ['앨범', '/albums'],
  ['즐겨찾기', '/albums/favorites'],
  ['영상', '/albums/videos'],
] as const

describe('GatherLayout', () => {
  it('gather_menu', async () => {
    const { user, router } = renderGather('/')
    await user.click(await gatherTab())
    const title = await screen.findByRole('heading', {
      level: 1,
      name: '모아보기',
    })
    const before = router.history.length

    await user.click(await picker('날짜'))
    const items = await screen.findAllByRole('menuitemradio')
    expect(items.map((i) => i.textContent)).toEqual(VIEWS.map(([n]) => n))
    await user.keyboard('{Escape}')

    let current = '날짜'
    for (const [name, href] of [...VIEWS.slice(1), ...VIEWS.slice(0, 1)]) {
      await choose(user, current, name)
      await waitFor(() => {
        expect(router.state.location.href).toBe(href)
      })
      // 버튼 이름과 목록의 선택 표시가 지금 화면과 같고, 고른 뒤 포커스는 버튼.
      const button = await picker(name)
      await waitFor(() => {
        expect(button).toHaveFocus()
      })
      await user.click(button)
      expect(
        (await screen.findAllByRole('menuitemradio', { checked: true })).map(
          (i) => i.textContent,
        ),
      ).toEqual([name])
      await user.keyboard('{Escape}')
      // 제목은 그대로(다시 마운트 없음).
      expect(screen.getByRole('heading', { level: 1 })).toBe(title)
      current = name
    }

    // 기록을 쌓지 않음. 뒤로 = 모아보기 전 화면.
    expect(router.history.length).toBe(before)
    router.history.back()
    await waitFor(() => {
      expect(router.state.location.href).toBe('/')
    })
  })

  // 고른 아기는 날짜와 달력 사이에서만 유지.
  it('baby_kept_between_dates_and_calendar', async () => {
    const { user, router } = renderGather('/calendar?baby=b1&month=2026-10')
    const href = () => router.state.location.href
    await choose(user, '달력', '날짜')
    await waitFor(() => {
      expect(href()).toBe('/dates?baby=b1')
    })
    await choose(user, '날짜', '달력')
    await waitFor(() => {
      expect(href()).toBe('/calendar?baby=b1')
    })
  })

  it.each([
    ['앨범', '/albums'],
    ['즐겨찾기', '/albums/favorites'],
    ['영상', '/albums/videos'],
  ])('baby_dropped %s', async (name, path) => {
    const { user, router } = renderGather('/dates?baby=b1')
    await choose(user, '날짜', name)
    await waitFor(() => {
      expect(router.state.location.href).toBe(path)
    })
  })

  // 지금 화면을 다시 고르면 닫히기만. 보던 달 유지.
  it('same_view_keeps_month', async () => {
    const { user, router } = renderGather('/calendar?month=2026-10')
    await choose(user, '달력', '달력')
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull()
    })
    expect(router.state.location.href).toBe('/calendar?month=2026-10')
  })

  // 아래 메뉴의 모아보기는 마지막에 보던 화면을 엶.
  it('tab_opens_last_view', async () => {
    const { user, router } = renderGather('/dates')
    await choose(user, '날짜', '달력')
    await picker('달력')
    // 모아보기 안에서는 지금 화면.
    expect(await gatherTab()).toHaveAttribute('href', '/calendar')
    await user.click(
      within(screen.getByTestId('tab-bar')).getByRole('link', {
        name: ko.nav.home,
      }),
    )
    await waitFor(() => {
      expect(router.state.location.href).toBe('/')
    })
    expect(await gatherTab()).toHaveAttribute('href', '/calendar')
    await user.click(await gatherTab())
    await picker('달력')
    expect(router.state.location.href).toBe('/calendar')
  })

  // 앨범 하나를 연 화면은 틀 밖.
  it('album_page_outside', async () => {
    renderGather('/albums/x')
    expect(
      await screen.findByRole('heading', { level: 1, name: '첫 제주 여행' }),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: /^보는 방법/ })).toBeNull()
  })
})
