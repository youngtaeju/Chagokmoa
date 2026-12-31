import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role } from '@/api/types'
import { initI18n } from '@/i18n'
import ko from '@/locales/ko.json'
import { json, mockFetch } from '@/test/fetch'
import {
  apiError,
  assetSummaryFixture,
  emptyFeedRoutes,
  settingsFixture,
  userFixture,
} from '@/test/fixtures'
import { renderApp } from '@/test/router'
import { excludedKey } from './useExcluded'

beforeEach(() => {
  initI18n('ko')
})

afterEach(() => {
  // 알림 상태는 모듈 전역. 다음 테스트로 새지 않게.
  toast.dismiss()
  cleanup()
  vi.restoreAllMocks()
})

// 서버의 제외 목록. 제외와 되돌리기 요청이 ids 를 바꿈. hold: 응답을 막아 둘 promise.
function setup({
  ids = ['a', 'b', 'c'],
  similar = [],
  role = 'owner',
  path = '/settings/frames/excluded',
  extra = {},
}: {
  ids?: string[]
  similar?: string[]
  role?: Role
  path?: string
  extra?: Parameters<typeof mockFetch>[0]
} = {}) {
  let current = ids
  const excluded: string[][] = []
  const included: string[][] = []
  const pickerQueries: Record<string, string>[] = []
  const hold: {
    list?: Promise<void>
    include?: Promise<void>
    picker?: Promise<void>
  } = {}
  const read = async (req: Request) =>
    ((await req.json()) as { asset_ids: string[] }).asset_ids
  mockFetch({
    ...emptyFeedRoutes,
    'GET /api/auth/me': () => json(200, { user: userFixture(role) }),
    'GET /api/auth/status': () =>
      json(200, { signup_open: false, mail_enabled: false, oidc: null }),
    'GET /api/settings': () => json(200, settingsFixture),
    'GET /api/albums': () => json(200, []),
    'GET /api/frames': () => json(200, { frames: [] }),
    'GET /api/frames/excluded': async () => {
      await hold.list
      return json(200, {
        items: current.map((id) => ({
          ...assetSummaryFixture(id),
          excluded_at: '2026-12-22T03:00:00Z',
        })),
        next_cursor: null,
      })
    },
    'POST /api/frames/excluded': async (req) => {
      const body = await read(req)
      excluded.push(body)
      current = [...body, ...current]
      return json(200, { similar_ids: excluded.length === 1 ? similar : [] })
    },
    'POST /api/frames/excluded/remove': async (req) => {
      const body = await read(req)
      included.push(body)
      await hold.include
      current = current.filter((id) => !body.includes(id))
      return json(204, null)
    },
    'GET /api/assets': async (req) => {
      const query = Object.fromEntries(new URL(req.url).searchParams)
      pickerQueries.push(query)
      await hold.picker
      return json(200, {
        items: ['x', 'y', 'z']
          .filter(
            (id) => query.frame_excluded !== 'false' || !current.includes(id),
          )
          .map((id) => assetSummaryFixture(id)),
        next_cursor: null,
      })
    },
    ...extra,
  })
  return { ...renderApp(path), excluded, included, pickerQueries, hold }
}

type User = ReturnType<typeof setup>['user']

async function tiles(role: 'link' | 'button') {
  const list = await screen.findByRole('list', {
    name: ko.frames.excludedTitle,
  })
  return within(list).findAllByRole(role)
}

async function clickTile(user: User, index: number) {
  const tile = (await tiles('button'))[index]
  if (!tile) throw new Error('타일 없음')
  await user.click(tile)
}

async function startSelect(user: User) {
  await user.click(
    await screen.findByRole('button', { name: ko.albums.select }),
  )
}

