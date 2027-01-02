import { onlineManager } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Asset, AssetSummary, Baby, Role } from '@/api/types'
import { initI18n } from '@/i18n'
import ko from '@/locales/ko.json'
import { json, mockFetch } from '@/test/fetch'
import { albumKey } from '@/albums/useAlbum'
import {
  albumFixture,
  apiError,
  assetFixture,
  assetSummaryFixture,
  babyFixture,
  commentFixture,
  dayFixture,
  milestoneFixture,
  settingsFixture,
  storyFixture,
  userFixture,
} from '@/test/fixtures'
import { renderApp } from '@/test/router'
import { assetKey } from '@/timeline/useTimeline'

beforeEach(() => {
  initI18n('ko')
  // jsdom 은 canvas 미구현. 미구현 경고 출력 방지.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => null,
  )
})

afterEach(() => {
  vi.restoreAllMocks()
  // sonner 는 모듈 상태라 남은 알림이 다음 테스트 화면에 다시 뜸.
  toast.dismiss()
})

type Routes = Parameters<typeof mockFetch>[0]

// 목록 [ids] 와 각 상세. 상세는 assets 로 덮어씀.
function renderViewer(opts: {
  path: string
  ids?: string[]
  role?: Role
  babies?: Baby[]
  assets?: Record<string, Asset>
  list?: () => AssetSummary[]
  extra?: Routes
}) {
  const ids = opts.ids ?? ['a', 'b', 'c']
  const detail: Routes = {}
  for (const id of ids) {
    detail[`GET /api/assets/${id}`] = () =>
      json(200, opts.assets?.[id] ?? assetFixture(id))
  }
  mockFetch({
    'GET /api/notifications/unread-count': () => json(200, { count: 0 }),
    'GET /api/auth/me': () =>
      json(200, { user: userFixture(opts.role ?? 'guardian') }),
    'GET /api/settings': () => json(200, settingsFixture),
    'GET /api/babies': () => json(200, opts.babies ?? [babyFixture()]),
    'GET /api/assets': () =>
      json(200, {
        items: opts.list?.() ?? ids.map((id) => assetSummaryFixture(id)),
        next_cursor: null,
      }),
    // 홈으로 닫을 때. 목록 앞 3장이 대표.
    'GET /api/memories': () => json(200, null),
    'GET /api/days': () =>
      json(200, {
        items: [
          dayFixture('2024-05-10', {
            photo_count: ids.length,
            preview: ids.slice(0, 3).map((id) => assetSummaryFixture(id)),
          }),
        ],
        next_cursor: null,
      }),
    'GET /api/users': () => json(200, { users: [userFixture('guardian')] }),
    ...detail,
    ...opts.extra,
  })
  return renderApp(opts.path)
}

// 상세 도착. 반응 버튼은 상세가 있어야 나옴.
function detailLoaded() {
  return screen.findByRole('button', { name: LIKE })
}

const LIKE = /^좋아요/

async function openInfo() {
  await clickMenu(userEvent.setup(), ko.viewer.info)
  return screen.findByRole('dialog', { name: ko.viewer.info })
}

