import { cleanup, screen, waitFor, within } from '@testing-library/react'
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

function bar() {
  return screen.findByRole('navigation', { name: '보는 방법' })
}

function selected(nav: HTMLElement): (string | null)[] {
  return within(nav)
    .getAllByRole('link')
    .filter((l) => l.getAttribute('aria-current') === 'page')
    .map((l) => l.textContent)
}

describe('GatherLayout', () => {
  it('gather_tabs', async () => {
    const { user, router } = renderGather('/')
    await user.click(
      within(await screen.findByTestId('tab-bar')).getByRole('link', {
        name: ko.nav.gather,
      }),
    )
    const nav = await bar()
    expect(
      screen.getByRole('heading', { level: 1, name: '모아보기' }),
    ).toBeVisible()
    const before = router.history.length

    const tabs = [
      ['날짜', '/dates'],
      ['달력', '/calendar'],
      ['앨범', '/albums'],
      ['즐겨찾기', '/albums/favorites'],
      ['영상', '/albums/videos'],
    ] as const
    expect(
      within(nav)
        .getAllByRole('link')
        .map((l) => [l.textContent, l.getAttribute('href')]),
    ).toEqual(tabs)
    for (const [name, href] of tabs) {
      await user.click(within(nav).getByRole('link', { name }))
      await waitFor(() => {
        expect(router.state.location.href).toBe(href)
      })
      await waitFor(() => {
        expect(selected(nav)).toEqual([name])
      })
      // 줄과 제목은 그대로(다시 마운트 없음), 제목은 하나.
      expect(await bar()).toBe(nav)
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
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
    const nav = await bar()
    const href = (name: string) =>
      within(nav).getByRole('link', { name }).getAttribute('href')
    expect(selected(nav)).toEqual(['달력'])
    expect(href('날짜')).toBe('/dates?baby=b1')
    expect(href('앨범')).toBe('/albums')
    expect(href('즐겨찾기')).toBe('/albums/favorites')
    expect(href('영상')).toBe('/albums/videos')

    await user.click(within(nav).getByRole('link', { name: '날짜' }))
    await waitFor(() => {
      expect(selected(nav)).toEqual(['날짜'])
    })
    expect(router.state.location.href).toBe('/dates?baby=b1')
    expect(href('달력')).toBe('/calendar?baby=b1')
  })

  // 앨범 하나를 연 화면은 틀 밖.
  it('album_page_outside', async () => {
    renderGather('/albums/x')
    expect(
      await screen.findByRole('heading', { level: 1, name: '첫 제주 여행' }),
    ).toBeVisible()
    expect(screen.queryByRole('navigation', { name: '보는 방법' })).toBeNull()
  })
})
