import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role, Settings, TrashItem } from '@/api/types'
import { excludedKey } from '@/frames/useExcluded'
import { initI18n } from '@/i18n'
import { json, mockFetch } from '@/test/fetch'
import {
  assetFixture,
  assetSummaryFixture,
  emptyFeedRoutes,
  settingsFixture,
  userFixture,
} from '@/test/fixtures'
import { renderApp } from '@/test/router'

beforeEach(() => {
  initI18n('ko')
})

afterEach(cleanup)

const ID = '00000000-0000-4000-8000-0000000000a1'

function trashItem(id = ID): TrashItem {
  return {
    ...assetSummaryFixture(id),
    deleted_at: '2024-06-01T03:00:00Z',
  }
}

function renderTrash(
  items: TrashItem[],
  extra: Parameters<typeof mockFetch>[0] = {},
  {
    role = 'guardian',
    settings = settingsFixture,
  }: { role?: Role; settings?: Settings } = {},
) {
  mockFetch({
    'GET /api/auth/me': () => json(200, { user: userFixture(role) }),
    'GET /api/settings': () => json(200, settings),
    'GET /api/trash': () => json(200, { items, next_cursor: null }),
    'GET /api/auth/status': () =>
      json(200, { signup_open: false, mail_enabled: false, oidc: null }),
    ...emptyFeedRoutes,
    ...extra,
  })
  return renderApp('/settings/trash')
}

// 이야기, 마일스톤 상세와 아기별 마일스톤 목록(뷰어와 같은 범위).
function expectRecordsInvalidated(invalidate: {
  mock: { calls: unknown[][] }
}) {
  const keys = invalidate.mock.calls.map(
    (c) => (c[0] as { queryKey: unknown }).queryKey,
  )
  expect(keys).toEqual(
    expect.arrayContaining([['story'], ['milestone'], ['milestones']]),
  )
}

describe('TrashPage', () => {
  it('retention_notice', async () => {
    renderTrash(
      [],
      {},
      { settings: { ...settingsFixture, trash_retention_days: 0 } },
    )
    expect(
      await screen.findByText('휴지통을 자동으로 비우지 않아요.'),
    ).toBeInTheDocument()
    cleanup()

    renderTrash(
      [],
      {},
      { settings: { ...settingsFixture, trash_retention_days: 30 } },
    )
    expect(await screen.findByText(/30일/)).toBeInTheDocument()
  })

  it('restore_item', async () => {
    let restored = false
    const posts: string[] = []
    const { user, queryClient } = renderTrash([trashItem()], {
      'GET /api/trash': () =>
        json(200, { items: restored ? [] : [trashItem()], next_cursor: null }),
      [`POST /api/assets/${ID}/restore`]: () => {
        restored = true
        posts.push(ID)
        return json(200, assetFixture(ID))
      },
    })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    await user.click(await screen.findByRole('button', { name: /^사진,/ }))
    const sheet = await screen.findByRole('dialog')
    expect(within(sheet).getByText(/삭제 시각/)).toBeInTheDocument()
    await user.click(within(sheet).getByRole('button', { name: '복구' }))

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /^사진,/ })).toBeNull()
    })
    expect(posts).toEqual([ID])
    expect(await screen.findByText('휴지통이 비어 있어요.')).toBeInTheDocument()
    expectRecordsInvalidated(invalidate)
  })

  // 제외 목록은 휴지통 사진을 빼고 보여 줌. 복구하면 다시 나옴.
  it('restore_invalidates_excluded_photos', async () => {
    const { user, queryClient } = renderTrash([trashItem()], {
      [`POST /api/assets/${ID}/restore`]: () =>
        json(200, assetFixture(ID, { frame_excluded: true })),
    })
    queryClient.setQueryData(excludedKey, { pages: [], pageParams: [] })
    await user.click(await screen.findByRole('button', { name: /^사진,/ }))
    const sheet = await screen.findByRole('dialog')
    await user.click(within(sheet).getByRole('button', { name: '복구' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(queryClient.getQueryState(excludedKey)?.isInvalidated).toBe(true)
  })

  it('permanent_requires_confirm', async () => {
    const deletes: string[] = []
    const { user, queryClient } = renderTrash([trashItem()], {
      [`DELETE /api/assets/${ID}/permanent`]: () => {
        deletes.push(ID)
        return json(204, null)
      },
      'GET /api/babies': () => json(200, []),
    })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    await user.click(await screen.findByRole('button', { name: /^사진,/ }))
    const sheet = await screen.findByRole('dialog')
    await user.click(within(sheet).getByRole('button', { name: '영구 삭제' }))

    const confirm = await screen.findByText('영구 삭제할까요?')
    expect(deletes).toEqual([])
    const dialog = confirm.closest('[role="dialog"]') as HTMLElement
    await user.click(within(dialog).getByRole('button', { name: '영구 삭제' }))
    await waitFor(() => {
      expect(deletes).toEqual([ID])
    })
    expect(await screen.findByText('영구 삭제했어요')).toBeInTheDocument()
    expectRecordsInvalidated(invalidate)
  })

  it('empty_trash_reports_count', async () => {
    const { user } = renderTrash([trashItem()], {
      'POST /api/trash/empty': () => json(200, { deleted: 3 }),
      'GET /api/babies': () => json(200, []),
    })
    await user.click(await screen.findByRole('button', { name: '더보기' }))
    await user.click(
      await screen.findByRole('menuitem', { name: '휴지통 비우기' }),
    )
    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText('1개를 영구 삭제해요. 복구할 수 없어요.'),
    ).toBeInTheDocument()
    await user.click(
      within(dialog).getByRole('button', { name: '휴지통 비우기' }),
    )
    expect(await screen.findByText('3개를 영구 삭제했어요')).toBeInTheDocument()
  })

  it('shows_remaining_days', async () => {
    vi.useFakeTimers({
      toFake: ['Date'],
      now: new Date('2024-06-11T03:00:00Z'),
    })
    try {
      renderTrash([trashItem()])
      // 삭제 2024-06-01 + 보관 30일, 10일 경과.
      expect(await screen.findByText('20일 남음')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('empty_button_disabled_without_items', async () => {
    const { user } = renderTrash([])
    await user.click(await screen.findByRole('button', { name: '더보기' }))
    expect(
      await screen.findByRole('menuitem', { name: '휴지통 비우기' }),
    ).toHaveAttribute('aria-disabled', 'true')
  })

  it('family_redirected', async () => {
    const { router } = renderTrash([], {}, { role: 'family' })
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/settings')
    })
    // 설정 화면 렌더까지 대기. 그 화면의 조회 요청이 테스트 안에서 끝나게.
    expect(
      await screen.findByRole('heading', { level: 2, name: '내 계정' }),
    ).toBeInTheDocument()
  })
})