describe('ViewerPage', () => {
  it('shows_avif_source_only_when_listed', async () => {
    renderViewer({
      path: '/photos/a',
      ids: ['a'],
      list: () => [
        assetSummaryFixture('a', {
          derivatives: {
            preview: { formats: ['webp'], width: 1600, height: 1200 },
          },
        }),
      ],
      assets: {
        a: assetFixture('a', {
          derivatives: {
            preview: { formats: ['webp'], width: 1600, height: 1200 },
          },
        }),
      },
    })
    await waitFor(() => {
      expect(
        document.querySelector('img[src="/api/assets/a/preview.webp"]'),
      ).not.toBeNull()
    })
    await detailLoaded()
    expect(document.querySelector('source[type="image/avif"]')).toBeNull()
    cleanup()

    renderViewer({
      path: '/photos/a',
      ids: ['a'],
      assets: {
        a: assetFixture('a', {
          derivatives: {
            preview: { formats: ['webp', 'avif'], width: 1600, height: 1200 },
          },
        }),
      },
    })
    await waitFor(() => {
      expect(
        document.querySelector('source[type="image/avif"]'),
      ).toHaveAttribute('srcset', '/api/assets/a/preview.avif')
    })
  })

  it('swipe_and_keys_navigate', async () => {
    const { router, user } = renderViewer({ path: '/photos/b' })
    const stage = await screen.findByRole('main')
    await waitFor(() => {
      expect(
        document.querySelector('img[src="/api/assets/b/preview.webp"]'),
      ).not.toBeNull()
    })

    await user.keyboard('{ArrowRight}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/c')
    })

    await user.keyboard('{ArrowLeft}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
    await user.keyboard('{ArrowLeft}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/a')
    })

    // 왼쪽으로 밀기 → 다음.
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 300, clientY: 200 })
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 200, clientY: 210 })
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })

    // 오른쪽으로 밀기 → 이전.
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 100, clientY: 200 })
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 200, clientY: 200 })
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/a')
    })

    // 60px 미만 또는 세로가 더 큰 이동은 무시.
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 300, clientY: 200 })
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 250, clientY: 200 })
    fireEvent.pointerDown(stage, { pointerId: 1, clientX: 300, clientY: 100 })
    fireEvent.pointerUp(stage, { pointerId: 1, clientX: 200, clientY: 300 })
    await new Promise((r) => setTimeout(r, 50))
    expect(router.state.location.pathname).toBe('/photos/a')
  })

  it('loads_next_page_at_list_end', async () => {
    const cursors: (string | null)[] = []
    const { router, user } = renderViewer({
      path: '/photos/b',
      extra: {
        'GET /api/assets': (req) => {
          const cursor = new URL(req.url).searchParams.get('cursor')
          cursors.push(cursor)
          return cursor === 'c1'
            ? json(200, {
                items: [assetSummaryFixture('c')],
                next_cursor: null,
              })
            : json(200, {
                items: [assetSummaryFixture('a'), assetSummaryFixture('b')],
                next_cursor: 'c1',
              })
        },
      },
    })

    await waitFor(() => {
      expect(cursors).toEqual([null, 'c1'])
    })
    await user.keyboard('{ArrowRight}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/c')
    })
    expect(cursors).toEqual([null, 'c1'])
  })

  it('trashed_asset_does_not_walk_timeline', async () => {
    const cursors: (string | null)[] = []
    renderViewer({
      path: '/photos/x',
      ids: ['x'],
      assets: { x: assetFixture('x', { deleted_at: '2024-06-01T00:00:00Z' }) },
      extra: {
        'GET /api/assets': (req) => {
          cursors.push(new URL(req.url).searchParams.get('cursor'))
          return json(200, {
            items: [assetSummaryFixture('a'), assetSummaryFixture('b')],
            next_cursor: 'c1',
          })
        },
      },
    })

    // 목록에 없는 사진이라 제목은 상세에서 옴. 휴지통 사진은 반응 버튼 없음.
    await screen.findByText(/^2024년 5월/)
    await new Promise((r) => setTimeout(r, 50))
    expect(cursors).toEqual([null])
  })

  it('finds_neighbors_beyond_first_page', async () => {
    const first = Array.from({ length: 100 }, (_, i) =>
      assetSummaryFixture(`p${String(i)}`),
    )
    const second = ['z1', 'z2', 'z3'].map((id) => assetSummaryFixture(id))
    const { router, user } = renderViewer({
      path: '/photos/z2',
      ids: ['z1', 'z2', 'z3'],
      extra: {
        'GET /api/assets': (req) =>
          new URL(req.url).searchParams.get('cursor')
            ? json(200, { items: second, next_cursor: null })
            : json(200, { items: first, next_cursor: 'c1' }),
      },
    })

    const prev = await screen.findByRole('button', { name: ko.viewer.prev })
    expect(screen.getByRole('button', { name: ko.viewer.next })).toBeVisible()
    await user.click(prev)
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/z1')
    })
  })

  it('family_sees_no_edit_controls', async () => {
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      role: 'family',
    })
    await detailLoaded()
    // 아래 막대는 좋아요, 댓글뿐.
    expect(screen.queryByRole('link')).toBeNull()

    await user.click(screen.getByRole('button', { name: ko.viewer.more }))
    const menu = await screen.findByRole('menu')
    const download = within(menu).getByRole('menuitem', {
      name: ko.viewer.downloadOriginal,
    })
    expect(download).toHaveAttribute('href', '/api/assets/a/original')
    expect(download).toHaveAttribute('download', 'IMG_0001.JPG')
    expect(
      within(menu).queryByRole('menuitem', { name: ko.viewer.trash }),
    ).toBeNull()
    await user.keyboard('{Escape}')

    const info = await openInfo()
    expect(
      within(info).queryByRole('button', { name: ko.viewer.editCaption }),
    ).toBeNull()
    expect(
      within(info).queryByRole('button', { name: ko.viewer.editTakenAt }),
    ).toBeNull()
    expect(
      within(info).queryByRole('button', { name: ko.viewer.editBabies }),
    ).toBeNull()
    expect(
      within(info).queryByRole('button', { name: ko.viewer.setAvatar }),
    ).toBeNull()
  })

  it('shows_taken_at_in_instance_zone_with_source', async () => {
    renderViewer({
      path: '/photos/a',
      ids: ['a'],
      assets: {
        a: assetFixture('a', {
          taken_at: '2024-05-01T16:30:00Z',
          taken_at_source: 'file_mtime',
          camera_make: 'Apple',
          camera_model: 'iPhone 15 Pro',
        }),
      },
    })
    const info = await openInfo()

    expect(await within(info).findByText(/2024년 5월 2일/)).toBeInTheDocument()
    expect(
      within(info).getByText(
        `${ko.viewer.sourceLabel}: ${ko.viewer.source.file_mtime}`,
      ),
    ).toBeInTheDocument()
    expect(within(info).getByText('Apple iPhone 15 Pro')).toBeInTheDocument()
  })

  it('trash_then_undo', async () => {
    const calls: string[] = []
    const { router, user } = renderViewer({
      path: '/photos/a',
      ids: ['a', 'b'],
      extra: {
        'DELETE /api/assets/a': () => {
          calls.push('delete')
          return json(204, null)
        },
        'POST /api/assets/a/restore': () => {
          calls.push('restore')
          return json(200, assetFixture('a'))
        },
      },
    })
    await clickMenuWhenReady(user, ko.viewer.trash)
    const confirm = await screen.findByRole('dialog', {
      name: ko.viewer.trashTitle,
    })
    await user.click(
      within(confirm).getByRole('button', { name: ko.viewer.trash }),
    )

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
    expect(await screen.findByText(ko.viewer.trashed)).toBeInTheDocument()
    // sonner 의 pointerdown 이 jsdom 미구현 setPointerCapture 호출. click 만 발생.
    fireEvent.click(screen.getByRole('button', { name: ko.viewer.undo }))

    await waitFor(() => {
      expect(calls).toEqual(['delete', 'restore'])
    })
    expect(await screen.findByText(ko.viewer.restored)).toBeInTheDocument()
  })

  it('caption_edit_sends_patch', async () => {
    let body: unknown
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      extra: {
        'PATCH /api/assets/a': async (req) => {
          body = await req.json()
          return json(200, assetFixture('a', { caption: '첫 걸음' }))
        },
      },
    })
    const info = await openInfo()

    await user.click(
      within(info).getByRole('button', { name: ko.viewer.editCaption }),
    )
    await user.type(
      within(info).getByRole('textbox', { name: ko.viewer.caption }),
      '  첫 걸음  ',
    )
    await user.click(within(info).getByRole('button', { name: ko.common.save }))

    await waitFor(() => {
      expect(body).toEqual({ caption: '  첫 걸음  ' })
    })
    expect(await within(info).findByText('첫 걸음')).toBeInTheDocument()
  })

  it('taken_at_edit_sends_utc', async () => {
    let body: unknown
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      assets: { a: assetFixture('a', { taken_at: '2024-05-10T03:00:00Z' }) },
      extra: {
        'PATCH /api/assets/a': async (req) => {
          body = await req.json()
          return json(200, assetFixture('a'))
        },
      },
    })
    const info = await openInfo()

    await user.click(
      await within(info).findByRole('button', { name: ko.viewer.editTakenAt }),
    )
    const input = within(info).getByLabelText(ko.viewer.takenAt)
    expect(input).toHaveValue('2024-05-10T12:00')
    expect(
      within(info).getByText(`${ko.viewer.timezone}: Asia/Seoul`),
    ).toBeInTheDocument()
    fireEvent.change(input, { target: { value: '2024-05-09T08:30' } })
    await user.click(within(info).getByRole('button', { name: ko.common.save }))

    await waitFor(() => {
      expect(body).toEqual({ taken_at: '2024-05-08T23:30:00.000Z' })
    })
  })

  it('baby_tags_edit_puts_ids', async () => {
    const first = babyFixture()
    const second = babyFixture({
      id: '00000000-0000-4000-8000-0000000000b2',
      name: '바다',
      sort_order: 1,
    })
    let body: unknown
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      babies: [first, second],
      assets: { a: assetFixture('a', { baby_ids: [second.id] }) },
      extra: {
        'PUT /api/assets/a/babies': async (req) => {
          body = await req.json()
          return json(
            200,
            assetFixture('a', { baby_ids: [first.id, second.id] }),
          )
        },
      },
    })
    const info = await openInfo()
    expect(await within(info).findByText('바다')).toBeInTheDocument()

    await user.click(
      within(info).getByRole('button', { name: ko.viewer.editBabies }),
    )
    expect(within(info).getByRole('checkbox', { name: '바다' })).toBeChecked()
    await user.click(within(info).getByRole('checkbox', { name: '하늘' }))
    await user.click(within(info).getByRole('button', { name: ko.common.save }))

    await waitFor(() => {
      expect(body).toEqual({ baby_ids: [first.id, second.id] })
    })
  })

  it('retry_failed', async () => {
    let state: Asset = assetFixture('a', {
      status: 'failed',
      derivatives: {},
      processing_error: 'decode error',
    })
    let retried = 0
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      list: () => [
        assetSummaryFixture('a', { status: state.status, derivatives: {} }),
      ],
      extra: {
        'GET /api/assets/a': () => json(200, state),
        'POST /api/assets/a/retry': () => {
          retried += 1
          state = { ...state, status: 'processing', processing_error: null }
          return json(202, state)
        },
      },
    })

    expect(await screen.findByText(ko.viewer.failed)).toBeInTheDocument()
    expect(screen.getByText('decode error')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: ko.viewer.retry }))

    expect(await screen.findByText(ko.timeline.processing)).toBeInTheDocument()
    expect(retried).toBe(1)
    expect(screen.queryByText(ko.viewer.failed)).not.toBeInTheDocument()
  })

  it('family_sees_no_retry', async () => {
    renderViewer({
      path: '/photos/a',
      ids: ['a'],
      role: 'family',
      assets: {
        a: assetFixture('a', {
          status: 'failed',
          derivatives: {},
          processing_error: 'decode error',
        }),
      },
    })

    expect(await screen.findByText(ko.viewer.failed)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: ko.viewer.retry }),
    ).not.toBeInTheDocument()
  })

  it('set_avatar_keeps_other_fields', async () => {
    const baby = babyFixture({
      name: '하늘',
      birth_date: '2024-01-31',
      sex: 'female',
      avatar_asset_id: null,
    })
    let body: unknown
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      babies: [baby],
      extra: {
        [`PUT /api/babies/${baby.id}`]: async (req) => {
          body = await req.json()
          return json(200, { ...baby, avatar_asset_id: 'a' })
        },
      },
    })
    const info = await openInfo()

    await user.click(
      await within(info).findByRole('button', { name: ko.viewer.setAvatar }),
    )
    const pick = await screen.findByRole('dialog', {
      name: ko.viewer.setAvatarTitle,
    })
    await user.click(within(pick).getByRole('button', { name: '하늘' }))

    await waitFor(() => {
      expect(body).toEqual({
        name: '하늘',
        birth_date: '2024-01-31',
        sex: 'female',
        avatar_asset_id: 'a',
        avatar_crop: null,
      })
    })
  })

  it('close_restores_timeline_scroll', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo')
    const { router, user } = renderViewer({ path: '/' })
    const tiles = await screen.findAllByRole('link', {
      name: '사진, 5월 10일 금요일, 12:00',
    })

    // 타임라인을 800px 스크롤한 상태. 라우터는 scroll 이벤트가 난 대상만 저장.
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(800)
    fireEvent.scroll(document)
    const tile = tiles[1]
    if (!tile) throw new Error('타일 없음')
    await user.click(tile)
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
    await detailLoaded()
    scrollTo.mockClear()

    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/')
    })
    await waitFor(() => {
      expect(scrollTo).toHaveBeenCalledWith(
        expect.objectContaining({ top: 800 }),
      )
    })
    expect(scrollTo).not.toHaveBeenCalledWith(
      expect.objectContaining({ top: 0 }),
    )
  })

  it('nav_buttons_on_narrow_video', async () => {
    // jsdom 은 CSS 미적용. 360px 에서도 버튼이 렌더되는지(존재·라벨)만 확인.
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(360)
    const video = { kind: 'video' as const, duration_ms: 65_000 }
    const { router, user } = renderViewer({
      path: '/photos/b',
      list: () => ['a', 'b', 'c'].map((id) => assetSummaryFixture(id, video)),
      assets: { b: assetFixture('b', video) },
    })
    await waitFor(() => {
      expect(document.querySelector('video')).not.toBeNull()
    })

    expect(
      await screen.findByRole('button', { name: ko.viewer.prev }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: ko.viewer.next }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/c')
    })
  })

  it('space_plays_video_instead_of_closing', async () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockImplementation(() => Promise.resolve())
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(
      () => undefined,
    )
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(
      () => undefined,
    )
    const { router, user } = renderViewer({
      path: '/photos/v',
      ids: ['v'],
      list: () => [assetSummaryFixture('v', { kind: 'video' })],
      assets: { v: assetFixture('v', { kind: 'video', mime: 'video/mp4' }) },
    })

    await screen.findByRole('group', { name: ko.timeline.video })
    await user.keyboard(' ')
    expect(play).toHaveBeenCalledTimes(1)
    expect(router.state.location.pathname).toBe('/photos/v')
  })

  it('video_tap_toggles_bars_once', async () => {
    const video = { kind: 'video' as const, duration_ms: 65_000 }
    renderViewer({
      path: '/photos/b',
      list: () => ['a', 'b', 'c'].map((id) => assetSummaryFixture(id, video)),
      assets: { b: assetFixture('b', video) },
    })
    const el = await waitFor(() => {
      const v = document.querySelector('video')
      expect(v).not.toBeNull()
      return v as HTMLVideoElement
    })
    const hidden = () =>
      screen
        .getAllByRole('button', { hidden: true, name: ko.common.close })[0]
        ?.closest('[inert]') !== null
    function tap() {
      fireEvent.pointerDown(el, { pointerId: 1, clientX: 5, clientY: 5 })
      fireEvent.pointerUp(el, { pointerId: 1, clientX: 5, clientY: 5 })
      fireEvent.click(el)
    }
    expect(hidden()).toBe(false)
    tap()
    expect(hidden()).toBe(true)
    tap()
    expect(hidden()).toBe(false)
  })

  it('caption_edit_keeps_list_taken_at_edit_refetches', async () => {
    let listCalls = 0
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      extra: {
        'GET /api/assets': () => {
          listCalls += 1
          return json(200, {
            items: [assetSummaryFixture('a')],
            next_cursor: null,
          })
        },
        'PATCH /api/assets/a': async (req) => {
          const body = (await req.json()) as { caption?: string }
          return json(200, assetFixture('a', { caption: body.caption ?? null }))
        },
      },
    })
    const info = await openInfo()
    await waitFor(() => {
      expect(listCalls).toBe(1)
    })

    // 캡션: 목록 항목에 없는 필드라 목록 재조회 없음.
    await user.click(
      within(info).getByRole('button', { name: ko.viewer.editCaption }),
    )
    await user.type(
      within(info).getByRole('textbox', { name: ko.viewer.caption }),
      '첫 걸음',
    )
    await user.click(within(info).getByRole('button', { name: ko.common.save }))
    expect(await within(info).findByText('첫 걸음')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 50))
    expect(listCalls).toBe(1)

    // 촬영 시각: 날짜 그룹이 바뀔 수 있어 목록 재조회.
    await user.click(
      within(info).getByRole('button', { name: ko.viewer.editTakenAt }),
    )
    fireEvent.change(within(info).getByLabelText(ko.viewer.takenAt), {
      target: { value: '2024-05-09T08:30' },
    })
    await user.click(within(info).getByRole('button', { name: ko.common.save }))
    await waitFor(() => {
      expect(listCalls).toBe(2)
    })
  })

  it('escape_closes_to_timeline_on_direct_entry', async () => {
    const { router, user } = renderViewer({ path: '/photos/b?baby=x' })
    await detailLoaded()

    await user.keyboard('{Escape}')

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/')
    })
    expect(router.state.location.search).toEqual({ baby: 'x' })
  })

  it('swipe_disabled_when_zoomed', async () => {
    const { router } = renderViewer({ path: '/photos/b' })
    const stage = await screen.findByRole('main')
    await detailLoaded()

    doubleTap(stage)
    expect(
      await screen.findByRole('button', { name: ko.viewer.zoomOut }),
    ).toBeInTheDocument()

    // 확대 중 밀기는 이동(넘김 없음).
    swipeLeft(stage)
    await new Promise((r) => setTimeout(r, 50))
    expect(router.state.location.pathname).toBe('/photos/b')

    // 다시 두 번 눌러 맞춤 → 넘김 동작.
    doubleTap(stage)
    await screen.findByRole('button', { name: ko.viewer.zoomIn })
    swipeLeft(stage)
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/c')
    })
  })

  it('zoom_resets_on_change', async () => {
    const derivatives = {
      preview: { formats: ['webp'], width: 1600, height: 1200 },
      large: { formats: ['webp'], width: 4032, height: 3024 },
    }
    const { router, user } = renderViewer({
      path: '/photos/b',
      list: () =>
        ['a', 'b', 'c'].map((id) => assetSummaryFixture(id, { derivatives })),
      assets: {
        b: assetFixture('b', { derivatives }),
        c: assetFixture('c', { derivatives }),
      },
    })
    const stage = await screen.findByRole('main')
    await detailLoaded()

    doubleTap(stage)
    await screen.findByRole('button', { name: ko.viewer.zoomOut })
    // 확대 중엔 큰 파생물.
    expect(
      document.querySelector('img[src="/api/assets/b/large.webp"]'),
    ).not.toBeNull()

    await user.click(screen.getByRole('button', { name: ko.viewer.next }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/c')
    })
    expect(
      screen.getByRole('button', { name: ko.viewer.zoomIn }),
    ).toBeInTheDocument()
    expect(document.querySelector('img[src$="large.webp"]')).toBeNull()
  })

  it('bars_toggle_on_tap', async () => {
    renderViewer({ path: '/photos/b' })
    const stage = await screen.findByRole('main')
    const close = await screen.findByRole('button', { name: ko.common.close })
    const like = await detailLoaded()
    expect(close.closest('[inert]')).toBeNull()

    fireEvent.pointerDown(stage, at(200, 300))
    fireEvent.pointerUp(stage, at(200, 300))
    // 두 번 누르기 대기 후 숨김.
    expect(close.closest('[inert]')).toBeNull()
    await waitFor(() => {
      expect(close.closest('[inert]')).not.toBeNull()
    })
    expect(like.closest('[inert]')).not.toBeNull()

    fireEvent.pointerDown(stage, at(200, 300))
    fireEvent.pointerUp(stage, at(200, 300))
    await waitFor(() => {
      expect(close.closest('[inert]')).toBeNull()
    })

    // 두 번 누르기(확대)는 막대 유지.
    doubleTap(stage)
    await screen.findByRole('button', { name: ko.viewer.zoomOut })
    await new Promise((r) => setTimeout(r, 400))
    expect(close.closest('[inert]')).toBeNull()
  })

  it('tap_before_nav_keeps_bars', async () => {
    const { router, user } = renderViewer({ path: '/photos/b' })
    const stage = await screen.findByRole('main')
    const close = await screen.findByRole('button', { name: ko.common.close })

    // 누르고 곧바로 넘기기. 대기 중이던 한 번 누르기는 다음 사진에서 취소.
    fireEvent.pointerDown(stage, at(200, 300))
    fireEvent.pointerUp(stage, at(200, 300))
    await user.keyboard('{ArrowRight}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/c')
    })
    await new Promise((r) => setTimeout(r, 400))
    expect(close.closest('[inert]')).toBeNull()
  })

  it('top_bar_shows_time_and_age', async () => {
    const baby = babyFixture({ birth_date: '2024-05-01' })
    renderViewer({
      path: '/photos/a',
      ids: ['a'],
      babies: [baby],
      assets: {
        a: assetFixture('a', {
          taken_at: '2024-05-10T06:24:00Z',
          baby_ids: [baby.id],
        }),
      },
    })
    // Asia/Seoul 15:24. 올해가 아니라 연도 포함. 오전·오후는 번역 문구.
    expect(
      await screen.findByText('2024년 5월 10일 오후 3:24'),
    ).toBeInTheDocument()
    expect(screen.getByText('생후 10일')).toBeInTheDocument()
  })

  it('menu_edit_taken_at_opens_editor', async () => {
    const { user } = renderViewer({ path: '/photos/a', ids: ['a'] })
    await detailLoaded()
    await user.click(screen.getByRole('button', { name: ko.viewer.more }))
    const menu = await screen.findByRole('menu')
    expect(
      within(menu).getByRole('menuitem', { name: ko.viewer.trash }),
    ).toBeInTheDocument()
    await user.click(
      within(menu).getByRole('menuitem', { name: ko.viewer.editTakenAt }),
    )

    const info = await screen.findByRole('dialog', { name: ko.viewer.info })
    expect(within(info).getByLabelText(ko.viewer.takenAt)).toHaveValue(
      '2024-05-10T12:00',
    )
  })

  it('menu_trash_confirms', async () => {
    const { router, user } = renderViewer({
      path: '/photos/a',
      ids: ['a', 'b'],
      extra: { 'DELETE /api/assets/a': () => json(204, null) },
    })
    await detailLoaded()
    await user.click(screen.getByRole('button', { name: ko.viewer.more }))
    await user.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', {
        name: ko.viewer.trash,
      }),
    )
    const confirm = await screen.findByRole('dialog', {
      name: ko.viewer.trashTitle,
    })
    await user.click(
      within(confirm).getByRole('button', { name: ko.viewer.trash }),
    )
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
  })

  it('escape_ignored_in_text_field_but_closes_from_range', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query === '(min-width: 1024px)',
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    )
    const { router, user } = renderViewer({ path: '/photos/a', ids: ['a'] })
    await clickMenuWhenReady(user, ko.viewer.info)
    const panel = await screen.findByRole('complementary')
    await user.click(
      within(panel).getByRole('button', { name: ko.viewer.editCaption }),
    )
    const box = within(panel).getByRole('textbox', { name: ko.viewer.caption })
    await user.type(box, 'x{Escape}')
    await new Promise((r) => setTimeout(r, 300))
    expect(router.state.location.pathname).toBe('/photos/a')
  })

  it('escape_closes_with_range_focused', async () => {
    const video = { kind: 'video' as const, duration_ms: 65_000 }
    const { router, user } = renderViewer({
      path: '/photos/a',
      list: () => [assetSummaryFixture('a', video)],
      assets: { a: assetFixture('a', video) },
    })
    const range = await screen.findByRole('slider')
    range.focus()
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(router.state.location.pathname).not.toBe('/photos/a')
    })
  })

  it('info_panel_side_on_desktop', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query === '(min-width: 1024px)',
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    )
    const { user } = renderViewer({ path: '/photos/a', ids: ['a'] })
    await detailLoaded()
    expect(screen.queryByRole('complementary')).toBeNull()

    await clickMenu(user, ko.viewer.info)
    const panel = await screen.findByRole('complementary', {
      name: ko.viewer.info,
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(
      within(panel).getByRole('button', { name: ko.viewer.editCaption }),
    ).toBeInTheDocument()

    // 열려 있으면 메뉴 항목이 닫기.
    await clickMenu(user, ko.viewer.closeInfo)
    expect(screen.queryByRole('complementary')).toBeNull()
    await clickMenu(user, ko.viewer.info)
    await screen.findByRole('complementary', { name: ko.viewer.info })

    // 모달 아님. 패널 열린 채 넘기기 가능.
    await user.click(screen.getByRole('button', { name: ko.viewer.closeInfo }))
    expect(screen.queryByRole('complementary')).toBeNull()
  })

  it('shows_uploader_name', async () => {
    renderViewer({
      path: '/photos/a',
      ids: ['a'],
      assets: {
        a: assetFixture('a', {
          uploaded_by: 'u2',
          created_at: '2024-05-11T01:00:00Z',
        }),
      },
      extra: {
        'GET /api/users': () =>
          json(200, {
            users: [
              userFixture('guardian'),
              { ...userFixture('family'), id: 'u2', display_name: '할머니' },
            ],
          }),
      },
    })
    const info = await openInfo()
    const section = within(info)
      .getByRole('heading', { name: ko.viewer.uploadedBy })
      .closest('section')
    if (!(section instanceof HTMLElement)) throw new Error('섹션 없음')
    expect(await within(section).findByText('할머니')).toBeInTheDocument()
    expect(
      within(section).getByText(/2024년 5월 11일 토요일/),
    ).toBeInTheDocument()
    // 해상도·크기·형식.
    expect(within(info).getByText('4032 × 3024, 1MB, JPG')).toBeInTheDocument()
  })

  it('info_shows_failure_first', async () => {
    renderViewer({
      path: '/photos/a',
      ids: ['a'],
      list: () => [assetSummaryFixture('a', { status: 'failed' })],
      assets: {
        a: assetFixture('a', {
          status: 'failed',
          derivatives: {},
          processing_error: 'decode error',
        }),
      },
    })
    const info = await openInfo()
    const first = info.querySelector('section')
    if (!(first instanceof HTMLElement)) throw new Error('섹션 없음')
    expect(within(first).getByText('decode error')).toBeInTheDocument()
    expect(
      within(first).getByRole('button', { name: ko.viewer.retry }),
    ).toBeInTheDocument()
  })

  // 아래 막대는 이름이 적힌 버튼 둘. 나머지는 위 막대의 더 보기.
  it('reaction_buttons_in_bars', async () => {
    renderViewer({
      path: '/photos/a',
      ids: ['a'],
      assets: { a: assetFixture('a', { like_count: 4, comment_count: 2 }) },
    })
    const like = await screen.findByRole('button', { name: '좋아요 4' })
    expect(like).toHaveAttribute('aria-pressed', 'false')
    const bar = like.closest('[data-viewer-bar]')
    if (!(bar instanceof HTMLElement)) throw new Error('아래 막대 없음')
    expect(
      within(bar)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['좋아요 4', '댓글 2'])
    expect(bar).not.toContainElement(
      screen.getByRole('button', { name: ko.viewer.more }),
    )
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('likers_item_only_when_liked', async () => {
    const { user } = renderViewer({ path: '/photos/a', ids: ['a'] })
    expect(await detailLoaded()).toHaveTextContent(/^좋아요$/)
    expect(await menuNames(user)).not.toContain(ko.reactions.likersTitle)
  })

  it('trashed_detail_hides_reactions', async () => {
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      assets: {
        a: assetFixture('a', {
          deleted_at: '2024-06-01T00:00:00Z',
          like_count: 3,
        }),
      },
    })
    await openMenu(user)
    await screen.findByRole('menuitem', { name: ko.viewer.info })
    const names = screen.getAllByRole('menuitem').map((m) => m.textContent)
    for (const name of [
      ko.reactions.favoriteAdd,
      ko.reactions.favoriteRemove,
      ko.reactions.likersTitle,
    ]) {
      expect(names).not.toContain(name)
    }
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('button', { name: LIKE })).toBeNull()
    // 누를 것이 없으면 아래 막대도 없음.
    expect(document.querySelector('[data-viewer-bar]')).toBeNull()
  })

  it('failed_asset_hides_reactions', async () => {
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      list: () => [assetSummaryFixture('a', { status: 'failed' })],
      assets: {
        a: assetFixture('a', {
          status: 'failed',
          derivatives: {},
          like_count: 1,
        }),
      },
    })
    await openMenu(user)
    await screen.findByRole('menuitem', { name: ko.viewer.info })
    const names = screen.getAllByRole('menuitem').map((m) => m.textContent)
    for (const name of [
      ko.reactions.favoriteAdd,
      ko.reactions.favoriteRemove,
      ko.reactions.likersTitle,
    ]) {
      expect(names).not.toContain(name)
    }
    // 반응은 없어도 지우기는 가능.
    expect(names).toContain(ko.viewer.trash)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('button', { name: LIKE })).toBeNull()
    // 누를 것이 없으면 아래 막대도 없음.
    expect(document.querySelector('[data-viewer-bar]')).toBeNull()
  })

  // 상세를 받는 동안 빈 막대로 자리 유지. 받으면 같은 막대에 버튼.
  it('bar_keeps_place_while_loading', async () => {
    let release = () => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    renderViewer({
      path: '/photos/a',
      ids: ['a'],
      extra: {
        'GET /api/assets/a': () =>
          gate.then(() => json(200, assetFixture('a'))),
      },
    })
    await waitFor(() => {
      expect(
        document.querySelector('img[src="/api/assets/a/preview.webp"]'),
      ).not.toBeNull()
    })
    const bar = document.querySelector('[data-viewer-bar]')
    expect(bar).toBeInTheDocument()
    expect(bar).toBeEmptyDOMElement()
    release()
    expect(bar).toContainElement(await detailLoaded())
  })

  // 오프라인에서 받은 적 없는 사진. 조회가 멈추면 빈 막대를 남기지 않고, 다시 이어지면 버튼.
  it('no_empty_bar_when_detail_paused', async () => {
    let online = true
    const { router, user, queryClient } = renderViewer({
      path: '/photos/a',
      ids: ['a', 'b'],
      extra: {
        'GET /api/assets/b': () => {
          if (!online) throw new TypeError('Failed to fetch')
          return json(200, assetFixture('b'))
        },
      },
    })
    await detailLoaded()
    // 실제 앱과 같이 실패 뒤 재시도에서 멈춤.
    queryClient.setDefaultOptions({
      queries: {
        ...queryClient.getDefaultOptions().queries,
        retry: 1,
        retryDelay: 0,
      },
    })
    online = false
    onlineManager.setOnline(false)
    try {
      await user.keyboard('{ArrowRight}')
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/photos/b')
      })
      await waitFor(() => {
        expect(queryClient.getQueryState(assetKey('b'))?.fetchStatus).toBe(
          'paused',
        )
      })
      await waitFor(() => {
        expect(document.querySelector('[data-viewer-bar]')).toBeNull()
      })
    } finally {
      online = true
      onlineManager.setOnline(true)
    }
    expect(await detailLoaded()).toBeInTheDocument()
  })

  it('likers_reachable_on_photo', async () => {
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      assets: { a: assetFixture('a', { like_count: 2 }) },
      extra: {
        'GET /api/users': () =>
          json(200, {
            users: [
              userFixture('guardian'),
              { ...userFixture('family'), id: 'u2', display_name: '할머니' },
            ],
          }),
        'GET /api/assets/a/likes': () =>
          json(200, [
            { user_id: 'u2', created_at: '2024-05-11T02:00:00Z' },
            {
              user_id: userFixture('guardian').id,
              created_at: '2024-05-11T01:00:00Z',
            },
          ]),
      },
    })
    await clickMenuWhenReady(user, ko.reactions.likersTitle)
    const sheet = await screen.findByRole('dialog', {
      name: ko.reactions.likersTitle,
    })
    expect(sheet.closest('.dark')).toBeNull()
    // 닫기 버튼이 아니라 시트.
    expect(sheet).toHaveFocus()
    // 최신순.
    const items = await within(sheet).findAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('할머니')
    expect(items[1]).toHaveTextContent('guardian')

    // 닫으면 연 버튼으로 포커스 복귀.
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.getByRole('button', { name: ko.viewer.more })).toHaveFocus()
    })
  })

  it('favorite_toast', async () => {
    let favorited = false
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      extra: {
        'GET /api/assets/a': () => json(200, assetFixture('a', { favorited })),
        'PUT /api/assets/a/favorite': () => {
          favorited = true
          return json(204, null)
        },
        'DELETE /api/assets/a/favorite': () => {
          favorited = false
          return json(204, null)
        },
      },
    })
    await clickMenuWhenReady(user, ko.reactions.favoriteAdd)
    expect(await screen.findByText(ko.reactions.favorited)).toBeInTheDocument()
    expect(await menuNames(user)).toContain(ko.reactions.favoriteRemove)
    await waitFor(() => {
      expect(favorited).toBe(true)
    })
    await clickMenu(user, ko.reactions.favoriteRemove)
    expect(
      await screen.findByText(ko.reactions.unfavorited),
    ).toBeInTheDocument()
    await waitFor(() => {
      expect(favorited).toBe(false)
    })
    expect(await menuNames(user)).toContain(ko.reactions.favoriteAdd)
  })

  // 결과를 알기 전에는 완료 알림 없음. 실패면 실패만.
  it('favorite_toast_after_success', async () => {
    let respond: (r: Response) => void = () => {}
    const { router, user } = renderViewer({
      path: '/photos/a',
      ids: ['a', 'b'],
      assets: { a: assetFixture('a', { favorited: true }) },
      extra: {
        'DELETE /api/assets/a/favorite': () =>
          new Promise<Response>((r) => {
            respond = r
          }),
      },
    })
    await clickMenuWhenReady(user, ko.reactions.favoriteRemove)
    expect(await menuNames(user)).toContain(ko.reactions.favoriteAdd)
    expect(screen.queryByText(ko.reactions.unfavorited)).toBeNull()
    respond(apiError(500, 'internal'))
    expect(await screen.findByText(ko.reactions.saveFailed)).toBeInTheDocument()
    expect(screen.queryByText(ko.reactions.unfavorited)).toBeNull()

    // 응답 전에 다음 사진으로 넘겨도 완료 알림.
    await waitFor(async () => {
      expect(await menuNames(user)).toContain(ko.reactions.favoriteRemove)
    })
    await clickMenu(user, ko.reactions.favoriteRemove)
    await user.keyboard('{ArrowRight}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
    expect(screen.queryByText(ko.reactions.unfavorited)).toBeNull()
    respond(json(204, null))
    expect(
      await screen.findByText(ko.reactions.unfavorited),
    ).toBeInTheDocument()
  })

  it('offline_disables_reactions', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      assets: { a: assetFixture('a', { like_count: 1 }) },
      extra: {
        'GET /api/assets/a/likes': () =>
          json(200, [
            {
              user_id: userFixture('guardian').id,
              created_at: '2024-05-11T01:00:00Z',
            },
          ]),
      },
    })
    const like = await screen.findByRole('button', { name: '좋아요 1' })
    expect(like).toHaveAttribute('aria-disabled', 'true')
    // 등록 안 된 PUT 이 나가면 테스트 실패.
    await user.click(like)
    expect(like).toHaveAttribute('aria-pressed', 'false')
    expect(like).toHaveTextContent('좋아요 1')
    await openMenu(user)
    const favorite = screen.getByRole('menuitem', {
      name: ko.reactions.favoriteAdd,
    })
    expect(favorite).toHaveAttribute('aria-disabled', 'true')
    await user.click(favorite)
    expect(favorite).toHaveTextContent(ko.reactions.favoriteAdd)
    await user.keyboard('{Escape}')

    // 저장된 목록은 오프라인에도 열림.
    await clickMenu(user, ko.reactions.likersTitle)
    const sheet = await screen.findByRole('dialog', {
      name: ko.reactions.likersTitle,
    })
    expect(await within(sheet).findByText('guardian')).toBeInTheDocument()
  })

  it('comment_button_shows_count', async () => {
    renderViewer({
      path: '/photos/a',
      ids: ['a'],
      assets: { a: assetFixture('a', { comment_count: 3 }) },
    })
    expect(await screen.findByRole('button', { name: '댓글 3' })).toBeVisible()
  })

  it('desktop_panel_tabs', async () => {
    wideScreen()
    const { router, user } = renderViewer({
      path: '/photos/a',
      ids: ['a', 'b'],
      assets: {
        a: assetFixture('a', { comment_count: 1 }),
        b: assetFixture('b', { comment_count: 2 }),
      },
      extra: {
        'GET /api/assets/a/comments': () =>
          json(200, { items: [commentFixture('c1')], next_cursor: null }),
        'GET /api/assets/b/comments': () =>
          json(200, {
            items: [commentFixture('c2'), commentFixture('c3')],
            next_cursor: null,
          }),
      },
    })
    const comments = await screen.findByRole('button', { name: '댓글 1' })
    expect(comments).not.toHaveAttribute('aria-haspopup')
    await user.click(comments)
    const panel = await screen.findByRole('complementary', {
      name: ko.comments.label,
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(within(panel).getByRole('tab', { name: '댓글 1' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(await within(panel).findAllByRole('listitem')).toHaveLength(1)

    // 더 보기 → 정보 탭.
    await clickMenu(user, ko.viewer.info)
    const info = await screen.findByRole('complementary', {
      name: ko.viewer.info,
    })
    expect(
      within(info).getByRole('tab', { name: ko.viewer.info }),
    ).toHaveAttribute('aria-selected', 'true')
    expect(
      within(info).getByRole('button', { name: ko.viewer.editCaption }),
    ).toBeInTheDocument()

    // 댓글 탭으로 돌아가 넘겨도 같은 탭.
    await user.click(within(info).getByRole('tab', { name: '댓글 1' }))
    await user.keyboard('{ArrowRight}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
    const next = await screen.findByRole('complementary', {
      name: ko.comments.label,
    })
    expect(
      await within(next).findByRole('tab', { name: '댓글 2' }),
    ).toHaveAttribute('aria-selected', 'true')
    expect(await within(next).findAllByRole('listitem')).toHaveLength(2)
  })

  // 반응 없는 사진에서는 정보 탭, 그다음 사진에서 다시 댓글 탭.
  it('desktop_comments_tab_survives_unreactable', async () => {
    wideScreen()
    const { router, user } = renderViewer({
      path: '/photos/a',
      assets: { b: assetFixture('b', { status: 'failed' }) },
      extra: Object.fromEntries(
        ['a', 'c'].map((id) => [
          `GET /api/assets/${id}/comments`,
          () => json(200, { items: [], next_cursor: null }),
        ]),
      ),
    })
    await user.click(await screen.findByRole('button', { name: '댓글' }))
    await screen.findByRole('complementary', { name: ko.comments.label })
    await user.keyboard('{ArrowRight}')
    await screen.findByRole('complementary', { name: ko.viewer.info })
    expect(router.state.location.pathname).toBe('/photos/b')
    await user.keyboard('{ArrowRight}')
    await screen.findByRole('complementary', { name: ko.comments.label })
    expect(router.state.location.pathname).toBe('/photos/c')
  })

  it('typing_arrow_does_not_navigate', async () => {
    wideScreen()
    const { router, user } = renderViewer({
      path: '/photos/b',
      extra: {
        'GET /api/assets/b/comments': () =>
          json(200, { items: [], next_cursor: null }),
      },
    })
    await user.click(await screen.findByRole('button', { name: '댓글' }))
    const panel = await screen.findByRole('complementary', {
      name: ko.comments.label,
    })
    const box = within(panel).getByRole('textbox', { name: ko.comments.input })
    await user.type(box, '안녕{ArrowLeft}{ArrowRight}{Escape}')
    await new Promise((r) => setTimeout(r, 300))
    expect(router.state.location.pathname).toBe('/photos/b')
    expect(box).toHaveValue('안녕')
  })

  // 버튼으로 열든 알림에서 열린 채 들어오든 닫으면 댓글 버튼으로.
  it.each(['/photos/a', '/photos/a?panel=comments'])(
    'comment_sheet_returns_focus %s',
    async (path) => {
      const { user } = renderViewer({
        path,
        ids: ['a'],
        extra: {
          'GET /api/assets/a/comments': () =>
            json(200, { items: [], next_cursor: null }),
        },
      })
      if (path === '/photos/a') {
        const button = await screen.findByRole('button', { name: '댓글' })
        expect(button).toHaveAttribute('aria-haspopup', 'dialog')
        await user.click(button)
      }
      await screen.findByRole('dialog', { name: /^댓글/ })
      await user.keyboard('{Escape}')
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '댓글' })).toHaveFocus()
      })
      expect(screen.queryByRole('dialog')).toBeNull()
    },
  )

  // 시트를 보는 사이 휴지통으로 간 사진. 돌아갈 버튼이 없어도 오류 없이 닫힘.
  it('comment_sheet_closes_without_button', async () => {
    let deleted_at: string | null = null
    const { queryClient } = renderViewer({
      path: '/photos/a?panel=comments',
      ids: ['a'],
      extra: {
        'GET /api/assets/a': () => json(200, assetFixture('a', { deleted_at })),
        'GET /api/assets/a/comments': () =>
          json(200, { items: [], next_cursor: null }),
      },
    })
    await screen.findByRole('dialog', { name: /^댓글/ })
    deleted_at = '2024-06-01T00:00:00Z'
    await act(() => queryClient.invalidateQueries({ queryKey: assetKey('a') }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(screen.getByRole('button', { name: ko.viewer.more })).toBeVisible()
  })

  it('panel_comments_opens_comments', async () => {
    const extra = {
      'GET /api/assets/a/comments': () =>
        json(200, { items: [commentFixture('c1')], next_cursor: null }),
    }
    const assets = { a: assetFixture('a', { comment_count: 1 }) }
    // 휴대폰은 댓글 시트.
    renderViewer({
      path: '/photos/a?panel=comments',
      ids: ['a'],
      assets,
      extra,
    })
    expect(
      await screen.findByRole('dialog', { name: '댓글 1' }),
    ).toBeInTheDocument()
    cleanup()

    // 그 밖의 값은 버림.
    const other = renderViewer({
      path: '/photos/a?panel=foo',
      ids: ['a'],
      assets,
      extra,
    })
    await screen.findByRole('button', { name: '댓글 1' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(other.router.state.location.search).not.toHaveProperty('panel')
    cleanup()

    // 넓은 화면은 오른쪽 댓글 탭.
    wideScreen()
    renderViewer({
      path: '/photos/a?panel=comments',
      ids: ['a'],
      assets,
      extra,
    })
    const panel = await screen.findByRole('complementary', {
      name: ko.comments.label,
    })
    expect(
      await within(panel).findByRole('tab', { name: '댓글 1' }),
    ).toHaveAttribute('aria-selected', 'true')
  })

  // 휴대폰 시트는 방문 기록 한 칸. 뒤로 가기는 시트만 닫음.
  describe('sheet_history', () => {
    const extra: Routes = {
      'GET /api/assets/a/comments': () =>
        json(200, { items: [], next_cursor: null }),
      'GET /api/assets/b/comments': () =>
        json(200, { items: [], next_cursor: null }),
    }

    // 홈에서 사진 a 로 들어온 상태.
    async function enter(more: Routes = {}) {
      const app = renderViewer({ path: '/', extra: { ...extra, ...more } })
      await screen.findAllByRole('link', { name: /^사진,/ })
      await act(() =>
        app.router.navigate({ to: '/photos/$id', params: { id: 'a' } }),
      )
      await detailLoaded()
      return app
    }
    type App = Awaited<ReturnType<typeof enter>>

    const SHEETS: [string, RegExp, (user: App['user']) => Promise<void>][] = [
      [
        'comments',
        /^댓글/,
        async (user) => {
          await user.click(screen.getByRole('button', { name: '댓글' }))
        },
      ],
      ['info', /^정보$/, (user) => clickMenu(user, ko.viewer.info)],
    ]

    function back(router: App['router']) {
      act(() => {
        router.history.back()
      })
    }
    async function closed() {
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull()
      })
    }
    async function atHome(router: App['router']) {
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/')
      })
    }

    it.each(SHEETS)('back_closes_only_sheet %s', async (panel, name, open) => {
      const { router, user } = await enter()
      await open(user)
      await screen.findByRole('dialog', { name })
      expect(router.state.location.search).toEqual({ panel })

      back(router)
      await closed()
      expect(router.state.location.href).toBe('/photos/a')
      expect(screen.getByRole('button', { name: LIKE })).toBeVisible()

      back(router)
      await atHome(router)
    })

    it.each(SHEETS)('close_undoes_entry %s', async (_, name, open) => {
      const { router, user } = await enter()
      await open(user)
      const sheet = await screen.findByRole('dialog', { name })
      await user.click(
        within(sheet).getByRole('button', { name: ko.common.close }),
      )
      await closed()
      expect(router.state.location.href).toBe('/photos/a')

      back(router)
      await atHome(router)
    })

    it.each(SHEETS)('forward_reopens_closable %s', async (_, name, open) => {
      const { router, user } = await enter()
      await open(user)
      await screen.findByRole('dialog', { name })
      await user.keyboard('{Escape}')
      await closed()

      act(() => {
        router.history.forward()
      })
      await screen.findByRole('dialog', { name })
      await user.keyboard('{Escape}')
      await closed()
      expect(router.state.location.href).toBe('/photos/a')
    })

    // 브라우저의 뒤로 이동은 비동기. 그 사이 다시 눌러도 한 칸.
    it('double_close_moves_once', async () => {
      const { router, user } = await enter()
      await user.click(screen.getByRole('button', { name: '댓글' }))
      const sheet = await screen.findByRole('dialog', { name: /^댓글/ })
      const original = router.history.back
      const spy = vi.spyOn(router.history, 'back').mockImplementation(() => {
        setTimeout(() => {
          act(() => {
            original()
          })
        }, 50)
      })
      const button = within(sheet).getByRole('button', {
        name: ko.common.close,
      })
      fireEvent.click(button)
      fireEvent.click(button)
      await closed()
      await new Promise((r) => setTimeout(r, 100))
      expect(spy).toHaveBeenCalledTimes(1)
      expect(router.state.location.href).toBe('/photos/a')
    })

    // 알림 진입. 쌓은 기록이 없어 주소에서 panel 만 제거.
    it('entry_sheet_closes_in_place', async () => {
      const { router, user } = renderViewer({
        path: '/photos/a?panel=comments',
        extra,
      })
      await screen.findByRole('dialog', { name: /^댓글/ })
      const length = router.history.length
      await user.keyboard('{Escape}')
      await closed()
      expect(router.state.location.href).toBe('/photos/a')
      expect(router.history.length).toBe(length)
    })

    it('wide_panel_adds_no_entry', async () => {
      wideScreen()
      const { router, user } = await enter()
      const length = router.history.length
      await user.click(screen.getByRole('button', { name: '댓글' }))
      const panel = await screen.findByRole('complementary', {
        name: ko.comments.label,
      })
      await user.click(within(panel).getByRole('tab', { name: ko.viewer.info }))
      await screen.findByRole('complementary', { name: ko.viewer.info })
      await user.keyboard('{ArrowRight}')
      await waitFor(() => {
        expect(router.state.location.href).toBe('/photos/b?panel=info')
      })
      await user.click(
        await screen.findByRole('button', { name: ko.viewer.closeInfo }),
      )
      await waitFor(() => {
        expect(screen.queryByRole('complementary')).toBeNull()
      })
      expect(router.state.location.href).toBe('/photos/b')
      expect(router.history.length).toBe(length)

      back(router)
      await atHome(router)
    })

    // 시트를 연 채 가로로 돌려 옆 패널이 된 뒤 넘김. 닫아도 보던 사진.
    it('rotated_panel_keeps_photo_on_close', async () => {
      const rotate = rotatableScreen()
      const { router, user } = await enter()
      await user.click(screen.getByRole('button', { name: '댓글' }))
      await screen.findByRole('dialog', { name: /^댓글/ })
      act(rotate)
      await screen.findByRole('complementary', { name: ko.comments.label })
      await user.keyboard('{ArrowRight}')
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/photos/b')
      })
      await user.click(
        await screen.findByRole('button', { name: ko.comments.close }),
      )
      await waitFor(() => {
        expect(screen.queryByRole('complementary')).toBeNull()
      })
      await waitFor(() => {
        expect(router.state.location.href).toBe('/photos/b')
      })

      back(router)
      await atHome(router)
    })

    // 시트가 열린 사이 끝난 앨범에서 빼기. 마지막 사진이면 시트가 아니라 사진 화면을 떠남.
    it('leaving_skips_sheet_entry', async () => {
      let respond: (r: Response) => void = () => undefined
      const { router, user } = renderViewer({
        path: '/',
        ids: ['a'],
        assets: { a: assetFixture('a', { album_ids: [ALBUM] }) },
        extra: {
          ...extra,
          ...albumRoutes(['a']),
          [`POST /api/albums/${ALBUM}/assets/remove`]: () =>
            new Promise<Response>((r) => {
              respond = r
            }),
        },
      })
      await screen.findAllByRole('link', { name: /^사진,/ })
      await act(() =>
        router.navigate({
          to: '/photos/$id',
          params: { id: 'a' },
          search: { from: 'album', of: ALBUM },
        }),
      )
      await clickMenuWhenReady(user, ko.albums.removeFromAlbum)
      await user.click(screen.getByRole('button', { name: '댓글' }))
      await screen.findByRole('dialog', { name: /^댓글/ })
      respond(json(204, null))
      await atHome(router)
    })
  })

  // 보고 있는 사진의 알림 클릭. 기록을 쌓지 않고 이전/다음 목록 유지.
  describe('push_while_viewing', () => {
    let sw: EventTarget
    beforeEach(() => {
      sw = Object.assign(new EventTarget(), {
        controller: null,
        ready: new Promise(() => undefined),
        getRegistration: () => Promise.resolve(undefined),
      })
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: sw,
      })
    })
    afterEach(() => {
      cleanup()
      Reflect.deleteProperty(navigator, 'serviceWorker')
    })
    async function push(url: string) {
      await act(async () => {
        sw.dispatchEvent(
          new MessageEvent('message', { data: { type: 'cgm.navigate', url } }),
        )
        await new Promise((r) => setTimeout(r, 50))
      })
    }

    const SEARCH = { from: 'album', of: ALBUM } as const

    // 홈에서 앨범 사진 a 로 들어온 상태. add: 다른 가족의 새 댓글.
    async function enter() {
      const items = [commentFixture('c1')]
      const app = renderViewer({
        path: '/',
        extra: {
          ...albumRoutes(['a', 'b']),
          'GET /api/assets/a': () =>
            json(
              200,
              assetFixture('a', {
                album_ids: [ALBUM],
                comment_count: items.length,
              }),
            ),
          'GET /api/assets/a/comments': () =>
            json(200, { items, next_cursor: null }),
          'GET /api/assets/b/comments': () =>
            json(200, { items: [], next_cursor: null }),
        },
      })
      await screen.findAllByRole('link', { name: /^사진,/ })
      await act(() =>
        app.router.navigate({
          to: '/photos/$id',
          params: { id: 'a' },
          search: SEARCH,
        }),
      )
      await detailLoaded()
      const add = () => {
        items.push(commentFixture('c2', { body: '방금 단 댓글' }))
      }
      return { ...app, add }
    }
    type App = Awaited<ReturnType<typeof enter>>

    async function clickClose(user: App['user']) {
      await user.click(screen.getByRole('button', { name: ko.common.close }))
    }

    it('open_sheet_keeps_entry', async () => {
      const { router, user, add } = await enter()
      await user.click(screen.getByRole('button', { name: '댓글 1' }))
      await screen.findByRole('dialog', { name: '댓글 1' })
      const length = router.history.length
      add()
      await push('/photos/a?panel=comments')
      expect(await screen.findByText('방금 단 댓글')).toBeInTheDocument()
      await screen.findByRole('dialog', { name: '댓글 2' })
      expect(router.history.length).toBe(length)
      expect(router.state.location.search).toEqual({
        ...SEARCH,
        panel: 'comments',
      })

      await user.keyboard('{Escape}')
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull()
      })
      expect(router.state.location.search).toEqual(SEARCH)
      act(() => {
        router.history.back()
      })
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/')
      })
    })

    it('closed_sheet_opens_in_place', async () => {
      const { router, add } = await enter()
      const length = router.history.length
      add()
      await push('/photos/a?panel=comments')
      await screen.findByRole('dialog', { name: '댓글 2' })
      expect(router.history.length).toBe(length)
      expect(router.state.location.search).toEqual({
        ...SEARCH,
        panel: 'comments',
      })
    })

    it('without_panel_keeps_sheet', async () => {
      const { router, user } = await enter()
      await user.click(screen.getByRole('button', { name: '댓글 1' }))
      await screen.findByRole('dialog', { name: '댓글 1' })
      const { href, state } = router.history.location
      await push('/photos/a')
      expect(router.history.location.href).toBe(href)
      expect(router.history.location.state.__TSR_index).toBe(state.__TSR_index)
      expect(screen.getByRole('dialog', { name: '댓글 1' })).toBeVisible()
    })

    it('other_photo_adds_entry', async () => {
      const { router } = await enter()
      const length = router.history.length
      await push('/photos/b?panel=comments')
      await screen.findByRole('dialog', { name: /^댓글/ })
      expect(router.state.location.href).toBe('/photos/b?panel=comments')
      expect(router.history.length).toBe(length + 1)
    })

    // a 에서 b 의 알림으로 이동한 상태. 이전/다음은 앨범 순서(a, b).
    async function enterOther() {
      const app = await enter()
      await push(`/photos/b?from=album&of=${ALBUM}`)
      await atPath(app.router, '/photos/b')
      await detailLoaded()
      return app
    }
    async function atPath(router: App['router'], path: string) {
      await waitFor(() => {
        expect(router.state.location.pathname).toBe(path)
      })
    }
    // 닫힘 상태가 남지 않은 화면. 숨은 막대는 inert.
    async function viewerShown() {
      await waitFor(() => {
        expect(document.querySelector('[data-viewer]')).not.toHaveClass(
          'opacity-0',
        )
      })
      expect(screen.getByRole('main').style.transform).toBe('')
      expect(
        screen
          .getByRole('button', { name: ko.common.close })
          .closest('[inert]'),
      ).toBeNull()
    }

    const CLOSES: [string, (user: App['user']) => Promise<void> | void][] = [
      ['button', clickClose],
      [
        'drag',
        () => {
          dragDown(screen.getByRole('main'))
        },
      ],
    ]

    it.each(CLOSES)('close_other_photo_shows_previous %s', async (_, close) => {
      const { router, user } = await enterOther()
      await close(user)
      await atPath(router, '/photos/a')
      await detailLoaded()
      await viewerShown()

      await clickClose(user)
      await atPath(router, '/')
    })

    // b 에서 a 로 넘긴 뒤 닫으면 아래 기록도 a. 사진이 바뀌지 않는 뒤로 이동.
    it.each(CLOSES)('close_onto_same_photo_shows_it %s', async (_, close) => {
      const { router, user } = await enterOther()
      const index = router.history.location.state.__TSR_index
      await user.keyboard('{ArrowLeft}')
      await atPath(router, '/photos/a')
      await detailLoaded()

      await close(user)
      await waitFor(() => {
        expect(router.history.location.state.__TSR_index).toBe(index - 1)
      })
      expect(router.state.location.pathname).toBe('/photos/a')
      await viewerShown()

      await clickClose(user)
      await atPath(router, '/')
    })

    it('close_again_after_navigation_moves_once', async () => {
      const { router, user } = await enterOther()
      const spy = vi.spyOn(router.history, 'go')
      await clickClose(user)
      await user.keyboard('{ArrowLeft}')
      await atPath(router, '/photos/a')
      await viewerShown()
      expect(spy).not.toHaveBeenCalled()
      await clickClose(user)
      await new Promise((r) => setTimeout(r, 500))
      expect(spy).toHaveBeenCalledTimes(1)
      expect(router.state.location.pathname).toBe('/photos/a')
    })
  })

  it('favorites_neighbors', async () => {
    let timelineCalls = 0
    const { router, user } = renderViewer({
      path: '/photos/a?from=favorites',
      extra: {
        'GET /api/assets': () => {
          timelineCalls += 1
          return json(200, { items: [], next_cursor: null })
        },
        // 즐겨찾기 순서. 타임라인 순서(a, b, c)와 다름.
        'GET /api/favorites': () =>
          json(200, {
            items: ['c', 'a', 'b'].map((id) => assetSummaryFixture(id)),
            next_cursor: null,
          }),
      },
    })
    await screen.findByRole('button', { name: ko.viewer.prev })
    expect(screen.getByRole('button', { name: ko.viewer.next })).toBeVisible()

    await user.keyboard('{ArrowRight}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
    expect(router.state.location.search).toEqual({ from: 'favorites' })
    expect(screen.queryByRole('button', { name: ko.viewer.next })).toBeNull()

    await user.keyboard('{ArrowLeft}')
    await user.keyboard('{ArrowLeft}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/c')
    })
    expect(router.state.location.search).toEqual({ from: 'favorites' })
    expect(timelineCalls).toBe(0)

    // 직접 진입이면 닫기 → 즐겨찾기 화면.
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/albums/favorites')
    })
  })

  // 영상 목록 순서. 아기 필터 무시.
  it('videos_neighbors', async () => {
    const requests: URL[] = []
    const { router, user } = renderViewer({
      path: '/photos/v1?from=videos&baby=b9',
      ids: ['v1', 'v2'],
      extra: {
        'GET /api/assets': (req) => {
          requests.push(new URL(req.url))
          return json(200, {
            items: ['v1', 'v2'].map((id) =>
              assetSummaryFixture(id, { kind: 'video' }),
            ),
            next_cursor: null,
          })
        },
      },
    })
    await user.click(
      await screen.findByRole('button', { name: ko.viewer.next }),
    )
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/v2')
    })
    expect(router.state.location.search).toEqual({
      from: 'videos',
      baby: 'b9',
    })
    expect(requests.length).toBeGreaterThan(0)
    for (const url of requests) {
      expect(url.searchParams.get('kind')).toBe('video')
      expect(url.searchParams.get('baby_id')).toBeNull()
    }

    // 직접 진입이면 닫기 → 영상 화면.
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/albums/videos')
    })
  })

  it('invalid_from_dropped', async () => {
    let timelineCalls = 0
    const { router, user } = renderViewer({
      path: '/photos/a?from=x',
      extra: {
        'GET /api/assets': () => {
          timelineCalls += 1
          return json(200, {
            items: ['a', 'b', 'c'].map((id) => assetSummaryFixture(id)),
            next_cursor: null,
          })
        },
      },
    })
    // 미등록 GET /api/favorites 호출 시 setup 이 실패 처리.
    await detailLoaded()
    expect(router.state.location.search).toEqual({})
    await user.click(
      await screen.findByRole('button', { name: ko.viewer.next }),
    )
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
    expect(router.state.location.search).not.toHaveProperty('from')
    expect(router.state.location.href).toBe('/photos/b')
    expect(timelineCalls).toBe(1)
  })

  it('favorites_walk_pages_for_unlisted', async () => {
    const cursors: (string | null)[] = []
    const { router, user } = renderViewer({
      path: '/photos/c?from=favorites',
      assets: { c: assetFixture('c', { favorited: true }) },
      extra: {
        'GET /api/favorites': (req) => {
          const cursor = new URL(req.url).searchParams.get('cursor')
          cursors.push(cursor)
          return cursor === 'c1'
            ? json(200, {
                items: [assetSummaryFixture('c')],
                next_cursor: null,
              })
            : json(200, {
                items: [assetSummaryFixture('a'), assetSummaryFixture('b')],
                next_cursor: 'c1',
              })
        },
      },
    })
    await waitFor(() => {
      expect(cursors).toEqual([null, 'c1'])
    })
    await user.click(
      await screen.findByRole('button', { name: ko.viewer.prev }),
    )
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
  })

  it('unfavorite_keeps_viewer', async () => {
    let favorited = true
    let listCalls = 0
    const { router, user } = renderViewer({
      path: '/photos/b?from=favorites',
      extra: {
        'GET /api/assets/b': () => json(200, assetFixture('b', { favorited })),
        'DELETE /api/assets/b/favorite': () => {
          favorited = false
          return json(204, null)
        },
        'GET /api/favorites': () => {
          listCalls += 1
          const ids = favorited ? ['a', 'b', 'c'] : ['a', 'c']
          return json(200, {
            items: ids.map((id) => assetSummaryFixture(id)),
            next_cursor: null,
          })
        },
      },
    })
    await clickMenuWhenReady(user, ko.reactions.favoriteRemove)
    await waitFor(() => {
      expect(listCalls).toBe(2)
    })
    expect(await menuNames(user)).toContain(ko.reactions.favoriteAdd)
    // 목록에서 빠져도 같은 사진과 이웃 유지.
    expect(router.state.location.pathname).toBe('/photos/b')
    expect(
      document.querySelector('img[src="/api/assets/b/preview.webp"]'),
    ).not.toBeNull()
    expect(screen.getByRole('button', { name: ko.viewer.prev })).toBeVisible()
    await user.click(screen.getByRole('button', { name: ko.viewer.next }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/c')
    })
    expect(router.state.location.search).toEqual({ from: 'favorites' })
  })

  it('unfavorite_not_found_refreshes_favorites', async () => {
    let listCalls = 0
    const { user } = renderViewer({
      path: '/photos/b?from=favorites',
      assets: { b: assetFixture('b', { favorited: true }) },
      extra: {
        'DELETE /api/assets/b/favorite': () => apiError(404, 'asset.notFound'),
        'GET /api/favorites': () => {
          listCalls += 1
          return json(200, {
            items: ['a', 'b', 'c'].map((id) => assetSummaryFixture(id)),
            next_cursor: null,
          })
        },
      },
    })
    await clickMenuWhenReady(user, ko.reactions.favoriteRemove)
    await waitFor(() => {
      expect(listCalls).toBe(2)
    })
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.queryByText(ko.reactions.saveFailed)).toBeNull()
  })

  it('story_neighbors', async () => {
    let timelineCalls = 0
    const { router, user } = renderViewer({
      path: '/photos/b?from=story&of=s',
      extra: {
        'GET /api/assets': () => {
          timelineCalls += 1
          return json(200, { items: [], next_cursor: null })
        },
        // 이야기 사진 순서. 타임라인 순서(a, b, c)와 다름.
        'GET /api/stories/s': () =>
          json(
            200,
            storyFixture('s', {
              assets: ['c', 'b', 'a'].map((id) => assetSummaryFixture(id)),
              asset_count: 3,
            }),
          ),
        'GET /api/stories/s/comments': () =>
          json(200, { items: [], next_cursor: null }),
      },
    })
    await screen.findByRole('button', { name: ko.viewer.prev })
    expect(screen.getByRole('button', { name: ko.viewer.next })).toBeVisible()

    await user.keyboard('{ArrowRight}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/a')
    })
    expect(router.state.location.search).toEqual({ from: 'story', of: 's' })
    expect(screen.queryByRole('button', { name: ko.viewer.next })).toBeNull()

    await user.keyboard('{ArrowLeft}')
    await user.keyboard('{ArrowLeft}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/c')
    })
    expect(timelineCalls).toBe(0)

    // 직접 진입이면 닫기 → 그 이야기.
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/stories/s')
    })
  })

  it('milestone_neighbors', async () => {
    const { router, user } = renderViewer({
      path: '/photos/a?from=milestone&of=m',
      extra: {
        'GET /api/milestones/m': () =>
          json(
            200,
            milestoneFixture('m', {
              assets: ['a', 'c'].map((id) => assetSummaryFixture(id)),
              asset_count: 2,
            }),
          ),
      },
    })
    await user.click(
      await screen.findByRole('button', { name: ko.viewer.next }),
    )
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/c')
    })
    expect(router.state.location.search).toEqual({
      from: 'milestone',
      of: 'm',
    })
    expect(screen.queryByRole('button', { name: ko.viewer.next })).toBeNull()

    // 직접 진입이면 닫기 → 그 마일스톤.
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/milestones/m')
    })
  })

  it('story_from_without_of_dropped', async () => {
    let timelineCalls = 0
    const { router, user } = renderViewer({
      path: '/photos/a?from=story',
      extra: {
        'GET /api/assets': () => {
          timelineCalls += 1
          return json(200, {
            items: ['a', 'b', 'c'].map((id) => assetSummaryFixture(id)),
            next_cursor: null,
          })
        },
      },
    })
    // 미등록 GET /api/stories/... 호출 시 setup 이 실패 처리.
    await detailLoaded()
    expect(router.state.location.search).toEqual({})
    await user.click(
      await screen.findByRole('button', { name: ko.viewer.next }),
    )
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
    expect(router.state.location.href).toBe('/photos/b')
    expect(timelineCalls).toBe(1)
  })

  // 순서까지 고정. 표지와 빼기는 앨범에서 연 사진만.
  it('more_menu_by_role', async () => {
    const path = `/photos/a?from=album&of=${ALBUM}`
    const inAlbum = {
      a: assetFixture('a', { album_ids: [ALBUM], like_count: 1 }),
    }
    const family = renderViewer({
      path,
      ids: ['a'],
      role: 'family',
      assets: inAlbum,
      extra: albumRoutes(['a']),
    })
    await detailLoaded()
    expect(await menuNames(family.user)).toEqual([
      ko.reactions.favoriteAdd,
      ko.reactions.likersTitle,
      ko.viewer.info,
      ko.viewer.downloadOriginal,
    ])
    cleanup()

    const guardian = renderViewer({
      path,
      ids: ['a'],
      assets: inAlbum,
      extra: albumRoutes(['a']),
    })
    await detailLoaded()
    expect(await menuNames(guardian.user)).toEqual([
      ko.reactions.favoriteAdd,
      ko.reactions.likersTitle,
      ko.viewer.info,
      ko.viewer.downloadOriginal,
      ko.albums.addTo,
      ko.albums.setCover,
      ko.albums.removeFromAlbum,
      ko.frames.exclude,
      ko.viewer.editTakenAt,
      ko.viewer.trash,
    ])
    cleanup()

    // 앨범 밖에서 연 뷰어는 담기만.
    const plain = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      assets: { a: assetFixture('a', { favorited: true }) },
    })
    await detailLoaded()
    expect(await menuNames(plain.user)).toEqual([
      ko.reactions.favoriteRemove,
      ko.viewer.info,
      ko.viewer.downloadOriginal,
      ko.albums.addTo,
      ko.frames.exclude,
      ko.viewer.editTakenAt,
      ko.viewer.trash,
    ])
  })

  // 정보 시트는 시트 자체에 포커스. 찍은 날짜 고치기로 열면 입력칸.
  it('info_sheet_initial_focus', async () => {
    const { user } = renderViewer({ path: '/photos/a', ids: ['a'] })
    await detailLoaded()
    await clickMenu(user, ko.viewer.info)
    const dialog = await screen.findByRole('dialog', { name: ko.viewer.info })
    expect(dialog).toHaveFocus()
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(dialog).not.toBeInTheDocument()
    })
    await clickMenu(user, ko.viewer.editTakenAt)
    await screen.findByRole('dialog', { name: ko.viewer.info })
    expect(document.activeElement?.tagName).toBe('INPUT')
  })

  // 데스크톱 옆 패널도 메뉴가 입력칸의 포커스를 되찾지 않음.
  it('wide_edit_taken_at_focuses_input', async () => {
    wideScreen()
    const { user } = renderViewer({ path: '/photos/a', ids: ['a'] })
    await detailLoaded()
    await clickMenu(user, ko.viewer.editTakenAt)
    const panel = await screen.findByRole('complementary', {
      name: ko.viewer.info,
    })
    await new Promise((r) => setTimeout(r, 50))
    expect(within(panel).getByLabelText(ko.viewer.takenAt)).toHaveFocus()
  })

  // 메뉴에서 연 시트, 대화상자를 닫으면 더 보기로 포커스 복귀. 포인터 잠금도 남지 않음.
  it('menu_dialogs_return_focus', async () => {
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      extra: { 'GET /api/albums': () => json(200, []) },
    })
    await detailLoaded()
    for (const [item, title] of [
      [ko.viewer.info, ko.viewer.info],
      [ko.albums.addTo, ko.albums.addTo],
      [ko.viewer.editTakenAt, ko.viewer.info],
      [ko.viewer.trash, ko.viewer.trashTitle],
    ] as const) {
      await clickMenu(user, item)
      const dialog = await screen.findByRole('dialog', { name: title })
      await user.click(
        within(dialog).getByRole('button', { name: ko.common.close }),
      )
      await waitFor(() => {
        expect(
          screen.getByRole('button', { name: ko.viewer.more }),
          item,
        ).toHaveFocus()
      })
      expect(document.body.style.pointerEvents, item).not.toBe('none')
    }
  })

  it('from_album_neighbors', async () => {
    let timelineCalls = 0
    const { router, user } = renderViewer({
      path: `/photos/a?from=album&of=${ALBUM}`,
      extra: {
        'GET /api/assets': () => {
          timelineCalls += 1
          return json(200, { items: [], next_cursor: null })
        },
        // 앨범 순서. 타임라인 순서(a, b, c)와 다름.
        ...albumRoutes(['c', 'a', 'b']),
      },
    })
    await screen.findByRole('button', { name: ko.viewer.prev })
    await user.keyboard('{ArrowRight}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
    expect(router.state.location.search).toEqual({ from: 'album', of: ALBUM })
    expect(screen.queryByRole('button', { name: ko.viewer.next })).toBeNull()
    await user.keyboard('{ArrowLeft}')
    await user.keyboard('{ArrowLeft}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/c')
    })
    expect(timelineCalls).toBe(0)

    // 직접 진입이면 닫기 → 그 앨범.
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/albums/${ALBUM}`)
    })
  })

  // 앨범에 든 휴지통 아닌 사진만 다음 페이지를 찾아 넘김.
  it('from_album_walks_pages_only_for_members', async () => {
    const walk = async (asset: Asset) => {
      const cursors: (string | null)[] = []
      renderViewer({
        path: `/photos/c?from=album&of=${ALBUM}`,
        assets: { c: asset },
        extra: {
          [`GET /api/albums/${ALBUM}/assets`]: (req) => {
            const cursor = new URL(req.url).searchParams.get('cursor')
            cursors.push(cursor)
            return cursor === 'c1'
              ? json(200, {
                  items: [assetSummaryFixture('c')],
                  next_cursor: null,
                })
              : json(200, {
                  items: [assetSummaryFixture('a'), assetSummaryFixture('b')],
                  next_cursor: 'c1',
                })
          },
        },
      })
      await screen.findByText(/^2024년 5월/)
      await waitFor(() => {
        expect(cursors.length).toBeGreaterThan(0)
      })
      await new Promise((r) => setTimeout(r, 50))
      cleanup()
      return cursors
    }
    expect(await walk(assetFixture('c', { album_ids: [ALBUM] }))).toEqual([
      null,
      'c1',
    ])
    expect(await walk(assetFixture('c', { album_ids: [] }))).toEqual([null])
    expect(
      await walk(
        assetFixture('c', {
          album_ids: [ALBUM],
          deleted_at: '2024-06-01T00:00:00Z',
        }),
      ),
    ).toEqual([null])
  })

  it('remove_from_album_moves_next', async () => {
    const bodies: unknown[] = []
    let members = ['a', 'b']
    const { router, user } = renderViewer({
      path: `/photos/a?from=album&of=${ALBUM}`,
      ids: ['a', 'b'],
      assets: {
        a: assetFixture('a', { album_ids: [ALBUM] }),
        b: assetFixture('b', { album_ids: [ALBUM] }),
      },
      extra: {
        ...albumRoutes(() => members),
        [`POST /api/albums/${ALBUM}/assets/remove`]: async (req) => {
          const body = (await req.json()) as { asset_ids: string[] }
          bodies.push(body)
          members = members.filter((m) => !body.asset_ids.includes(m))
          return json(204, null)
        },
      },
    })
    await screen.findByRole('button', { name: ko.viewer.next })
    await clickMenu(user, ko.albums.removeFromAlbum)
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
    expect(router.state.location.search).toEqual({ from: 'album', of: ALBUM })
    expect(bodies).toEqual([{ asset_ids: ['a'] }])
    expect(await screen.findByText('1개를 뺐어요')).toBeInTheDocument()

    // 마지막 사진이면 앨범 화면.
    await detailLoaded()
    await clickMenu(user, ko.albums.removeFromAlbum)
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/albums/${ALBUM}`)
    })
    expect(bodies).toEqual([{ asset_ids: ['a'] }, { asset_ids: ['b'] }])
  })

  it('set_cover', async () => {
    const patches: unknown[] = []
    const { user } = renderViewer({
      path: `/photos/a?from=album&of=${ALBUM}`,
      ids: ['a', 'b'],
      assets: {
        a: assetFixture('a', { album_ids: [ALBUM] }),
        b: assetFixture('b', { album_ids: [ALBUM], status: 'processing' }),
      },
      extra: {
        ...albumRoutes(['a', 'b']),
        [`PATCH /api/albums/${ALBUM}`]: async (req) => {
          patches.push(await req.json())
          return json(200, albumFixture(ALBUM))
        },
      },
    })
    await detailLoaded()
    await clickMenu(user, ko.albums.setCover)
    await waitFor(() => {
      expect(patches).toEqual([{ cover_asset_id: 'a' }])
    })
    expect(await screen.findByText(ko.albums.coverSet)).toBeInTheDocument()

    // 처리 중 사진은 표지 후보 아님.
    await user.click(screen.getByRole('button', { name: ko.viewer.next }))
    await screen.findByText(ko.timeline.processing)
    await user.click(screen.getByRole('button', { name: ko.viewer.more }))
    const menu = await screen.findByRole('menu')
    expect(
      within(menu).getByRole('menuitem', { name: ko.albums.removeFromAlbum }),
    ).toBeInTheDocument()
    expect(
      within(menu).queryByRole('menuitem', { name: ko.albums.setCover }),
    ).toBeNull()
  })

  it('trash_refreshes_album', async () => {
    let listCalls = 0
    const { router, user, queryClient } = renderViewer({
      path: `/photos/a?from=album&of=${ALBUM}`,
      ids: ['a', 'b'],
      extra: {
        [`GET /api/albums/${ALBUM}/assets`]: () => {
          listCalls += 1
          return json(200, {
            items: ['a', 'b'].map((id) => assetSummaryFixture(id)),
            next_cursor: null,
          })
        },
        'DELETE /api/assets/a': () => json(204, null),
      },
    })
    // 앨범 화면에서 받아 둔 요약.
    queryClient.setQueryData(albumKey(ALBUM), albumFixture(ALBUM))
    await screen.findByRole('button', { name: ko.viewer.next })
    expect(listCalls).toBe(1)
    await clickMenu(user, ko.viewer.trash)
    const confirm = await screen.findByRole('dialog', {
      name: ko.viewer.trashTitle,
    })
    await user.click(
      within(confirm).getByRole('button', { name: ko.viewer.trash }),
    )
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
    await waitFor(() => {
      expect(listCalls).toBe(2)
    })
    expect(queryClient.getQueryState(albumKey(ALBUM))?.isInvalidated).toBe(true)
  })

  it('offline_disables_album_menu', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { user } = renderViewer({
      path: `/photos/a?from=album&of=${ALBUM}`,
      ids: ['a'],
      assets: { a: assetFixture('a', { album_ids: [ALBUM] }) },
      extra: albumRoutes(['a']),
    })
    await detailLoaded()
    await user.click(screen.getByRole('button', { name: ko.viewer.more }))
    const menu = await screen.findByRole('menu')
    for (const name of [
      ko.albums.addTo,
      ko.albums.setCover,
      ko.albums.removeFromAlbum,
    ]) {
      expect(within(menu).getByRole('menuitem', { name })).toHaveAttribute(
        'aria-disabled',
        'true',
      )
    }
    // 등록 안 된 POST 가 나가면 테스트 실패.
    await user.click(
      within(menu).getByRole('menuitem', { name: ko.albums.removeFromAlbum }),
    )
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // 빼는 중엔 다시 못 누름. 응답 전에 다른 사진으로 넘기면 그 자리 유지.
  it('remove_pending_blocks_and_stays', async () => {
    let calls = 0
    let listCalls = 0
    let respond: (r: Response) => void = () => undefined
    const { router, user } = renderViewer({
      path: `/photos/a?from=album&of=${ALBUM}`,
      assets: {
        a: assetFixture('a', { album_ids: [ALBUM] }),
        b: assetFixture('b', { album_ids: [ALBUM] }),
      },
      extra: {
        [`GET /api/albums/${ALBUM}/assets`]: () => {
          listCalls += 1
          return json(200, {
            items: ['a', 'b', 'c'].map((id) => assetSummaryFixture(id)),
            next_cursor: null,
          })
        },
        [`POST /api/albums/${ALBUM}/assets/remove`]: () => {
          calls += 1
          return new Promise<Response>((r) => {
            respond = r
          })
        },
      },
    })
    await screen.findByRole('button', { name: ko.viewer.next })
    await clickMenu(user, ko.albums.removeFromAlbum)
    await waitFor(() => {
      expect(calls).toBe(1)
    })
    await user.click(screen.getByRole('button', { name: ko.viewer.more }))
    const item = within(await screen.findByRole('menu')).getByRole('menuitem', {
      name: ko.albums.removeFromAlbum,
    })
    expect(item).toHaveAttribute('aria-disabled', 'true')
    await user.click(item)
    await user.keyboard('{Escape}')
    expect(calls).toBe(1)

    await user.keyboard('{ArrowRight}')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
    respond(json(204, null))
    // 성공 처리(앨범 목록 무효화) 뒤에도 이동 없음.
    await waitFor(() => {
      expect(listCalls).toBe(2)
    })
    await new Promise((r) => setTimeout(r, 50))
    expect(router.state.location.pathname).toBe('/photos/b')
  })

  // 휴지통 응답 전에 다른 사진으로 옮겨 가면 그 자리 유지.
  it('trash_success_after_leaving_stays', async () => {
    let respond: (r: Response) => void = () => undefined
    let listCalls = 0
    const { router, user } = renderViewer({
      path: '/photos/a',
      list: () => {
        listCalls += 1
        return ['a', 'b', 'c'].map((id) => assetSummaryFixture(id))
      },
      extra: {
        'DELETE /api/assets/a': () =>
          new Promise<Response>((r) => {
            respond = r
          }),
      },
    })
    await clickMenuWhenReady(user, ko.viewer.trash)
    const confirm = await screen.findByRole('dialog', {
      name: ko.viewer.trashTitle,
    })
    await user.click(
      within(confirm).getByRole('button', { name: ko.viewer.trash }),
    )
    await router.navigate({
      to: '/photos/$id',
      params: { id: 'c' },
      replace: true,
    })
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/c')
    })
    const before = listCalls
    respond(json(204, null))
    // 성공 처리(타임라인 무효화) 뒤에도 이동 없음. 닫기 지연(200ms)보다 길게 대기.
    await waitFor(() => {
      expect(listCalls).toBeGreaterThan(before)
    })
    await new Promise((r) => setTimeout(r, 300))
    expect(router.state.location.pathname).toBe('/photos/c')
  })

  it('exclude_from_frames_toggles_menu', async () => {
    const server = frameRoutes(['a'])
    const { router, user } = renderViewer({
      path: '/photos/a',
      ids: ['a', 'b'],
      extra: server.routes,
    })
    await clickMenuWhenReady(user, ko.frames.exclude)
    expect(await screen.findByText(ko.frames.excluded)).toBeInTheDocument()
    expect(server.calls).toEqual([['exclude', ['a']]])
    expect(screen.queryByRole('button', { name: SIMILAR })).toBeNull()
    // 보던 사진 그대로.
    expect(router.state.location.pathname).toBe('/photos/a')

    await waitFor(() => {
      expect(server.detailCalls.a).toBe(2)
    })
    await clickMenu(user, ko.frames.include)
    expect(await screen.findByText(ko.frames.included)).toBeInTheDocument()
    expect(server.calls).toEqual([
      ['exclude', ['a']],
      ['include', ['a']],
    ])
    expect(await frameMenuItem(user)).toHaveTextContent(ko.frames.exclude)
  })

  it('similar_action_after_navigation', async () => {
    const server = frameRoutes(['a', 'b'], ['x', 'y'])
    const { router, user } = renderViewer({
      path: '/photos/a',
      ids: ['a', 'b'],
      extra: server.routes,
    })
    await clickMenuWhenReady(user, ko.frames.exclude)
    const similar = await screen.findByRole('button', {
      name: '비슷한 사진 2장도 제외',
    })
    await user.click(screen.getByRole('button', { name: ko.viewer.next }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/photos/b')
    })
    // sonner 의 pointerdown 이 jsdom 미구현 setPointerCapture 호출. click 만 발생.
    fireEvent.click(similar)
    expect(
      await screen.findByText('비슷한 사진 2장도 액자에서 제외했어요'),
    ).toBeInTheDocument()
    expect(server.calls).toEqual([
      ['exclude', ['a']],
      ['exclude', ['x', 'y']],
    ])
    expect(await frameMenuItem(user)).toHaveTextContent(ko.frames.exclude)
  })

  it('similar_action_after_close', async () => {
    const server = frameRoutes(['a'], ['x', 'y'])
    const { router, user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      extra: server.routes,
    })
    await clickMenuWhenReady(user, ko.frames.exclude)
    const similar = await screen.findByRole('button', { name: SIMILAR })
    await user.click(screen.getByRole('button', { name: ko.common.close }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/')
    })
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: ko.viewer.more })).toBeNull()
    })
    fireEvent.click(similar)
    expect(
      await screen.findByText('비슷한 사진 2장도 액자에서 제외했어요'),
    ).toBeInTheDocument()
    expect(server.calls).toEqual([
      ['exclude', ['a']],
      ['exclude', ['x', 'y']],
    ])
  })

  it.each<[string, Role, Partial<Asset>]>([
    ['family', 'family', {}],
    ['trashed', 'guardian', { deleted_at: '2024-05-11T00:00:00Z' }],
  ])('exclude_menu_hidden_when_not_applicable %s', async (_, role, over) => {
    for (const frame_excluded of [false, true]) {
      const { user } = renderViewer({
        path: '/photos/a',
        ids: ['a'],
        role,
        assets: { a: assetFixture('a', { ...over, frame_excluded }) },
      })
      const menu = within(await openMenu(user))
      // 정보는 상세 도착 뒤.
      await menu.findByRole('menuitem', { name: ko.viewer.info })
      expect(
        menu.getByRole('menuitem', { name: ko.viewer.downloadOriginal }),
      ).toBeInTheDocument()
      expect(menu.queryByRole('menuitem', { name: FRAME_MENU })).toBeNull()
      cleanup()
    }
  })

  it('video_can_be_excluded_from_frames', async () => {
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      role: 'guardian',
      assets: { a: assetFixture('a', { kind: 'video' }) },
    })
    await detailLoaded()
    expect(await frameMenuItem(user)).toHaveTextContent(ko.frames.exclude)
  })

  it('exclude_menu_blocked_offline_and_pending', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    // 등록 안 된 POST 가 나가면 테스트 실패.
    const offline = renderViewer({ path: '/photos/a', ids: ['a'] })
    await detailLoaded()
    let item = await frameMenuItem(offline.user)
    expect(item).toHaveAttribute('aria-disabled', 'true')
    await offline.user.click(item)
    cleanup()
    onLine.mockReturnValue(true)

    let calls = 0
    let detailCalls = 0
    let respond: (r: Response) => void = () => undefined
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      extra: {
        // 재조회는 응답 없음. 메뉴 전환이 재조회를 기다리지 않는지 확인용.
        'GET /api/assets/a': () => {
          detailCalls += 1
          return detailCalls === 1
            ? json(200, assetFixture('a'))
            : new Promise<Response>(() => undefined)
        },
        'POST /api/frames/excluded': () => {
          calls += 1
          return new Promise<Response>((r) => {
            respond = r
          })
        },
      },
    })
    await clickMenuWhenReady(user, ko.frames.exclude)
    await waitFor(() => {
      expect(calls).toBe(1)
    })
    item = await frameMenuItem(user)
    // 응답 전에는 문구 그대로.
    expect(item).toHaveTextContent(ko.frames.exclude)
    expect(item).toHaveAttribute('aria-disabled', 'true')
    await user.click(item)
    expect(calls).toBe(1)
    await user.keyboard('{Escape}')
    respond(json(200, { similar_ids: [] }))
    expect(await screen.findByText(ko.frames.excluded)).toBeInTheDocument()
    item = await frameMenuItem(user)
    expect(item).toHaveTextContent(ko.frames.include)
    expect(item).not.toHaveAttribute('aria-disabled')
  })

  it('exclude_failure_keeps_state', async () => {
    const { user } = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      extra: {
        'POST /api/frames/excluded': () => apiError(404, 'asset.notFound'),
      },
    })
    await clickMenuWhenReady(user, ko.frames.exclude)
    expect(
      await screen.findByText(ko.errors.asset.notFound),
    ).toBeInTheDocument()
    const item = await frameMenuItem(user)
    expect(item).toHaveTextContent(ko.frames.exclude)
    expect(item).not.toHaveAttribute('aria-disabled')
  })
})

