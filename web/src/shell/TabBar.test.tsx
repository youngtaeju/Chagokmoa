import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Baby, Role } from '@/api/types'
import { initI18n } from '@/i18n'
import ko from '@/locales/ko.json'
import { json, mockFetch } from '@/test/fetch'
import {
  albumFixture,
  apiError,
  babyFixture,
  emptyFeedRoutes,
  milestoneFixture,
  settingsFixture,
  userFixture,
} from '@/test/fixtures'
import { renderApp } from '@/test/router'

beforeEach(() => {
  initI18n('ko')
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
})

const SKY = babyFixture()

function renderShell(role: Role, path = '/', babies: Baby[] = [SKY]) {
  mockFetch({
    ...emptyFeedRoutes,
    'GET /api/auth/me': () => json(200, { user: userFixture(role) }),
    'GET /api/auth/status': () => json(200, { signup_open: false, oidc: null }),
    'GET /api/settings': () => json(200, settingsFixture),
    'GET /api/babies': () => json(200, babies),
    'GET /api/invites': () => json(200, { invites: [] }),
    'GET /api/auth/sessions': () => json(200, { sessions: [] }),
    'GET /api/days/2024-05-01': () => apiError(404, 'day.notFound'),
    'GET /api/assets': () => json(200, { items: [], next_cursor: null }),
    'GET /api/stories/x': () => apiError(404, 'story.notFound'),
    'GET /api/milestones/x': () => json(200, milestoneFixture('x')),
    'GET /api/notifications': () => json(200, { items: [], next_cursor: null }),
    'GET /api/favorites': () => json(200, { items: [], next_cursor: null }),
    'GET /api/albums': () => json(200, []),
    'GET /api/albums/x': () => json(200, albumFixture('x')),
    'GET /api/albums/x/assets': () =>
      json(200, { items: [], next_cursor: null }),
    [`GET /api/babies/${SKY.id}/stats`]: () =>
      json(200, {
        photo_count: 0,
        video_count: 0,
        day_count: 0,
        age_months: [],
      }),
    [`GET /api/babies/${SKY.id}/growth`]: () => json(200, []),
    [`GET /api/babies/${SKY.id}/milestones`]: () => json(200, []),
  })
  return renderApp(path)
}

// 하단 탭 막대. 사이드바와 구분.
async function tabBar() {
  return within(await screen.findByTestId('tab-bar'))
}

// 칸마다 링크 또는 버튼의 접근성 이름.
function cellNames(tabs: Awaited<ReturnType<typeof tabBar>>): string[] {
  return tabs.getAllByRole('listitem').map((li: HTMLElement) => {
    const el = li.querySelector('a, button')
    return el?.getAttribute('aria-label') ?? el?.textContent ?? ''
  })
}

