import { cleanup, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Baby, BabyStats, Role } from '@/api/types'
import { initI18n } from '@/i18n'
import ko from '@/locales/ko.json'
import { json, mockFetch } from '@/test/fetch'
import {
  apiError,
  assetSummaryFixture,
  babyFixture,
  emptyFeedRoutes,
  settingsFixture,
  userFixture,
} from '@/test/fixtures'
import { renderApp } from '@/test/router'

beforeEach(() => {
  initI18n('ko')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => null,
  )
  // 인스턴스 시간대(Asia/Seoul) 2026-11-10 12:00.
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date('2026-11-10T03:00:00Z'),
  })
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const SKY = babyFixture({ birth_date: '2025-09-26' })
const SEA = babyFixture({
  id: '00000000-0000-4000-8000-0000000000b2',
  name: '바다',
  birth_date: '2026-08-10',
  sort_order: 1,
})

function stats(over: Partial<BabyStats> = {}): BabyStats {
  return {
    photo_count: 120,
    video_count: 8,
    day_count: 45,
    age_months: [
      {
        age_month: 13,
        count: 128,
        cover: assetSummaryFixture('c13', { local_date: '2026-11-01' }),
        from: '2026-10-26',
        to: '2026-11-25',
      },
      {
        age_month: 0,
        count: 3,
        cover: assetSummaryFixture('c0', { local_date: '2025-10-01' }),
        from: '2025-09-26',
        to: '2025-10-25',
      },
      {
        age_month: -1,
        count: 2,
        cover: assetSummaryFixture('cb', { local_date: '2025-09-01' }),
        from: null,
        to: '2025-09-25',
      },
    ],
    ...over,
  }
}

function renderBabies(
  path: string,
  babies: Baby[],
  opts: { role?: Role; stats?: BabyStats; statsFail?: boolean } = {},
) {
  const statsRequests: string[] = []
  mockFetch({
    ...emptyFeedRoutes,
    'GET /api/auth/me': () =>
      json(200, { user: userFixture(opts.role ?? 'guardian') }),
    'GET /api/settings': () => json(200, settingsFixture),
    'GET /api/babies': () => json(200, babies),
    ...Object.fromEntries(
      babies.map((b) => [
        `GET /api/babies/${b.id}/stats`,
        () => {
          statsRequests.push(b.id)
          if (opts.statsFail) return apiError(500, 'internal')
          return json(200, opts.stats ?? stats())
        },
      ]),
    ),
    ...Object.fromEntries(
      babies.flatMap((b) => [
        [`GET /api/babies/${b.id}/growth`, () => json(200, [])],
        [`GET /api/babies/${b.id}/milestones`, () => json(200, [])],
      ]),
    ),
  })
  return { ...renderApp(path), statsRequests }
}