const SIMILAR = /비슷한 사진/
const FRAME_MENU = /액자/

// 제외 상태를 기억하는 서버. similar: 첫 제외 응답의 비슷한 사진.
function frameRoutes(ids: string[], similar: string[] = []) {
  const excluded = new Set<string>()
  const calls: [string, string[]][] = []
  const detailCalls: Record<string, number> = {}
  const routes: Routes = {
    'POST /api/frames/excluded': async (req) => {
      const { asset_ids } = (await req.json()) as { asset_ids: string[] }
      calls.push(['exclude', asset_ids])
      asset_ids.forEach((id) => excluded.add(id))
      return json(200, {
        similar_ids: similar.filter((id) => !excluded.has(id)),
      })
    },
    'POST /api/frames/excluded/remove': async (req) => {
      const { asset_ids } = (await req.json()) as { asset_ids: string[] }
      calls.push(['include', asset_ids])
      asset_ids.forEach((id) => excluded.delete(id))
      return json(204, null)
    },
  }
  for (const id of ids) {
    routes[`GET /api/assets/${id}`] = () => {
      detailCalls[id] = (detailCalls[id] ?? 0) + 1
      return json(200, assetFixture(id, { frame_excluded: excluded.has(id) }))
    }
  }
  return { routes, calls, detailCalls }
}

