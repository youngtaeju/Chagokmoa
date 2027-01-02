import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setNetworkDown } from '@/api/client'
import { clearPreviousUserData } from '@/auth/session'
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
import { isKnownOff, unsubscribeBrowserOnly } from './device'

const KEY = 'cgm.push.prompt'
const DAY = 24 * 60 * 60 * 1000
const ENDPOINT = 'https://fcm.googleapis.com/a'
const { prompt } = ko.push

beforeEach(() => {
  initI18n('ko')
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function render(extra: Parameters<typeof mockFetch>[0] = {}, path = '/') {
  mockFetch({
    ...emptyFeedRoutes,
    'GET /api/auth/me': () => json(200, { user: userFixture('family') }),
    'GET /api/settings': () => json(200, settingsFixture),
    'GET /api/notifications': () =>
      json(200, { items: [], next_cursor: null, seen_at: null }),
    'POST /api/notifications/seen': () => new Response(null, { status: 204 }),
    'GET /api/push/prefs': () => json(200, {}),
    'GET /api/push/key': () => json(200, { public_key: 'AAAA' }),
    'GET /api/push/subscription': () => json(200, { endpoint: ENDPOINT }),
    'PUT /api/push/subscription': () => json(204, null),
    'DELETE /api/push/subscription': () => json(204, null),
    ...extra,
  })
  return renderApp(path)
}

const card = () => screen.queryByRole('region', { name: prompt.text })
const findCard = () => screen.findByRole('region', { name: prompt.text })
const button = (name: string) => screen.getByRole('button', { name })

// 홈이 뜨고 기기 확인까지 끝난 시점.
async function settle() {
  await screen.findByRole('heading', { name: ko.nav.home, level: 1 })
  await act(() => new Promise((r) => setTimeout(r, 50)))
}

function setPermission(result: NotificationPermission) {
  const n = Notification as unknown as {
    permission: NotificationPermission
    requestPermission: () => Promise<NotificationPermission>
  }
  n.requestPermission = () => {
    n.permission = result
    return Promise.resolve(result)
  }
}

// 기기 확인을 멈춰 둠. 확인 큐는 테스트 간 공유라 반드시 해제.
function holdCheck(getRegistration: ReturnType<typeof vi.fn>): () => void {
  let release: () => void = () => undefined
  getRegistration.mockReturnValue(
    new Promise((resolve) => {
      release = () => {
        resolve(undefined)
      }
    }),
  )
  return () => {
    release()
  }
}

function stubIos(secure: boolean) {
  vi.stubGlobal('navigator', {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
    maxTouchPoints: 5,
    onLine: true,
  })
  vi.stubGlobal('isSecureContext', secure)
}

describe('PushPromptCard 보이는 조건', () => {
  it('shows_when_off', async () => {
    installPush({ current: null })
    render()
    expect(await findCard()).toHaveTextContent(prompt.hint)
    expect(button(prompt.on)).toBeInTheDocument()
  })

  it('hidden_when_on', async () => {
    installPush({ current: fakeSub(ENDPOINT) })
    render()
    await settle()
    expect(card()).toBeNull()
  })

  it('hidden_while_checking', async () => {
    installPush({ current: fakeSub(ENDPOINT) })
    let release: () => void = () => undefined
    render({
      'GET /api/push/subscription': () =>
        new Promise((resolve) => {
          release = () => {
            resolve(json(200, { endpoint: null }))
          }
        }),
    })
    await settle()
    expect(card()).toBeNull()
    release()
    expect(await findCard()).toBeInTheDocument()
  })

  // 홈 왕복 때 카드가 늦게 끼어들면 복원된 스크롤이 밀림.
  it('shown_at_once_when_known_off', async () => {
    const { getRegistration } = installPush({ current: null })
    const { router } = render()
    await findCard()
    await act(() => router.navigate({ to: '/notifications' }))
    expect(card()).toBeNull()
    // 다시 확인하는 중에도 표시.
    const release = holdCheck(getRegistration)
    await act(() => router.navigate({ to: '/' }))
    await settle()
    const shown = card()
    release()
    expect(shown).not.toBeNull()
  })

  it('not_shown_while_checking_after_turning_on', async () => {
    const sub = fakeSub(ENDPOINT)
    const { pushManager, getRegistration } = installPush({
      current: null,
      subscribeResult: sub,
    })
    const { user, router } = render({
      'GET /api/auth/status': () =>
        json(200, { signup_open: false, mail_enabled: false, oidc: null }),
    })
    await findCard()
    await user.click(button(prompt.on))
    await waitFor(() => {
      expect(card()).toBeNull()
    })
    pushManager.getSubscription.mockResolvedValue(sub)
    // 기기 확인이 없는 화면 경유. 확인이 기억을 고쳐 주지 않게.
    await act(() => router.navigate({ to: '/settings/appearance' }))
    const release = holdCheck(getRegistration)
    await act(() => router.navigate({ to: '/' }))
    await settle()
    const shown = card()
    release()
    expect(shown).toBeNull()
  })

  it('known_off_forgotten_on_logout', async () => {
    installPush({ current: null })
    const { queryClient } = render()
    await findCard()
    expect(isKnownOff()).toBe(true)
    clearPreviousUserData(queryClient, 'me')
    expect(isKnownOff()).toBe(false)
  })

  it('hidden_when_browser_offline', async () => {
    installPush({ current: null })
    Object.assign(navigator, { onLine: false })
    render()
    await settle()
    expect(card()).toBeNull()
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    expect(await findCard()).toBeInTheDocument()
  })

  it('hidden_when_server_unreachable', async () => {
    installPush({ current: null })
    render()
    await findCard()
    act(() => {
      setNetworkDown(true)
    })
    expect(card()).toBeNull()
  })

  it('hidden_when_check_failed', async () => {
    const sub = fakeSub(ENDPOINT)
    installPush({ current: sub })
    render({
      'GET /api/push/subscription': () => apiError(500, 'server.internal'),
    })
    await settle()
    expect(card()).toBeNull()
    expect(sub.unsubscribe).not.toHaveBeenCalled()
  })

  it('hidden_when_denied', async () => {
    installPush({ current: null, permission: 'denied' })
    render()
    await settle()
    expect(card()).toBeNull()
  })

  it('hidden_when_unsupported', async () => {
    render()
    await settle()
    expect(card()).toBeNull()
  })

  it('ios_shows_install_guide_without_enable_button', async () => {
    stubIos(true)
    const { user } = render()
    expect(
      await screen.findByRole('region', { name: prompt.iosText }),
    ).toHaveTextContent(prompt.iosHint)
    expect(screen.queryByRole('button', { name: prompt.on })).toBeNull()
    await user.click(button(prompt.never))
    expect(screen.queryByText(prompt.iosText)).toBeNull()
    expect(localStorage.getItem(KEY)).toBe('never')
  })

  // http 주소는 홈 화면에 추가해도 푸시 불가.
  it('ios_hidden_on_insecure_address', async () => {
    stubIos(false)
    render()
    await settle()
    expect(screen.queryByText(prompt.iosText)).toBeNull()
  })
})

describe('PushPromptCard 켜기', () => {
  it('turn_on_hides_and_clears_record', async () => {
    const { subscribe } = installPush({ current: null })
    localStorage.setItem(KEY, String(Date.now() - 1))
    const { user } = render()
    await findCard()
    await user.click(button(prompt.on))
    await waitFor(() => {
      expect(card()).toBeNull()
    })
    expect(subscribe).toHaveBeenCalled()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('permission_prompt_dismissed_keeps_card_without_error', async () => {
    const { subscribe } = installPush({ current: null })
    setPermission('default')
    const { user } = render()
    await findCard()
    await user.click(button(prompt.on))
    await waitFor(() => {
      expect(button(prompt.on)).toBeEnabled()
    })
    expect(card()).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(subscribe).not.toHaveBeenCalled()
  })

  // iOS 는 누름 직후에만 권한 창 허용. 앞에 await 가 끼면 실패.
  it('asks_permission_synchronously_on_click', async () => {
    installPush({ current: null })
    render()
    await findCard()
    const ask = vi.spyOn(Notification, 'requestPermission')
    fireEvent.click(button(prompt.on))
    expect(ask).toHaveBeenCalledOnce()
    await waitFor(() => {
      expect(card()).toBeNull()
    })
  })

  it('button_disabled_while_turning_on', async () => {
    installPush({ current: null })
    let release: () => void = () => undefined
    const { user } = render({
      'PUT /api/push/subscription': () =>
        new Promise((resolve) => {
          release = () => {
            resolve(json(204, null))
          }
        }),
    })
    await findCard()
    await user.click(button(prompt.on))
    expect(button(prompt.on)).toBeDisabled()
    await act(() => new Promise((r) => setTimeout(r, 20)))
    release()
    await waitFor(() => {
      expect(card()).toBeNull()
    })
  })

  it('permission_denied_hides_card', async () => {
    installPush({ current: null })
    setPermission('denied')
    const { user } = render()
    await findCard()
    await user.click(button(prompt.on))
    await waitFor(() => {
      expect(card()).toBeNull()
    })
  })

  it('failure_shows_error_and_retry_works', async () => {
    installPush({ current: null })
    let fail = true
    const { user } = render({
      'PUT /api/push/subscription': () =>
        fail ? apiError(500, 'server.internal') : json(204, null),
    })
    await findCard()
    await user.click(button(prompt.on))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      ko.errors.server.internal,
    )
    fail = false
    await user.click(button(prompt.on))
    await waitFor(() => {
      expect(card()).toBeNull()
    })
  })

  // 누른 결과가 말없이 사라지지 않게 연결 오류도 카드에 표시.
  it('network_failure_shows_error', async () => {
    installPush({ current: null })
    const { user } = render({
      'GET /api/push/key': () => {
        throw new TypeError('Failed to fetch')
      },
    })
    await findCard()
    await user.click(button(prompt.on))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      ko.errors.network.offline,
    )
    expect(card()).toBeInTheDocument()
  })
})

describe('PushPromptCard 닫기 기록', () => {
  it('later_hides_for_seven_days', async () => {
    installPush({ current: null })
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
    const start = Date.now()
    const { user } = render()
    await findCard()
    await user.click(button(prompt.later))
    expect(card()).toBeNull()
    cleanup()

    vi.setSystemTime(start + 6 * DAY)
    render()
    await settle()
    expect(card()).toBeNull()
    cleanup()

    vi.setSystemTime(start + 7 * DAY)
    render()
    expect(await findCard()).toBeInTheDocument()
  })

  // 기기 시계가 미래일 때 닫은 기록. 시계를 바로잡으면 무효.
  it('later_record_beyond_seven_days_is_ignored', async () => {
    installPush({ current: null })
    localStorage.setItem(KEY, String(Date.now() + 8 * DAY))
    render()
    expect(await findCard()).toBeInTheDocument()
  })

  it('never_stays_hidden', async () => {
    installPush({ current: null })
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
    const { user } = render()
    await findCard()
    await user.click(button(prompt.never))
    expect(card()).toBeNull()
    cleanup()

    vi.setSystemTime(Date.now() + 365 * DAY)
    render()
    await settle()
    expect(card()).toBeNull()
  })

  it('closes_without_storage', async () => {
    installPush({ current: null })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    const { user } = render()
    await findCard()
    await user.click(button(prompt.later))
    expect(card()).toBeNull()
  })

  it('turning_on_elsewhere_clears_record', async () => {
    installPush({ current: null })
    localStorage.setItem(KEY, 'never')
    const banner = render({}, '/notifications')
    await screen.findByText(ko.push.banner)
    await banner.user.click(button(ko.push.bannerOn))
    await waitFor(() => {
      expect(localStorage.getItem(KEY)).toBeNull()
    })
    cleanup()

    localStorage.setItem(KEY, 'never')
    const settings = render({}, '/settings/notifications')
    const sw = await screen.findByRole('switch', {
      name: ko.push.deviceToggle,
    })
    await waitFor(() => {
      expect(sw).toBeEnabled()
    })
    await settings.user.click(sw)
    await waitFor(() => {
      expect(localStorage.getItem(KEY)).toBeNull()
    })
  })

  it('turning_off_in_settings_records_never', async () => {
    installPush({ current: fakeSub(ENDPOINT) })
    const { user } = render({}, '/settings/notifications')
    const sw = await screen.findByRole('switch', {
      name: ko.push.deviceToggle,
    })
    await waitFor(() => {
      expect(sw).toBeChecked()
    })
    await user.click(sw)
    await waitFor(() => {
      expect(sw).not.toBeChecked()
    })
    expect(localStorage.getItem(KEY)).toBe('never')
  })

  it('turning_off_records_never_even_if_unsubscribe_fails', async () => {
    installPush({ current: fakeSub(ENDPOINT) })
    const { user } = render(
      {
        'DELETE /api/push/subscription': () => apiError(500, 'server.internal'),
      },
      '/settings/notifications',
    )
    const sw = await screen.findByRole('switch', {
      name: ko.push.deviceToggle,
    })
    await waitFor(() => {
      expect(sw).toBeChecked()
    })
    await user.click(sw)
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(localStorage.getItem(KEY)).toBe('never')
  })

  it('logout_unsubscribe_leaves_no_record', async () => {
    const sub = fakeSub(ENDPOINT)
    installPush({ current: sub })
    await unsubscribeBrowserOnly()
    expect(sub.unsubscribe).toHaveBeenCalled()
    expect(localStorage.getItem(KEY)).toBeNull()
  })
})