describe('BabyProfilePage', () => {
  it('redirects_to_last_baby', async () => {
    localStorage.setItem('cgm.baby.last', SEA.id)
    const { router } = renderBabies('/babies', [SKY, SEA])
    expect(
      await screen.findByRole('heading', { level: 1, name: '바다' }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(`/babies/${SEA.id}`)
    cleanup()

    // 저장된 아기가 지워졌으면 첫째.
    localStorage.setItem('cgm.baby.last', 'gone')
    const second = renderBabies('/babies', [SKY, SEA])
    expect(
      await screen.findByRole('heading', { level: 1, name: '하늘' }),
    ).toBeInTheDocument()
    expect(second.router.state.location.pathname).toBe(`/babies/${SKY.id}`)
  })

  it('unknown_baby_goes_to_first', async () => {
    const { router } = renderBabies('/babies/nope', [SKY])
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/babies/${SKY.id}`)
    })
  })

  it('switcher_only_when_multiple', async () => {
    renderBabies(`/babies/${SKY.id}`, [SKY])
    await screen.findByRole('heading', { level: 1, name: '하늘' })
    expect(screen.queryByRole('navigation', { name: '아기 선택' })).toBeNull()
    cleanup()

    const { user, router } = renderBabies(`/babies/${SKY.id}`, [SKY, SEA])
    const nav = await screen.findByRole('navigation', { name: '아기 선택' })
    expect(within(nav).getByRole('link', { name: '하늘' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    const sea = within(nav).getByRole('link', { name: '바다' })
    expect(sea).not.toHaveAttribute('aria-current')
    await user.click(sea)
    expect(
      await screen.findByRole('heading', { level: 1, name: '바다' }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(`/babies/${SEA.id}`)
    expect(localStorage.getItem('cgm.baby.last')).toBe(SEA.id)
  })

  // 아래 메뉴 "아기"는 마지막에 고른 아기로.
  it('switcher_keeps_last_baby', async () => {
    const { user, router } = renderBabies(`/babies/${SKY.id}`, [SKY, SEA])
    const nav = await screen.findByRole('navigation', { name: '아기 선택' })
    await user.click(within(nav).getByRole('link', { name: '바다' }))
    await screen.findByRole('heading', { level: 1, name: '바다' })

    const tabs = screen.getByTestId('tab-bar')
    await user.click(within(tabs).getByRole('link', { name: '홈' }))
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/')
    })
    await user.click(within(tabs).getByRole('link', { name: '아기' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: '바다' }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(`/babies/${SEA.id}`)
  })

  it('profile_lines', async () => {
    renderBabies(`/babies/${SKY.id}`, [SKY])
    await screen.findByRole('heading', { level: 1, name: '하늘' })
    // 태어난 날 = 1일째.
    expect(screen.getByText('1살 1개월').parentElement).toHaveTextContent(
      /^1살 1개월, D\+411$/,
    )
    expect(screen.getByText('2025년 9월 26일생')).toBeInTheDocument()
  })

  // 앨범 제목 아래 한 줄. 0 인 사진과 영상은 생략.
  it.each([
    [30, 2, 22, '사진 30장, 영상 2개, 기록한 날 22일'],
    [30, 0, 22, '사진 30장, 기록한 날 22일'],
    [0, 2, 1, '영상 2개, 기록한 날 1일'],
  ])(
    'summary_line %i %i %i',
    async (photo_count, video_count, day_count, text) => {
      renderBabies(`/babies/${SKY.id}`, [SKY], {
        stats: stats({ photo_count, video_count, day_count }),
      })
      const albums = await screen.findByRole('region', { name: '개월별 앨범' })
      expect(await within(albums).findByText(text)).toBeInTheDocument()
    },
  )

  it('summary_line_absent_without_stats', async () => {
    renderBabies(`/babies/${SKY.id}`, [SKY], { statsFail: true })
    const albums = await screen.findByRole('region', { name: '개월별 앨범' })
    expect(
      await within(albums).findByRole('button', { name: '다시 시도' }),
    ).toBeInTheDocument()
    expect(within(albums).queryByText(/기록한 날/)).toBeNull()
    cleanup()

    // 사진이 하나도 없으면 빈 안내만.
    renderBabies(`/babies/${SKY.id}`, [SKY], {
      stats: stats({
        photo_count: 0,
        video_count: 0,
        day_count: 0,
        age_months: [],
      }),
    })
    expect(
      await screen.findByText('이 아기의 사진이 아직 없어요'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/기록한 날/)).toBeNull()
  })

  // 구역은 선 없이 제목과 간격으로 구분. 순서는 앨범, 성장, 마일스톤.
  it('sections_without_lines', async () => {
    renderBabies(`/babies/${SKY.id}`, [SKY])
    await screen.findByRole('heading', { level: 1, name: '하늘' })
    const headings = screen.getAllByRole('heading', { level: 2 })
    expect(headings.map((h) => h.textContent)).toEqual([
      '개월별 앨범',
      '성장',
      '마일스톤',
    ])
    for (const h of headings) {
      const section = h.closest('section')
      if (!section) throw new Error('구역 없음')
      expect(section).not.toHaveClass('border-t')
      expect(section.parentElement).not.toHaveClass('border-t')
    }
  })

  it('month_card_labels', async () => {
    renderBabies(`/babies/${SKY.id}`, [SKY])
    const albums = await screen.findByRole('region', { name: '개월별 앨범' })
    const cards = await within(albums).findAllByRole('link')
    expect(cards.map((c) => c.getAttribute('aria-label'))).toEqual([
      '13개월, 128장',
      '첫 달, 3장',
      '태어나기 전, 2장',
    ])
    expect(cards.map((c) => c.getAttribute('href'))).toEqual([
      `/babies/${SKY.id}/age/13`,
      `/babies/${SKY.id}/age/0`,
      `/babies/${SKY.id}/age/before`,
    ])
    // 표지: ready 는 썸네일, 처리 중은 이미지 없이 표시.
    expect(cards[0]?.querySelector('img')).toHaveAttribute(
      'src',
      '/api/assets/c13/thumb.webp',
    )
  })

  // 이름과 장수는 사진을 가리지 않고 아래에.
  it('month_card_caption_below', async () => {
    renderBabies(`/babies/${SKY.id}`, [SKY])
    const card = await screen.findByRole('link', { name: '13개월, 128장' })
    const photo = card.querySelector('img')?.parentElement
    expect(photo).toHaveClass('aspect-square', 'overflow-hidden')
    expect(photo).toHaveTextContent('')
    for (const text of ['13개월', '128장']) {
      const caption = within(card).getByText(text)
      expect(photo).not.toContainElement(caption)
      expect(
        (photo?.compareDocumentPosition(caption) ?? 0) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    }
  })

  it('processing_cover_has_no_image', async () => {
    renderBabies(`/babies/${SKY.id}`, [SKY], {
      stats: stats({
        age_months: [
          {
            age_month: 13,
            count: 1,
            cover: assetSummaryFixture('p1', { status: 'processing' }),
            from: '2026-10-26',
            to: '2026-11-25',
          },
        ],
      }),
    })
    const card = await screen.findByRole('link', { name: '13개월, 1장' })
    expect(card.querySelector('img')).toBeNull()
    expect(
      within(card).getByRole('img', { name: '처리 중' }),
    ).toBeInTheDocument()
  })

  it('failed_cover_shows_warning', async () => {
    renderBabies(`/babies/${SKY.id}`, [SKY], {
      stats: stats({
        age_months: [
          {
            age_month: 13,
            count: 1,
            cover: assetSummaryFixture('f1', { status: 'failed' }),
            from: '2026-10-26',
            to: '2026-11-25',
          },
        ],
      }),
    })
    const card = await screen.findByRole('link', { name: '13개월, 1장' })
    expect(card.querySelector('img')).toBeNull()
    expect(
      within(card).getByRole('img', { name: ko.timeline.failed }),
    ).toBeInTheDocument()
  })

  it('next_anniversary_line', async () => {
    // 2026-08-10 생, 오늘 93일째 → 100일까지 7일.
    renderBabies(`/babies/${SEA.id}`, [SEA])
    await screen.findByRole('heading', { level: 1, name: '바다' })
    expect(screen.getByText('D+93')).toBeInTheDocument()
    expect(screen.getByText('100일까지 7일')).toBeInTheDocument()
  })

  it('due_baby_shows_d_minus', async () => {
    const due = babyFixture({ birth_date: '2026-12-01' })
    renderBabies(`/babies/${due.id}`, [due], {
      stats: stats({
        photo_count: 0,
        video_count: 0,
        day_count: 0,
        age_months: [],
      }),
    })
    await screen.findByRole('heading', { level: 1, name: '하늘' })
    expect(screen.getByText('D-21')).toBeInTheDocument()
    expect(screen.getByText('2026년 12월 1일 출산 예정')).toBeInTheDocument()
  })

  it('empty_babies_by_role', async () => {
    const { user } = renderBabies('/babies', [])
    expect(await screen.findByText('아기를 추가해 주세요')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '아기 추가' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    cleanup()

    renderBabies('/babies', [], { role: 'family' })
    expect(
      await screen.findByText('아직 등록된 아기가 없어요'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '아기 추가' })).toBeNull()
  })
  // 첫 조회 실패 후 다시 받는 중. 설정 확정 전엔 이동 보류(첫째로 갔다 바뀌지 않게).
  it('index_waits_for_settings', async () => {
    let babiesCalls = 0
    let settingsCalls = 0
    let resolveSettings: (r: Response) => void = () => undefined
    mockFetch({
      'GET /api/notifications/unread-count': () => json(200, { count: 0 }),
      'GET /api/auth/me': () => json(200, { user: userFixture('guardian') }),
      'GET /api/settings': () => {
        settingsCalls += 1
        if (settingsCalls === 1) return apiError(500, 'internal')
        return new Promise<Response>((resolve) => {
          resolveSettings = resolve
        })
      },
      'GET /api/babies': () => {
        babiesCalls += 1
        return babiesCalls === 1
          ? apiError(500, 'internal')
          : json(200, [SKY, SEA])
      },
      ...Object.fromEntries(
        [SKY, SEA].flatMap((b) => [
          [`GET /api/babies/${b.id}/stats`, () => json(200, stats())],
          [`GET /api/babies/${b.id}/growth`, () => json(200, [])],
          [`GET /api/babies/${b.id}/milestones`, () => json(200, [])],
        ]),
      ),
    })
    const { router } = renderApp('/babies')
    await waitFor(() => {
      expect(babiesCalls).toBe(2)
      expect(settingsCalls).toBe(2)
    })
    expect(await screen.findByText('불러오는 중…')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/babies')

    resolveSettings(json(200, { ...settingsFixture, primary_baby_id: SEA.id }))
    expect(
      await screen.findByRole('heading', { level: 1, name: '바다' }),
    ).toBeInTheDocument()
    expect(router.state.location.pathname).toBe(`/babies/${SEA.id}`)
  })
})