async function frameMenuItem(user: ReturnType<typeof renderViewer>['user']) {
  await user.click(screen.getByRole('button', { name: ko.viewer.more }))
  return within(await screen.findByRole('menu')).findByRole('menuitem', {
    name: FRAME_MENU,
  })
}

// 좁은 화면으로 시작. 돌려준 함수를 부르면 1024px 이상.
function rotatableScreen() {
  let wide = false
  const listeners = new Set<(e: { matches: boolean }) => void>()
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        get matches() {
          return wide && query === '(min-width: 1024px)'
        },
        media: query,
        addEventListener: (_: string, l: () => void) =>
          query === '(min-width: 1024px)' && listeners.add(l),
        removeEventListener: (_: string, l: () => void) => listeners.delete(l),
      }) as unknown as MediaQueryList,
  )
  return () => {
    wide = true
    listeners.forEach((l) => {
      l({ matches: true })
    })
  }
}

const ALBUM = '00000000-0000-4000-8000-0000000000a1'

async function clickMenuWhenReady(
  user: ReturnType<typeof renderViewer>['user'],
  name: string,
) {
  await detailLoaded()
  await clickMenu(user, name)
}

// 앨범 사진 목록(한 페이지)과 앨범 화면 요약.
function albumRoutes(ids: string[] | (() => string[])): Routes {
  const list = typeof ids === 'function' ? ids : () => ids
  return {
    [`GET /api/albums/${ALBUM}/assets`]: () =>
      json(200, {
        items: list().map((id) => assetSummaryFixture(id)),
        next_cursor: null,
      }),
    [`GET /api/albums/${ALBUM}`]: () =>
      json(200, albumFixture(ALBUM, { photo_count: list().length })),
  }
}

