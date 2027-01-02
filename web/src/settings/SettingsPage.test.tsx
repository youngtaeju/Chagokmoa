import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '@/api/types'
import { initI18n } from '@/i18n'
import ko from '@/locales/ko.json'
import { json, mockFetch } from '@/test/fetch'
import {
  apiError,
  emptyFeedRoutes,
  settingsFixture,
  userFixture,
} from '@/test/fixtures'
import { fakeSub, installPush } from '@/test/push'
import { renderApp } from '@/test/router'
import { setThemePref } from '@/theme/theme'

beforeEach(() => {
  initI18n('ko')
})

afterEach(cleanup)

type UpdateStatus = {
  current: string
  latest: string | null
  release_url: string | null
}

const NO_UPDATE: UpdateStatus = {
  current: '1.0.0',
  latest: null,
  release_url: null,
}

function renderMe(
  role: Role,
  path = '/settings',
  oidc: { label: string } | null = null,
  update: () => Response = () => json(200, NO_UPDATE),
  extra: Parameters<typeof mockFetch>[0] = {},
) {
  mockFetch({
    'GET /api/auth/me': () => json(200, { user: userFixture(role) }),
    'GET /api/settings': () => json(200, settingsFixture),
    'GET /api/auth/status': () => json(200, { signup_open: false, oidc }),
    'GET /api/auth/sessions': () => json(200, { sessions: [] }),
    'POST /api/auth/logout': () => json(204, null),
    ...emptyFeedRoutes,
    'GET /api/update': update,
    ...extra,
  })
  return renderApp(path)
}

describe('new version', () => {
  const RELEASE = 'https://github.com/youngtaeju/Chagokmoa/releases/tag/v1.0.1'

  it('owner_sees_new_version_link', async () => {
    renderMe('owner', '/settings', null, () =>
      json(200, { current: '1.0.0', latest: '1.0.1', release_url: RELEASE }),
    )
    const link = await screen.findByRole('link', { name: '새 버전 1.0.1' })
    expect(link).toHaveAttribute('href', RELEASE)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel')).toContain('noreferrer')
  })

  it('no_link_when_latest_null', async () => {
    renderMe('owner')
    await screen.findByRole('heading', { name: ko.me.account })
    await waitFor(() => {
      expect(screen.getByText(/^앱 버전 /)).toBeVisible()
    })
    expect(screen.queryByRole('link', { name: /^새 버전/ })).toBeNull()
  })

  it('family_does_not_fetch_update', async () => {
    let calls = 0
    renderMe('family', '/settings', null, () => {
      calls += 1
      return json(200, NO_UPDATE)
    })
    await screen.findByRole('heading', { name: ko.me.account })
    await waitFor(() => {
      expect(screen.getByText(/^앱 버전 /)).toBeVisible()
    })
    expect(screen.queryByRole('link', { name: /^새 버전/ })).toBeNull()
    expect(calls).toBe(0)
  })
})

// 줄 이름과 오른쪽 상태.
function rowText(l: HTMLElement): (string | null)[] {
  return Array.from(l.querySelectorAll(':scope > span')).map(
    (s) => s.textContent,
  )
}

// 줄 이름으로 찾은 링크의 상태 글. 없으면 undefined.
function valueOf(label: string): string | null | undefined {
  const row = screen.getAllByRole('link').find((l) => rowText(l)[0] === label)
  if (!row) throw new Error(`줄 없음: ${label}`)
  return rowText(row)[1]
}