describe('TabBar', () => {
  // 링크는 역할 무관 넷. 보호자 이상은 끝에 올리기.
  it.each(['owner', 'guardian', 'family'] as const)(
    'tabs_same_for_all_roles %s',
    async (role) => {
      renderShell(role)
      const tabs = await tabBar()
      expect(cellNames(tabs)).toEqual([
        ko.nav.home,
        ko.nav.gather,
        ko.nav.babies,
        ko.nav.me,
        ...(role === 'family' ? [] : [ko.addSheet.open]),
      ])
      expect(
        [ko.nav.home, ko.nav.gather, ko.nav.babies, ko.nav.me].map((name) =>
          tabs.getByRole('link', { name }).getAttribute('href'),
        ),
      ).toEqual(['/', '/dates', '/babies', '/settings'])
    },
  )

  // 보호자 이상은 메뉴가 있는 모든 화면에 하나, 가족은 없음.
  it.each(
    (['owner', 'guardian', 'family'] as const).flatMap((role) =>
      [
        '/',
        '/dates',
        '/calendar',
        '/albums',
        '/albums/x',
        '/albums/favorites',
        '/albums/videos',
        `/babies/${SKY.id}`,
        `/babies/${SKY.id}/growth`,
        '/days/2024-05-01',
        '/stories/x',
        '/milestones/x',
        '/notifications',
        '/settings',
        '/settings/appearance',
        '/settings/devices',
        '/family',
      ].map((path) => [role, path] as const),
    ),
  )('upload_button_by_role %s %s', async (role, path) => {
    const { router } = renderShell(role, path)
    const tabs = await tabBar()
    await waitFor(() => {
      expect(router.state.status).toBe('idle')
    })
    // 다른 주소로 넘어가지 않은 상태에서 판정.
    expect(router.state.location.pathname).toBe(path)
    if (role === 'family') {
      expect(tabs.queryByRole('button')).toBeNull()
      return
    }
    const button = tabs.getByRole('button')
    expect(button).toHaveAccessibleName(ko.addSheet.open)
    expect(button).toHaveAttribute('aria-haspopup', 'dialog')
  })

  it.each([
    ['owner', `/babies/${SKY.id}`, ko.nav.babies],
    ['guardian', `/babies/${SKY.id}`, ko.nav.babies],
    ['family', `/babies/${SKY.id}`, ko.nav.babies],
    ['guardian', `/babies/${SKY.id}/growth`, ko.nav.babies],
    ['guardian', '/family', ko.nav.me],
    ['family', '/family', ko.nav.me],
    ['family', '/settings', ko.nav.me],
  ] as const)('baby_tab_selected_all_roles %s %s', async (role, path, name) => {
    const { router } = renderShell(role, path)
    const tabs = await tabBar()
    await waitFor(() => {
      expect(router.state.status).toBe('idle')
    })
    const current = tabs
      .getAllByRole('link')
      .filter((l) => l.getAttribute('aria-current') === 'page')
    expect(current).toHaveLength(1)
    expect(current[0]).toHaveAccessibleName(name)
  })

  // 아기 없어도 탭 유지. 누르면 아기 없음 화면.
  it('family_tab_without_babies', async () => {
    const { router, user } = renderShell('family', '/', [])
    const tabs = await tabBar()
    await user.click(tabs.getByRole('link', { name: ko.nav.babies }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/babies')
    })
    expect(await screen.findByText(ko.babies.empty)).toBeInTheDocument()
    expect(tabs.getByRole('link', { name: ko.nav.babies })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('settings_tab_named', async () => {
    renderShell('family', '/settings')
    const tabs = await tabBar()
    expect(tabs.getByRole('link', { name: '설정' })).toHaveAttribute(
      'href',
      '/settings',
    )
  })

  // 그날, 알림, 이야기는 홈, 마일스톤은 아기, 가족 화면은 설정.
  it.each([
    ['/', ko.nav.home],
    ['/?baby=x', ko.nav.home],
    ['/days/2024-05-01', ko.nav.home],
    ['/notifications', ko.nav.home],
    ['/stories/x', ko.nav.home],
    ['/dates', ko.nav.gather],
    ['/calendar', ko.nav.gather],
    ['/albums', ko.nav.gather],
    ['/albums/favorites', ko.nav.gather],
    ['/albums/x', ko.nav.gather],
    ['/settings', ko.nav.me],
    ['/settings/devices', ko.nav.me],
    [`/babies/${SKY.id}`, ko.nav.babies],
    ['/milestones/x', ko.nav.babies],
    ['/family', ko.nav.me],
  ])('selected_tab %s', async (path, name) => {
    const { router } = renderShell('guardian', path)
    const tabs = await tabBar()
    await waitFor(() => {
      expect(router.state.status).toBe('idle')
    })
    const current = tabs
      .getAllByRole('link')
      .filter((l) => l.getAttribute('aria-current') === 'page')
    expect(current).toHaveLength(1)
    expect(current[0]).toHaveAccessibleName(name)
  })

  // 홈이 켜진 하위 화면에서 홈을 누르면 홈 첫 화면.
  it('home_tab_from_day_goes_home', async () => {
    const { router, user } = renderShell('guardian', '/days/2024-05-01')
    const tabs = await tabBar()
    await user.click(tabs.getByRole('link', { name: ko.nav.home }))
    await waitFor(() => {
      expect(router.state.location.href).toBe('/')
    })
  })
})
