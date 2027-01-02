import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AssetPage, Role } from '@/api/types'
import { initI18n } from '@/i18n'
import ko from '@/locales/ko.json'
import { json, mockFetch } from '@/test/fetch'
import {
  assetSummaryFixture,
  emptyFeedRoutes,
  settingsFixture,
  userFixture,
} from '@/test/fixtures'
import { intersectAll } from '@/test/intersection'
import { renderApp } from '@/test/router'

beforeEach(() => {
  initI18n('ko')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function video(id: string) {
  return assetSummaryFixture(id, { kind: 'video', duration_ms: 5000 })
}

function renderVideos(page: (url: URL) => AssetPage, role: Role = 'family') {
  const requests: URL[] = []
  mockFetch({
    ...emptyFeedRoutes,
    'GET /api/auth/me': () => json(200, { user: userFixture(role) }),
    'GET /api/albums': () => json(200, []),
    'GET /api/settings': () => json(200, settingsFixture),
    'GET /api/assets': (req) => {
      const url = new URL(req.url)
      requests.push(url)
      return json(200, page(url))
    },
  })
  return { ...renderApp('/albums/videos'), requests }
}

describe('VideosPage', () => {
  it('videos_only', async () => {
    const { requests } = renderVideos((url) =>
      url.searchParams.get('cursor') === 'c1'
        ? { items: [video('c')], next_cursor: null }
        : { items: [video('a'), video('b')], next_cursor: 'c1' },
    )
    expect(
      await screen.findByRole('heading', { level: 1, name: ko.gather.title }),
    ).toBeVisible()
    const main = within(screen.getByRole('main'))
    const tiles = await main.findAllByRole('link', { name: /^영상,/ })
    expect(tiles).toHaveLength(2)
    expect(tiles[0]).toHaveAttribute('href', '/photos/a?from=videos')

    intersectAll()
    await waitFor(() => {
      expect(main.getAllByRole('link', { name: /^영상,/ })).toHaveLength(3)
    })
    expect(requests.map((u) => u.searchParams.get('kind'))).toEqual([
      'video',
      'video',
    ])
    expect(requests.map((u) => u.searchParams.get('cursor'))).toEqual([
      null,
      'c1',
    ])
    expect(requests[0]?.searchParams.get('baby_id')).toBeNull()
    // 뒤로 버튼 없이 모아보기 줄로 이동.
    expect(screen.queryByRole('button', { name: ko.me.back })).toBeNull()
  })

  // 안내는 올릴 수 있는 사람과 보는 사람이 다름.
  it.each([
    ['guardian', '영상도 사진처럼 올리면 여기에 모여요.'],
    ['family', '영상이 올라오면 여기에 모여요.'],
  ] as const)('empty_message %s', async (role, hint) => {
    renderVideos(() => ({ items: [], next_cursor: null }), role)
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: '아직 영상이 없어요',
      }),
    ).toBeVisible()
    expect(screen.getByText(hint)).toBeVisible()
  })
})