describe('settings_values', () => {
  const ENDPOINT = 'https://fcm.googleapis.com/a'
  const members = (n: number) => ({
    'GET /api/users': () =>
      json(200, {
        users: Array.from({ length: n }, (_, i) => ({
          ...userFixture('family'),
          id: `u${String(i)}`,
          // 가족 화면처럼 정지된 사람도 포함.
          disabled_at: i === 0 ? '2026-01-02T00:00:00Z' : null,
        })),
      }),
  })
  const frames = (n: number) => ({
    'GET /api/frames': () =>
      json(200, {
        frames: Array.from({ length: n }, (_, i) => ({ id: `f${String(i)}` })),
      }),
  })
  const render = (role: Role, extra: Parameters<typeof mockFetch>[0] = {}) =>
    renderMe(role, '/settings', null, undefined, extra)

  afterEach(() => {
    setThemePref('system')
    localStorage.clear()
  })

  it('shows_current_values', async () => {
    installPush({ current: fakeSub(ENDPOINT) })
    render('guardian', {
      ...members(6),
      ...frames(1),
      'GET /api/push/subscription': () => json(200, { endpoint: ENDPOINT }),
    })
    // 읽히는 이름에도 상태 포함.
    expect(
      await screen.findByRole('link', { name: '알림 설정 켜짐' }),
    ).toHaveAttribute('href', '/settings/notifications')
    expect(
      await screen.findByRole('link', { name: '가족 6명' }),
    ).toHaveAttribute('href', '/family')
    expect(
      await screen.findByRole('link', { name: '디지털 액자 1대' }),
    ).toHaveAttribute('href', '/settings/frames')
    expect(
      screen.getByRole('link', { name: '화면과 언어 시스템, 한국어' }),
    ).toHaveAttribute('href', '/settings/appearance')
    expect(valueOf(ko.me.trash)).toBeUndefined()
    act(() => {
      setThemePref('dark')
    })
    expect(valueOf(ko.me.appearance)).toBe('어둡게, 한국어')
  })

  it('english_values', async () => {
    initI18n('en')
    render('guardian', {
      ...members(1),
      ...frames(2),
      'GET /api/auth/me': () =>
        json(200, { user: { ...userFixture('guardian'), locale: 'en' } }),
    })
    await waitFor(() => {
      expect(valueOf('Family')).toBe('1 person')
    })
    await waitFor(() => {
      expect(valueOf('Digital frame')).toBe('2 frames')
    })
    expect(valueOf('Notifications')).toBe('Off')
    expect(valueOf('Display & language')).toBe('System, English')
  })

  it('push_off_and_no_frames', async () => {
    installPush({ current: null })
    const { queryClient } = render('owner', { ...members(2), ...frames(0) })
    expect(
      await screen.findByRole('link', { name: '알림 설정 꺼짐' }),
    ).toBeVisible()
    await waitFor(() => {
      expect(valueOf(ko.me.family)).toBe('2명')
      expect(queryClient.isFetching()).toBe(0)
    })
    expect(valueOf(ko.me.frames)).toBeUndefined()
  })

  it('blank_while_checking', async () => {
    installPush({ current: fakeSub(ENDPOINT) })
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const held = async () => {
      await gate
      return apiError(500, 'internal')
    }
    const { queryClient } = render('guardian', {
      'GET /api/push/subscription': held,
      'GET /api/users': held,
      'GET /api/frames': held,
    })
    await screen.findByRole('link', { name: ko.me.notifications })
    expect(valueOf(ko.me.notifications)).toBeUndefined()
    expect(valueOf(ko.me.family)).toBeUndefined()
    expect(valueOf(ko.me.frames)).toBeUndefined()
    // 기기 확인은 모듈 공용 큐. 다음 테스트를 막지 않게 끝냄.
    release()
    await waitFor(() => {
      expect(queryClient.isFetching()).toBe(0)
    })
  })

  it('blank_when_failed', async () => {
    installPush({ current: fakeSub(ENDPOINT) })
    const calls: string[] = []
    const fail = (req: Request) => {
      calls.push(new URL(req.url).pathname)
      return apiError(500, 'internal')
    }
    const { queryClient } = render('guardian', {
      'GET /api/push/subscription': fail,
      'GET /api/users': fail,
      'GET /api/frames': fail,
    })
    await screen.findByRole('link', { name: ko.me.family })
    await waitFor(() => {
      expect(new Set(calls).size).toBe(3)
      expect(queryClient.isFetching()).toBe(0)
    })
    await act(() => new Promise((r) => setTimeout(r, 0)))
    expect(valueOf(ko.me.notifications)).toBeUndefined()
    expect(valueOf(ko.me.family)).toBeUndefined()
    expect(valueOf(ko.me.frames)).toBeUndefined()
  })

  // 막은 기기는 알림이 오지 않음이 확실.
  it('off_when_permission_denied', async () => {
    installPush({ current: null, permission: 'denied' })
    const { queryClient } = render('family')
    await screen.findByRole('link', { name: '알림 설정 꺼짐' })
    await waitFor(() => {
      expect(queryClient.isFetching()).toBe(0)
    })
    await act(() => new Promise((r) => setTimeout(r, 0)))
    expect(valueOf(ko.me.notifications)).toBe(ko.me.pushOff)
  })

  it('family_does_not_fetch_frames', async () => {
    const get = vi.fn(() => json(200, { frames: [] }))
    render('family', { ...members(3), 'GET /api/frames': get })
    await waitFor(() => {
      expect(valueOf(ko.me.family)).toBe('3명')
    })
    expect(get).not.toHaveBeenCalled()
  })
})

