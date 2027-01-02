import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AssetPage,
  AssetSummary,
  Baby,
  MilestoneSummary,
  Role,
} from '@/api/types'
import { initI18n } from '@/i18n'
import ko from '@/locales/ko.json'
import { json, mockFetch } from '@/test/fetch'
import {
  apiError,
  assetSummaryFixture,
  babyFixture,
  emptyFeedRoutes,
  milestoneFixture,
  settingsFixture,
  userFixture,
} from '@/test/fixtures'
import { intersectAll } from '@/test/intersection'
import { renderApp } from '@/test/router'

beforeEach(() => {
  initI18n('ko')
  // 인스턴스 시간대(Asia/Seoul) 2026-12-31 12:00.
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date('2026-12-31T03:00:00Z'),
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// 12월 30일 = 10개월 7일.
const HARIN = babyFixture({ name: '하린', birth_date: '2026-02-23' })
const BIG_HARIN = { ...HARIN, birth_date: '2024-02-23' }
// 12월 30일 = 생후 28일.
const IJUN = babyFixture({
  id: '00000000-0000-4000-8000-0000000000b2',
  name: '이준',
  birth_date: '2026-12-03',
  sort_order: 1,
})
const WALK = milestoneFixture('m1', {
  baby_id: HARIN.id,
  preset_key: 'walk_holding',
  achieved_on: '2026-12-30',
})

function photos(date: string, n: number, over: Partial<AssetSummary> = {}) {
  return Array.from({ length: n }, (_, i) =>
    assetSummaryFixture(`${date}-${String(i)}`, { local_date: date, ...over }),
  )
}

function renderDates(
  opts: {
    path?: string
    babies?: Baby[]
    role?: Role
    milestones?: MilestoneSummary[]
    page?: (url: URL) => AssetPage | Response | Promise<AssetPage>
  } = {},
) {
  const requests: URL[] = []
  const babies = opts.babies ?? [HARIN]
  mockFetch({
    ...emptyFeedRoutes,
    'GET /api/auth/me': () =>
      json(200, { user: userFixture(opts.role ?? 'guardian') }),
    'GET /api/settings': () => json(200, settingsFixture),
    'GET /api/babies': () => json(200, babies),
    'GET /api/assets': async (req) => {
      const url = new URL(req.url)
      requests.push(url)
      const body = (await opts.page?.(url)) ?? { items: [], next_cursor: null }
      return body instanceof Response ? body : json(200, body)
    },
    ...Object.fromEntries(
      babies.map((b) => [
        `GET /api/babies/${b.id}/milestones`,
        () =>
          json(
            200,
            (opts.milestones ?? []).filter((m) => m.baby_id === b.id),
          ),
      ]),
    ),
  })
  return { ...renderApp(opts.path ?? '/dates'), requests }
}

// 날짜 묶음(section). 이름 = 제목 + 옆 글자.
function section(name: string) {
  return screen.findByRole('region', { name })
}

describe('DatesPage', () => {
  it('dates_title_rules', async () => {
    const both = { baby_ids: [HARIN.id, IJUN.id] }
    const items = [
      ...photos('2026-12-30', 2, both),
      ...photos('2026-12-27', 1, { baby_ids: [HARIN.id] }),
      ...photos('2025-12-27', 1, { baby_ids: [HARIN.id] }),
    ]
    const page = () => ({ items, next_cursor: null })

    // 아기 하나: 제목 나이, 옆에 날짜와 마일스톤.
    renderDates({ milestones: [WALK], page })
    const first = within(await section('10개월 7일 어제, 잡고 걷기'))
    const link = within(
      first.getByRole('heading', { level: 2, name: '10개월 7일' }),
    ).getByRole('link')
    expect(link).toHaveAttribute('href', '/days/2026-12-30')
    await section('10개월 4일 12월 27일')
    // 태어나기 전이고 올해가 아닌 날.
    await section('출산 예정 D-58 2025년 12월 27일')
    cleanup()

    // 둘과 전체: 제목 날짜, 옆에 그날 태그된 아기의 이름 붙은 나이.
    const two = [BIG_HARIN, IJUN]
    renderDates({ babies: two, milestones: [WALK], page })
    await section('어제 하린 2살 10개월, 이준 생후 28일')
    await section('12월 27일 하린 2살 10개월')
    expect(screen.queryByText(/잡고 걷기/)).toBeNull()
    cleanup()

    // 둘과 하린: 나이 제목. 링크와 사진에 고른 아기 유지.
    renderDates({
      path: `/dates?baby=${HARIN.id}`,
      babies: two,
      milestones: [WALK],
      page,
    })
    const picked = within(await section('2살 10개월 어제, 잡고 걷기'))
    expect(
      within(picked.getByRole('heading')).getByRole('link'),
    ).toHaveAttribute('href', `/days/2026-12-30?baby=${HARIN.id}`)
    expect(picked.getAllByRole('link', { name: /^사진,/ })[0]).toHaveAttribute(
      'href',
      `/photos/2026-12-30-0?baby=${HARIN.id}`,
    )
    cleanup()

    // 아기 없음: 날짜만.
    renderDates({ babies: [], page })
    await section('어제')
    await section('12월 27일')
  })

  it('dates_shows_every_photo', async () => {
    const { requests } = renderDates({
      page: (url) =>
        url.searchParams.get('cursor') === 'c1'
          ? {
              items: [...photos('2026-12-30', 9).slice(8)],
              next_cursor: null,
            }
          : { items: photos('2026-12-30', 8), next_cursor: 'c1' },
    })
    const day = within(await section('10개월 7일 어제'))
    expect(day.getAllByRole('link', { name: /^사진,/ })).toHaveLength(8)
    expect(screen.queryByText(/^\+/)).toBeNull()

    // 끝에 닿으면 다음 페이지. 같은 날이면 제목 하나.
    intersectAll()
    await waitFor(() => {
      expect(day.getAllByRole('link', { name: /^사진,/ })).toHaveLength(9)
    })
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1)
    expect(requests.map((u) => u.searchParams.get('cursor'))).toEqual([
      null,
      'c1',
    ])
  })

  it.each([
    ['guardian', '/dates', ko.feed.empty],
    ['family', '/dates', ko.feed.emptyFamily],
    ['family', `/dates?baby=${HARIN.id}`, ko.feed.emptyFiltered],
  ] as const)('dates_empty %s %s', async (role, path, title) => {
    renderDates({ role, path })
    expect(
      await screen.findByRole('heading', { level: 2, name: title }),
    ).toBeVisible()
    expect(
      screen.queryAllByRole('button', { name: ko.feed.emptyAction }),
    ).toHaveLength(role === 'guardian' ? 1 : 0)
  })

  it('baby_chips_filter', async () => {
    const { user, router, requests } = renderDates({
      babies: [BIG_HARIN, IJUN],
      page: () => ({ items: photos('2026-12-30', 1), next_cursor: null }),
    })
    const chips = within(
      await screen.findByRole('group', { name: ko.feed.babyFilter }),
    )
    const before = router.history.length
    await user.click(chips.getByRole('button', { name: '이준' }))
    await section('생후 28일 어제')
    expect(router.state.location.href).toBe(`/dates?baby=${IJUN.id}`)
    expect(router.history.length).toBe(before)
    expect(requests.at(-1)?.searchParams.get('baby_id')).toBe(IJUN.id)
    cleanup()

    // 아기 하나면 고를 것 없음.
    renderDates({
      page: () => ({ items: photos('2026-12-30', 1), next_cursor: null }),
    })
    await section('10개월 7일 어제')
    expect(screen.queryByRole('group', { name: ko.feed.babyFilter })).toBeNull()
  })

  // 아기를 바꾸고 응답 전까지는 이전 목록. 새로 고른 아기의 나이를 붙이지 않음.
  it('no_wrong_age_while_switching', async () => {
    let respond: (page: AssetPage) => void = () => undefined
    const { user } = renderDates({
      path: `/dates?baby=${HARIN.id}`,
      babies: [BIG_HARIN, IJUN],
      milestones: [WALK],
      page: (url) =>
        url.searchParams.get('baby_id') === IJUN.id
          ? new Promise<AssetPage>((resolve) => {
              respond = resolve
            })
          : {
              items: photos('2026-12-30', 1, { baby_ids: [HARIN.id] }),
              next_cursor: null,
            },
    })
    await section('2살 10개월 어제, 잡고 걷기')
    await user.click(screen.getByRole('button', { name: '이준' }))
    const old = within(await section('어제 하린 2살 10개월'))
    expect(old.getByRole('link', { name: '어제' })).toHaveAttribute(
      'href',
      '/days/2026-12-30',
    )
    expect(old.getByRole('link', { name: /^사진,/ })).toHaveAttribute(
      'href',
      '/photos/2026-12-30-0',
    )
    expect(screen.queryByText(/생후 28일/)).toBeNull()

    respond({
      items: photos('2026-12-30', 1, { baby_ids: [IJUN.id] }),
      next_cursor: null,
    })
    await section('생후 28일 어제')
  })

  it('load_errors_retry', async () => {
    let fail = true
    const { user } = renderDates({
      page: (url) =>
        fail
          ? apiError(500, 'server.internal')
          : url.searchParams.get('cursor')
            ? { items: photos('2026-12-27', 1), next_cursor: null }
            : { items: photos('2026-12-30', 1), next_cursor: 'c1' },
    })
    await screen.findByText(ko.errors.server.internal)
    fail = false
    await user.click(screen.getByRole('button', { name: ko.common.retry }))
    await section('10개월 7일 어제')

    // 다음 페이지 실패: 받은 목록 유지 + 버튼.
    fail = true
    intersectAll()
    await screen.findByText(ko.errors.server.internal)
    expect(screen.getByRole('link', { name: /^사진,/ })).toBeInTheDocument()
    fail = false
    await user.click(screen.getByRole('button', { name: ko.common.retry }))
    await section('10개월 4일 12월 27일')
  })
})