async function clickMenu(
  user: ReturnType<typeof renderViewer>['user'],
  name: string,
) {
  await openMenu(user)
  // 상세가 늦으면 열린 메뉴에 항목이 더해짐.
  await user.click(await screen.findByRole('menuitem', { name }))
}

async function openMenu(user: ReturnType<typeof renderViewer>['user']) {
  await user.click(await screen.findByRole('button', { name: ko.viewer.more }))
  return screen.findByRole('menu')
}

// 메뉴를 열어 항목 이름만 읽고 닫음.
async function menuNames(user: ReturnType<typeof renderViewer>['user']) {
  const menu = await openMenu(user)
  const names = within(menu)
    .getAllByRole('menuitem')
    .map((m) => m.textContent)
  await user.keyboard('{Escape}')
  return names
}

describe('ViewerPage theme', () => {
  afterEach(() => {
    document.documentElement.classList.remove('dark')
  })

  const photo = { a: assetFixture('a', { comment_count: 1, like_count: 1 }) }
  const extra: Routes = {
    'GET /api/assets/a/comments': () =>
      json(200, { items: [commentFixture('c1')], next_cursor: null }),
    'GET /api/assets/a/likes': () => json(200, []),
    'GET /api/albums': () => json(200, []),
  }

  it('desktop_panel_follows_app_theme', async () => {
    wideScreen()
    const wide = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      assets: photo,
      extra,
    })
    await wide.user.click(await screen.findByRole('button', { name: '댓글 1' }))
    const panel = await screen.findByRole('complementary', {
      name: ko.comments.label,
    })
    expect(panel.closest('.dark')).toBeNull()
    document.documentElement.classList.add('dark')
    expect(panel.closest('.dark')).toBe(document.documentElement)
  })

  it('mobile_sheets_follow_app_theme', async () => {
    const mobile = renderViewer({
      path: '/photos/a',
      ids: ['a'],
      assets: photo,
      extra,
    })
    await mobile.user.click(
      await screen.findByRole('button', { name: '댓글 1' }),
    )
    const comments = await screen.findByRole('dialog', { name: '댓글 1' })
    expect(comments.closest('.dark')).toBeNull()
    await mobile.user.keyboard('{Escape}')

    await mobile.user.click(
      screen.getByRole('button', { name: ko.viewer.more }),
    )
    await mobile.user.click(
      within(await screen.findByRole('menu')).getByRole('menuitem', {
        name: ko.albums.addTo,
      }),
    )
    const pick = await screen.findByRole('dialog', { name: ko.albums.addTo })
    expect(pick.closest('.dark')).toBeNull()
  })

  it('bars_stay_dark', async () => {
    const { user } = renderViewer({ path: '/photos/a', ids: ['a'] })
    const like = await detailLoaded()
    const bar = like.closest('.dark')
    expect(bar).not.toBeNull()
    expect(bar).not.toBe(document.documentElement)
    await user.click(screen.getByRole('button', { name: ko.viewer.more }))
    const menu = await screen.findByRole('menu')
    expect(menu.closest('.dark')).not.toBeNull()
  })
})

function wideScreen() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query === '(min-width: 1024px)',
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }) as unknown as MediaQueryList,
  )
}

function at(x: number, y: number) {
  return { pointerId: 1, pointerType: 'touch', clientX: x, clientY: y }
}

function doubleTap(el: HTMLElement) {
  for (let i = 0; i < 2; i++) {
    fireEvent.pointerDown(el, at(200, 300))
    fireEvent.pointerUp(el, at(200, 300))
  }
}

function swipeLeft(el: HTMLElement) {
  fireEvent.pointerDown(el, at(300, 300))
  fireEvent.pointerMove(el, at(250, 300))
  fireEvent.pointerUp(el, at(150, 305))
}

function dragDown(el: HTMLElement) {
  fireEvent.pointerDown(el, at(200, 100))
  fireEvent.pointerMove(el, at(200, 200))
  fireEvent.pointerUp(el, at(200, 300))
}