describe('SettingsPage', () => {
  it('login_method_row_only_when_oidc', async () => {
    renderMe('family')
    await screen.findByRole('heading', { name: ko.me.account })
    await waitFor(() => {
      expect(screen.getByRole('link', { name: ko.me.devices })).toBeVisible()
    })
    expect(screen.queryByRole('link', { name: ko.me.loginMethod })).toBeNull()
    cleanup()

    renderMe('family', '/settings', { label: 'SSO' })
    const row = await screen.findByRole('link', { name: ko.me.loginMethod })
    expect(row).toHaveAttribute('href', '/settings/login-method')
    const section = row.closest('section')
    if (!section) throw new Error('그룹 없음')
    expect(
      within(section)
        .getAllByRole('link')
        .map((l) => l.textContent),
    ).toEqual([ko.me.profile, ko.me.password, ko.me.devices, ko.me.loginMethod])
  })

  // 내 계정, 앱, 우리 집(가족, 디지털 액자, 휴지통), 시스템(owner). 즐겨찾기는 모아보기, 아기는 아기 탭으로만.
  it('groups_by_role', async () => {
    const account = [
      ko.me.account,
      [ko.me.profile, ko.me.password, ko.me.devices],
    ]
    const app = [ko.me.app, [ko.me.notifications, ko.me.appearance]]
    const expected = {
      family: [account, app, [ko.me.home, [ko.me.family]]],
      guardian: [
        account,
        app,
        [ko.me.home, [ko.me.family, ko.me.frames, ko.me.trash]],
      ],
      owner: [
        account,
        app,
        [ko.me.home, [ko.me.family, ko.me.frames, ko.me.trash]],
        [
          ko.me.system,
          [ko.me.general, ko.me.media, ko.me.backup, ko.me.mail, ko.me.login],
        ],
      ],
    } as const
    for (const role of ['family', 'guardian', 'owner'] as const) {
      renderMe(role)
      await screen.findByRole('heading', { name: ko.me.account })
      const groups = screen.getAllByRole('heading', { level: 2 }).map((h) => {
        const section = h.closest('section')
        if (!section) throw new Error('그룹 없음')
        return [
          h.textContent,
          within(section)
            .getAllByRole('link')
            .map((l) => rowText(l)[0]),
        ]
      })
      expect(groups).toEqual(expected[role])
      expect(
        screen.queryByRole('link', { name: ko.gather.favorites }),
      ).toBeNull()
      cleanup()
    }

    renderMe('family')
    const home = (
      await screen.findByRole('heading', { name: ko.me.home })
    ).closest('section')
    if (!home) throw new Error('우리 집 그룹 없음')
    expect(
      within(home).getByRole('link', { name: /^가족( \d+명)?$/ }),
    ).toHaveAttribute('href', '/family')
    // 목록의 이름은 묶음 이름.
    expect(
      within(home).getByRole('list', { name: ko.me.home }),
    ).toBeInTheDocument()
  })

  it('group_titles_in_accent_ink', async () => {
    renderMe('owner')
    await screen.findByRole('heading', { name: ko.me.home })
    const headings = screen.getAllByRole('heading', { level: 2 })
    expect(headings).toHaveLength(4)
    for (const heading of headings) {
      expect(heading).toHaveClass('text-xs', 'font-semibold', 'text-accent-ink')
      const section = heading.closest('section')
      if (!section) throw new Error('그룹 없음')
      // 그룹 사이와 항목 사이 선 없음, 바탕 한 색.
      expect(section).not.toHaveClass('border-t')
      const list = section.querySelector('ul')
      if (!list) throw new Error('목록 없음')
      expect(list).not.toHaveClass('divide-y')
      expect(list).not.toHaveClass('bg-card')
      expect(section.parentElement).not.toHaveClass('bg-muted')
    }
    const logout = screen.getByRole('button', { name: '로그아웃' })
    expect(logout).not.toHaveClass('bg-card')
    expect(logout.closest('section')).not.toHaveClass('border-t')
  })

  it('title_and_my_card', async () => {
    renderMe('owner')
    const me = userFixture('owner')
    expect(
      await screen.findByRole('heading', { level: 1, name: '설정' }),
    ).toBeVisible()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    const card = screen.getByRole('link', {
      name: `${me.display_name} 관리자`,
    })
    expect(card).toHaveAttribute('href', '/settings/profile')
    // 긴 이름은 두 줄까지.
    expect(within(card).getByText(me.display_name)).toHaveClass('line-clamp-2')
    // 아이디는 프로필 화면에서.
    expect(screen.queryByText(`@${me.username}`)).toBeNull()
  })

  it('logout_from_me', async () => {
    const { user, router } = renderMe('guardian')
    await user.click(await screen.findByRole('button', { name: '로그아웃' }))
    await waitFor(() => {
      expect(router.state.location.href).toBe('/login')
    })
  })

  it('app_version_shown', async () => {
    renderMe('family')
    expect(await screen.findByText(/^앱 버전 \d+\.\d+\.\d+/)).toBeVisible()
  })

  it('subpage_back_without_history', async () => {
    const { user, router } = renderMe('family', '/settings/devices')
    await user.click(await screen.findByRole('button', { name: '뒤로' }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/settings')
    })
  })

  it('back_pops_history', async () => {
    const { user, router } = renderMe('family')
    await user.click(await screen.findByRole('link', { name: '로그인한 기기' }))
    await screen.findByRole('heading', {
      name: '내 계정 로그인한 기기',
      level: 1,
    })
    const length = window.history.length
    await user.click(screen.getByRole('button', { name: '뒤로' }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/settings')
    })
    expect(window.history.length).toBe(length)
  })

  it.each(['/settings/backup', '/settings/general', '/settings/media'])(
    'system_pages_owner_only %s',
    async (path) => {
      const { router } = renderMe('guardian', path)
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/settings')
      })
    },
  )
})