function deferred() {
  let resolve: () => void = () => undefined
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

async function openPicker(user: User) {
  await user.click(
    await screen.findByRole('button', { name: ko.frames.excludedPick }),
  )
  const sheet = await screen.findByRole('dialog', {
    name: ko.stories.pickTitle,
  })
  const items = await within(sheet).findAllByRole('button', { name: /^사진,/ })
  return { sheet, items }
}

describe('ExcludedPage', () => {
  it('opens_from_frames_page', async () => {
    const { user, router } = setup({ path: '/settings/frames' })
    await user.click(
      await screen.findByRole('link', { name: ko.frames.excludedTitle }),
    )
    expect(await screen.findByText(ko.frames.excludedIntro)).toBeVisible()
    expect(router.state.location.pathname).toBe('/settings/frames/excluded')
    expect(
      screen.getByRole('heading', { level: 1, name: ko.frames.excludedTitle }),
    ).toBeVisible()
    expect(await tiles('link')).toHaveLength(3)
  })

  // 직접 진입하면 뒤로 버튼은 디지털 액자 화면으로.
  it('back_goes_to_frames_page', async () => {
    const { user, router } = setup()
    await user.click(await screen.findByRole('button', { name: ko.me.back }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/settings/frames')
    })
    expect(await screen.findByText(ko.frames.empty)).toBeInTheDocument()
  })

  it('empty_state', async () => {
    setup({ ids: [] })
    expect(await screen.findByText(ko.frames.excludedEmpty)).toBeVisible()
    expect(
      screen.getByRole('button', { name: ko.frames.excludedPick }),
    ).toBeEnabled()
    expect(screen.queryByRole('button', { name: ko.albums.select })).toBeNull()
  })

  it('pick_excludes_photos', async () => {
    const { user, excluded, pickerQueries } = setup({
      ids: ['a'],
      similar: ['s1', 's2'],
    })
    expect(await tiles('link')).toHaveLength(1)
    const { sheet, items } = await openPicker(user)
    // 영상도 후보.
    expect(pickerQueries).toEqual([{ limit: '100', frame_excluded: 'false' }])
    const [x, , z] = items
    if (!x || !z) throw new Error('타일 없음')
    await user.click(x)
    await user.click(z)
    await user.click(within(sheet).getByRole('button', { name: '2장 고르기' }))
    expect(await screen.findByText(ko.frames.excluded)).toBeInTheDocument()
    expect(excluded).toEqual([['x', 'z']])
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(async () => {
      expect(await tiles('link')).toHaveLength(3)
    })

    // sonner 의 pointerdown 이 jsdom 미구현 setPointerCapture 호출. click 만 발생.
    fireEvent.click(
      screen.getByRole('button', { name: '비슷한 사진 2장도 제외' }),
    )
    await waitFor(() => {
      expect(excluded).toEqual([
        ['x', 'z'],
        ['s1', 's2'],
      ])
    })
    await waitFor(async () => {
      expect(await tiles('link')).toHaveLength(5)
    })
  })

  // 다시 열면 새로 조회. 응답 전에도 옛 목록은 안 보임.
  it('reopened_picker_reflects_changes', async () => {
    const { user, pickerQueries, hold } = setup({ ids: ['y'] })
    const first = await openPicker(user)
    expect(first.items).toHaveLength(2)
    const [x] = first.items
    if (!x) throw new Error('타일 없음')
    await user.click(x)
    await user.click(
      within(first.sheet).getByRole('button', { name: '1장 고르기' }),
    )
    expect(await screen.findByText(ko.frames.excluded)).toBeInTheDocument()

    const response = deferred()
    hold.picker = response.promise
    await user.click(
      screen.getByRole('button', { name: ko.frames.excludedPick }),
    )
    const sheet = await screen.findByRole('dialog', {
      name: ko.stories.pickTitle,
    })
    expect(within(sheet).getByText(ko.common.loading)).toBeInTheDocument()
    expect(within(sheet).queryByRole('button', { name: /^사진,/ })).toBeNull()
    response.resolve()
    expect(
      await within(sheet).findAllByRole('button', { name: /^사진,/ }),
    ).toHaveLength(1)
    expect(pickerQueries).toHaveLength(2)
    await user.click(
      within(sheet).getByRole('button', { name: ko.common.close }),
    )

    // 되돌린 사진은 다시 후보.
    await startSelect(user)
    await clickTile(user, 0)
    await clickTile(user, 1)
    await user.click(
      screen.getByRole('button', { name: '액자에 다시 보이기 (2)' }),
    )
    expect(await screen.findByText(ko.frames.included)).toBeInTheDocument()
    expect((await openPicker(user)).items).toHaveLength(3)
    expect(pickerQueries).toHaveLength(3)
  })

  it('picker_empty_when_all_excluded', async () => {
    const { user } = setup({ ids: ['x', 'y', 'z'] })
    await user.click(
      await screen.findByRole('button', { name: ko.frames.excludedPick }),
    )
    const sheet = await screen.findByRole('dialog', {
      name: ko.stories.pickTitle,
    })
    expect(
      await within(sheet).findByText(ko.stories.pickEmptyAll),
    ).toBeVisible()
  })

  it('pick_nothing_sends_nothing', async () => {
    const { user, excluded } = setup()
    const { sheet } = await openPicker(user)
    await user.click(within(sheet).getByRole('button', { name: '0장 고르기' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(excluded).toEqual([])
  })

  it('select_and_include', async () => {
    const { user, included } = setup()
    await user.click(
      await screen.findByRole('button', { name: ko.albums.select }),
    )
    expect(screen.getByRole('button', { name: ko.common.cancel })).toHaveFocus()
    expect(
      screen.getByRole('button', { name: '액자에 다시 보이기 (0)' }),
    ).toBeDisabled()
    // 고르기 중에는 제외할 사진 고르기 숨김.
    expect(
      screen.queryByRole('button', { name: ko.frames.excludedPick }),
    ).toBeNull()

    // 취소하면 선택 버림.
    await clickTile(user, 0)
    await user.click(screen.getByRole('button', { name: ko.common.cancel }))
    expect(await tiles('link')).toHaveLength(3)
    const select = screen.getByRole('button', { name: ko.albums.select })
    expect(select).toHaveFocus()

    await user.click(select)
    await clickTile(user, 0)
    await clickTile(user, 2)
    await user.click(
      screen.getByRole('button', { name: '액자에 다시 보이기 (2)' }),
    )
    expect(await screen.findByText(ko.frames.included)).toBeInTheDocument()
    expect(included).toEqual([['a', 'c']])
    await waitFor(async () => {
      expect(await tiles('link')).toHaveLength(1)
    })
    // 목록이 줄어든 뒤에도 포커스 유지.
    expect(screen.getByRole('button', { name: ko.albums.select })).toHaveFocus()
  })

  // 재조회로 목록이 비면 고르기 버튼이 사라짐. 남는 버튼으로 포커스.
  it('include_all_moves_focus_to_pick', async () => {
    const { user, hold } = setup({ ids: ['a'] })
    await startSelect(user)
    await clickTile(user, 0)
    const list = deferred()
    hold.list = list.promise
    await user.click(
      screen.getByRole('button', { name: '액자에 다시 보이기 (1)' }),
    )
    expect(
      await screen.findByRole('button', { name: ko.albums.select }),
    ).toHaveFocus()
    list.resolve()
    expect(await screen.findByText(ko.frames.excludedEmpty)).toBeVisible()
    expect(
      screen.getByRole('button', { name: ko.frames.excludedPick }),
    ).toHaveFocus()
  })

  it('include_all_keeps_moved_focus', async () => {
    const { user, hold } = setup({ ids: ['a'] })
    await startSelect(user)
    await clickTile(user, 0)
    const list = deferred()
    hold.list = list.promise
    await user.click(
      screen.getByRole('button', { name: '액자에 다시 보이기 (1)' }),
    )
    await screen.findByRole('button', { name: ko.albums.select })
    const back = screen.getByRole('button', { name: ko.me.back })
    back.focus()
    list.resolve()
    expect(await screen.findByText(ko.frames.excludedEmpty)).toBeVisible()
    expect(back).toHaveFocus()
  })

  // 고르기 중 다른 곳에서 전부 되돌려져 목록이 빈 경우.
  it('cancel_on_empty_list_moves_focus_to_pick', async () => {
    const { user, queryClient } = setup({ ids: ['a'] })
    await startSelect(user)
    queryClient.setQueryData(excludedKey, {
      pages: [{ items: [], next_cursor: null }],
      pageParams: [undefined],
    })
    expect(await screen.findByText(ko.frames.excludedEmpty)).toBeVisible()
    await user.click(screen.getByRole('button', { name: ko.common.cancel }))
    expect(
      screen.getByRole('button', { name: ko.frames.excludedPick }),
    ).toHaveFocus()
  })

  it('pending_include_locks_selection', async () => {
    const { user, included, hold } = setup()
    await startSelect(user)
    await clickTile(user, 0)
    const response = deferred()
    hold.include = response.promise
    await user.click(
      screen.getByRole('button', { name: '액자에 다시 보이기 (1)' }),
    )
    await waitFor(() => {
      expect(included).toEqual([['a']])
    })
    await clickTile(user, 0)
    await clickTile(user, 1)
    await user.click(screen.getByRole('button', { name: ko.common.cancel }))
    expect(
      (await tiles('button')).map((el) => el.getAttribute('aria-pressed')),
    ).toEqual(['true', 'false', 'false'])
    expect(
      screen.getByRole('button', { name: '액자에 다시 보이기 (1)' }),
    ).toBeDisabled()
    response.resolve()
    await waitFor(async () => {
      expect(await tiles('link')).toHaveLength(2)
    })
  })

  it('include_failure_keeps_selection', async () => {
    const { user } = setup({
      extra: {
        'POST /api/frames/excluded/remove': () =>
          apiError(400, 'request.invalidBody'),
      },
    })
    await user.click(
      await screen.findByRole('button', { name: ko.albums.select }),
    )
    await clickTile(user, 1)
    await user.click(
      screen.getByRole('button', { name: '액자에 다시 보이기 (1)' }),
    )
    expect(
      await screen.findByText(ko.errors.request.invalidBody),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '액자에 다시 보이기 (1)' }),
    ).toBeEnabled()
    expect((await tiles('button'))[1]).toHaveAttribute('aria-pressed', 'true')
    // 다시 고르기와 취소 가능.
    await clickTile(user, 0)
    expect(
      screen.getByRole('button', { name: '액자에 다시 보이기 (2)' }),
    ).toBeEnabled()
    expect(screen.getByRole('button', { name: ko.common.cancel })).toBeEnabled()
  })

  it('tile_opens_viewer_in_timeline_order', async () => {
    setup()
    expect((await tiles('link'))[0]).toHaveAttribute('href', '/photos/a')
  })

  it('offline_disables_writes', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    setup()
    expect(
      await screen.findByRole('button', { name: ko.albums.select }),
    ).toBeDisabled()
    expect(
      screen.getByRole('button', { name: ko.frames.excludedPick }),
    ).toBeDisabled()
  })

  it('guardian_sees_list', async () => {
    const { router } = setup({ role: 'guardian' })
    expect(await tiles('link')).toHaveLength(3)
    expect(router.state.location.pathname).toBe('/settings/frames/excluded')
  })

  it('family_is_redirected', async () => {
    const { router } = setup({ role: 'family' })
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/settings')
    })
    // 설정 화면의 조회 요청이 테스트 안에서 끝나게.
    expect(
      await screen.findByRole('heading', { level: 2, name: ko.me.account }),
    ).toBeInTheDocument()
  })
})
