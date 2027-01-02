import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Baby, DaySummary, MonthCount } from '@/api/types'
import { initI18n } from '@/i18n'
import { json, mockFetch } from '@/test/fetch'
import {
  assetSummaryFixture,
  babyFixture,
  dayFixture,
  milestoneFixture,
  settingsFixture,
  storyFixture,
  userFixture,
} from '@/test/fixtures'
import { renderApp } from '@/test/router'

const TZ = process.env.TZ

beforeEach(() => {
  initI18n('ko')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => null,
  )
  // 인스턴스 시간대(Asia/Seoul) 2026-11-13 12:00.
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    now: new Date('2026-11-13T03:00:00Z'),
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  process.env.TZ = TZ
})

const SKY = babyFixture({ birth_date: '2025-01-31' })
const SEA = babyFixture({
  id: '00000000-0000-4000-8000-0000000000b2',
  name: '바다',
  birth_date: '2024-03-10',
  sort_order: 1,
})
// 11월 15일 = 생후 400일.
const HARIN = babyFixture({
  id: '00000000-0000-4000-8000-0000000000b3',
  name: '하린',
  birth_date: '2025-10-12',
  sort_order: 2,
})

function previewOf(date: string, n: number) {
  return Array.from({ length: n }, (_, i) =>
    assetSummaryFixture(`${date}-${String(i)}`, { local_date: date }),
  )
}

const DAYS: DaySummary[] = [
  dayFixture('2026-11-12', {
    photo_count: 18,
    preview: previewOf('2026-11-12', 6),
    milestones: [
      milestoneFixture('m1', {
        preset_key: 'walk_alone',
        achieved_on: '2026-11-12',
      }),
    ],
  }),
  dayFixture('2026-11-06', {
    photo_count: 0,
    preview: [],
    uploader_ids: [],
    stories: [
      storyFixture('s1', {
        entry_date: '2026-11-06',
        body: '소파에서 손 놓고 세 걸음\n둘째 줄',
      }),
    ],
  }),
  dayFixture('2026-11-02', {
    photo_count: 3,
    video_count: 1,
    preview: previewOf('2026-11-02', 3),
  }),
  dayFixture('2026-10-20', {
    photo_count: 2,
    preview: previewOf('2026-10-20', 2),
  }),
]

function renderCalendar(
  opts: {
    path?: string
    babies?: Baby[]
    months?: MonthCount[]
    extra?: Parameters<typeof mockFetch>[0]
  } = {},
) {
  const requests: URL[] = []
  mockFetch({
    'GET /api/notifications/unread-count': () => json(200, { count: 0 }),
    'GET /api/auth/me': () => json(200, { user: userFixture('guardian') }),
    'GET /api/settings': () => json(200, settingsFixture),
    'GET /api/babies': () => json(200, opts.babies ?? [SKY]),
    'GET /api/users': () => json(200, { users: [userFixture('guardian')] }),
    'GET /api/days': (req) => {
      const url = new URL(req.url)
      requests.push(url)
      const from = url.searchParams.get('from') ?? ''
      const to = url.searchParams.get('to') ?? ''
      // 서버처럼 최신순.
      const items = DAYS.filter((d) => d.date >= from && d.date <= to)
      return json(200, { items, next_cursor: null })
    },
    'GET /api/assets/months': () => json(200, opts.months ?? []),
    ...opts.extra,
  })
  return { ...renderApp(opts.path ?? '/calendar'), requests }
}

function cell(name: string | RegExp) {
  return screen.getByRole('button', { name })
}

// 10단위 일수 표시. [칸 날짜, 글자].
function marks() {
  return screen
    .queryAllByTestId('day-mark')
    .map((m) => [
      m.closest('button')?.getAttribute('aria-label')?.split(', ')[0],
      m.textContent,
    ])
}

const primaryHarin = {
  'GET /api/settings': () =>
    json(200, { ...settingsFixture, primary_baby_id: HARIN.id }),
}

describe('CalendarPage', () => {
  it('cells_show_records', async () => {
    renderCalendar()
    const c12 = await screen.findByRole('button', {
      name: '11월 12일, 생후 651일, 사진 18장, 마일스톤 혼자 걷기',
    })
    // 대표 사진 = preview[0] 썸네일. 마일스톤 = 폭죽.
    expect(c12.querySelector('img')).toHaveAttribute(
      'src',
      '/api/assets/2026-11-12-0/thumb.webp',
    )
    expect(within(c12).getByTestId('milestone-mark')).toBeInTheDocument()
    expect(within(c12).queryByTestId('story-mark')).toBeNull()

    // 글만 있는 날 = 연필.
    const c6 = cell('11월 6일, 생후 645일, 이야기 1개')
    expect(c6.querySelector('img')).toBeNull()
    expect(within(c6).getByTestId('story-mark')).toBeInTheDocument()

    expect(
      cell('11월 2일, 생후 641일, 사진 3장, 영상 1개').querySelector('img'),
    ).not.toBe(null)

    // 기록 없는 날.
    const c3 = cell('11월 3일, 생후 642일')
    expect(c3.querySelector('img')).toBeNull()
    expect(within(c3).queryByTestId('story-mark')).toBeNull()

    // 오늘 = 강조 테두리, 기본 고른 날.
    const today = cell('11월 13일, 생후 652일')
    expect(today).toHaveAttribute('aria-current', 'date')
    expect(today).toHaveAttribute('aria-pressed', 'true')
    expect(c12).toHaveAttribute('aria-pressed', 'false')
  })

  it('select_then_open', async () => {
    const { router, user } = renderCalendar({
      extra: {
        'GET /api/days/2026-11-12': () =>
          json(200, {
            ...dayFixture('2026-11-12', { photo_count: 18 }),
            prev_date: null,
            next_date: null,
          }),
        'GET /api/assets': () => json(200, { items: [], next_cursor: null }),
      },
    })
    const c12 = await screen.findByRole('button', { name: /^11월 12일, / })
    const before = router.history.length

    await user.click(c12)

    await waitFor(() => {
      expect(router.state.location.search).toEqual({ date: '2026-11-12' })
    })
    // 고르기는 기록에 남지 않음.
    expect(router.history.length).toBe(before)
    expect(c12).toHaveAttribute('aria-pressed', 'true')
    // 마일스톤은 날짜 아래 줄. 제목 이름은 날짜만(오늘, 어제 대신 월 일).
    const preview = screen.getByRole('article', { name: '11월 12일' })
    expect(
      within(preview).getByRole('heading', { level: 3, name: '11월 12일' }),
    ).toBeInTheDocument()
    expect(within(preview).getByText('혼자 걷기')).toBeInTheDocument()
    // 미리보기 = 모자이크 + 그날 화면 링크.
    expect(
      within(preview).getByRole('link', { name: '11월 12일 18개 모두 보기' }),
    ).toBeInTheDocument()
    expect(
      within(preview).getByRole('link', { name: '11월 12일' }),
    ).toHaveAttribute('href', '/days/2026-11-12')

    // 글만 있는 날: 이야기.
    await user.click(cell(/^11월 6일, /))
    const text = await screen.findByRole('article', { name: '11월 6일' })
    expect(
      within(text).getByText(/소파에서 손 놓고 세 걸음/),
    ).toBeInTheDocument()
    expect(
      within(text).getByRole('link', { name: '11월 6일' }),
    ).toHaveAttribute('href', '/days/2026-11-06')

    // 고른 칸 다시 누르면 그날 화면.
    await user.click(c12)
    await user.click(c12)
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/days/2026-11-12')
    })
  })

  // 날 고르기, 달 이동, 아기 바꾸기는 보던 자리 그대로.
  it('keeps_scroll_position', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo')
    const { user, router } = renderCalendar({
      path: '/calendar?month=2026-11&date=2026-11-02',
      babies: [SKY, babyFixture({ id: 'b2', name: '바다', sort_order: 1 })],
    })
    const settle = async (search: RegExp) => {
      await waitFor(() => {
        expect(router.state.status).toBe('idle')
        expect(router.state.location.href).toMatch(search)
      })
    }
    await user.click(await screen.findByRole('button', { name: /^11월 6일/ }))
    await settle(/date=2026-11-06/)
    scrollTo.mockClear()
    await user.click(cell(/^11월 12일/))
    await settle(/date=2026-11-12/)
    await user.click(cell('바다'))
    await settle(/baby=b2/)
    await user.click(cell('이전 달'))
    await settle(/month=2026-10/)
    expect(scrollTo).not.toHaveBeenCalled()
  })

  // 달이나 아기를 바꿔 조회하는 동안 미리보기 자리(높이)만 유지. 이전 내용은 안 보임.
  it('preview_keeps_height_while_loading', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(320)
    let release = () => {}
    const { user } = renderCalendar({
      path: '/calendar?date=2026-11-12',
      babies: [SKY, SEA],
      extra: {
        'GET /api/days': async (req) => {
          const params = new URL(req.url).searchParams
          const from = params.get('from') ?? ''
          if (params.get('baby_id') && from === '2026-11-01') {
            await new Promise<void>((r) => {
              release = r
            })
          }
          const items = DAYS.filter(
            (d) => d.date.slice(0, 7) === from.slice(0, 7),
          )
          return json(200, { items, next_cursor: null })
        },
      },
    })
    await screen.findByRole('article', { name: '11월 12일' })
    const space = screen.getByTestId('calendar-preview')
    expect(space.style.minHeight).toBe('')

    await user.click(screen.getByRole('button', { name: '바다' }))
    await waitFor(() => {
      expect(space.style.minHeight).toBe('320px')
    })
    expect(space).toBeEmptyDOMElement()
    release()
    expect(
      await within(space).findByRole('article', { name: '11월 12일' }),
    ).toBeInTheDocument()
    expect(space.style.minHeight).toBe('')
  })

  it('preview_empty_day', async () => {
    renderCalendar()
    // 기본 고른 날 = 오늘(기록 없음).
    const preview = await screen.findByRole('region', { name: '11월 13일' })
    expect(
      within(preview).getByRole('heading', { level: 3, name: '11월 13일' }),
    ).toBeInTheDocument()
    expect(
      within(preview).getByText('이 날은 기록이 없어요'),
    ).toBeInTheDocument()
    expect(within(preview).queryByRole('link')).toBeNull()
  })

  // 홈의 하루 묶음과 같은 모양.
  it('preview_matches_home', async () => {
    const day = dayFixture('2026-11-10', {
      photo_count: 7,
      video_count: 1,
      preview: previewOf('2026-11-10', 6),
      baby_ids: [SKY.id, SEA.id],
      like_count: 16,
      comment_count: 5,
      stories: [
        storyFixture('s1', { entry_date: '2026-11-10', body: '첫 이야기' }),
        storyFixture('s2', { entry_date: '2026-11-10', body: '둘째 이야기' }),
      ],
      milestones: [
        milestoneFixture('m1', {
          baby_id: SKY.id,
          preset_key: 'walk_alone',
          achieved_on: '2026-11-10',
        }),
      ],
    })
    renderCalendar({
      path: '/calendar?date=2026-11-10',
      babies: [SKY, SEA],
      extra: {
        'GET /api/days': () => json(200, { items: [day], next_cursor: null }),
      },
    })
    const preview = within(
      await screen.findByRole('article', { name: '11월 10일' }),
    )
    const more = preview.getByRole('link', { name: '11월 10일 8개 모두 보기' })
    expect(more).toHaveTextContent('+2')
    expect(more).toHaveAttribute('href', '/days/2026-11-10')
    expect(preview.getByRole('link', { name: '11월 10일' })).toHaveAttribute(
      'href',
      '/days/2026-11-10',
    )
    // 올린 사람과 장수, 반응 글자. 누르면 그날 화면.
    const meta = preview.getByText('좋아요 16').closest('a')
    expect(meta).toHaveAttribute('href', '/days/2026-11-10')
    expect(meta).toHaveTextContent(/사진 7장, 영상 1개/)
    expect(meta).toHaveTextContent('댓글 5')
    // 이야기 전부. 여러 아기면 마일스톤과 나이에 이름.
    expect(preview.getByText('첫 이야기')).toBeInTheDocument()
    expect(preview.getByText('둘째 이야기')).toBeInTheDocument()
    expect(preview.getByText('하늘 혼자 걷기')).toBeInTheDocument()
    expect(preview.getByText(/하늘 1살 9개월, 바다 2살 8개월/)).toBeVisible()
  })

  it('month_nav', async () => {
    const { router, user, requests } = renderCalendar()
    await screen.findByRole('heading', { name: '2026년 11월' })
    // 이번 달 다음은 못 감. 미래 칸 누를 수 없음.
    expect(screen.getByRole('button', { name: '다음 달' })).toBeDisabled()
    expect(
      await screen.findByRole('button', { name: '11월 14일, 생후 653일' }),
    ).toBeDisabled()
    expect(cell('11월 13일, 생후 652일')).toBeEnabled()
    // 이전 달 미리 받기. 미래 달은 요청 없음.
    await waitFor(() => {
      expect(requests.map((u) => u.searchParams.get('from'))).toContain(
        '2026-10-01',
      )
    })
    expect(requests.map((u) => u.searchParams.get('from'))).not.toContain(
      '2026-12-01',
    )
    expect(requests[0]?.searchParams.get('to')).toBe('2026-11-30')
    expect(requests[0]?.searchParams.get('limit')).toBe('31')

    await user.click(screen.getByRole('button', { name: '이전 달' }))
    await screen.findByRole('heading', { name: '2026년 10월' })
    expect(router.state.location.search).toEqual({ month: '2026-10' })
    expect(screen.getByRole('button', { name: '다음 달' })).toBeEnabled()
    // 지난 달 기본 고른 날 = 마지막 기록한 날. 미래 아님.
    const c20 = await screen.findByRole('button', { name: /^10월 20일, / })
    expect(c20).toHaveAttribute('aria-pressed', 'true')
    expect(cell('10월 31일, 생후 639일')).toBeEnabled()

    // 왼쪽으로 밀면 다음 달(칸 위에서 시작해도).
    fireEvent.pointerDown(c20, { pointerId: 1, clientX: 300, clientY: 200 })
    fireEvent.pointerUp(c20, { pointerId: 1, clientX: 200, clientY: 210 })
    await screen.findByRole('heading', { name: '2026년 11월' })

    // 이번 달에서 왼쪽은 그대로.
    const c13 = cell('11월 13일, 생후 652일')
    fireEvent.pointerDown(c13, { pointerId: 1, clientX: 300, clientY: 200 })
    fireEvent.pointerUp(c13, { pointerId: 1, clientX: 200, clientY: 210 })
    expect(screen.getByRole('heading', { name: '2026년 11월' })).toBeVisible()

    // 오른쪽으로 밀면 이전 달.
    fireEvent.pointerDown(c13, { pointerId: 1, clientX: 100, clientY: 200 })
    fireEvent.pointerUp(c13, { pointerId: 1, clientX: 200, clientY: 200 })
    await screen.findByRole('heading', { name: '2026년 10월' })
  })

  it('calendar_uses_instance_today', async () => {
    // 기기 시간대 UTC 기준 11월 12일 15:30. 인스턴스(Asia/Seoul)는 11월 13일 00:30.
    process.env.TZ = 'UTC'
    vi.setSystemTime(new Date('2026-11-12T15:30:00Z'))
    renderCalendar()
    const c13 = await screen.findByRole('button', {
      name: '11월 13일, 생후 652일',
    })
    await waitFor(() => {
      expect(c13).toHaveAttribute('aria-current', 'date')
    })
    expect(c13).toBeEnabled()
    expect(c13).toHaveAttribute('aria-pressed', 'true')
    expect(cell(/^11월 12일, /)).not.toHaveAttribute('aria-current')
    expect(cell('11월 14일, 생후 653일')).toBeDisabled()
  })

  it.each([
    '/calendar?month=2026-13&baby=b1',
    '/calendar?month=2026-12',
    '/calendar?month=abc',
    '/calendar?date=2026-02-30',
    '/calendar?month=2026-11&date=nope',
  ])('invalid_month_redirects %s', async (path) => {
    const { router } = renderCalendar({ path })
    await waitFor(() => {
      expect(router.state.location.href).toBe('/calendar')
    })
    expect(router.history.length).toBe(1)
    await screen.findByRole('heading', { name: '2026년 11월' })
  })

  it('date_outside_month_ignored', async () => {
    const { router } = renderCalendar({
      path: '/calendar?month=2026-10&date=2026-11-12',
    })
    const c20 = await screen.findByRole('button', { name: /^10월 20일, / })
    // 달 밖 날짜는 무시. 기본 고른 날.
    await waitFor(() => {
      expect(c20).toHaveAttribute('aria-pressed', 'true')
    })
    expect(router.state.location.search).toEqual({
      month: '2026-10',
      date: '2026-11-12',
    })
    cleanup()

    // 이번 달의 미래 날짜도 무시.
    renderCalendar({ path: '/calendar?date=2026-11-20' })
    await waitFor(() => {
      expect(cell('11월 13일, 생후 652일')).toHaveAttribute(
        'aria-pressed',
        'true',
      )
    })
  })

  it('baby_chip_filters', async () => {
    const { router, user, requests } = renderCalendar({ babies: [SKY, SEA] })
    const title = await screen.findByRole('heading', { name: '2026년 11월' })
    const sea = await screen.findByRole('button', { name: '바다' })
    // 날짜 화면과 같은 자리. 고르기 줄 바로 아래, 달 제목 위.
    expect(
      sea.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    await user.click(sea)

    await waitFor(() => {
      expect(router.state.location.search).toEqual({ baby: SEA.id })
    })
    expect(router.state.location.pathname).toBe('/calendar')
    await waitFor(() => {
      expect(
        requests.some(
          (u) =>
            u.searchParams.get('baby_id') === SEA.id &&
            u.searchParams.get('from') === '2026-11-01',
        ),
      ).toBe(true)
    })
    expect(screen.getByRole('button', { name: '바다' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  // 지워진 아기 주소로 들어와도 전체로 돌아갈 수 있음. 일수 없음(날짜 화면과 같은 규칙).
  it('deleted_baby_can_reset', async () => {
    const { router, user } = renderCalendar({ path: '/calendar?baby=gone' })
    const all = await screen.findByRole('button', { name: '전체' })
    expect(all).toHaveAttribute('aria-pressed', 'false')
    await screen.findByRole('button', { name: /^11월 12일, 사진/ })
    expect(marks()).toEqual([])

    await user.click(all)
    await waitFor(() => {
      expect(router.state.location.href).toBe('/calendar')
    })
    expect(screen.queryByRole('button', { name: '전체' })).toBeNull()
    await waitFor(() => {
      expect(marks()).not.toEqual([])
    })
  })

  it('month_total_line', async () => {
    const { user } = renderCalendar()
    expect(
      await screen.findByText('사진 21장, 영상 1개, 기록한 날 3일'),
    ).toBeInTheDocument()

    // 0 항목 생략.
    await user.click(screen.getByRole('button', { name: '이전 달' }))
    expect(await screen.findByText('사진 2장, 기록한 날 1일')).toBeVisible()

    // 기록 없는 달은 줄 없음.
    await user.click(screen.getByRole('button', { name: '이전 달' }))
    await screen.findByRole('heading', { name: '2026년 9월' })
    await waitFor(() => {
      expect(screen.queryByText(/기록한 날/)).toBeNull()
    })
  })

  it('month_picker', async () => {
    const { router, user } = renderCalendar({
      months: [
        { month: '2026-11', count: 3 },
        { month: '2024-03', count: 1 },
      ],
    })
    await user.click(await screen.findByRole('button', { name: /2026년 11월/ }))
    const dialog = await screen.findByRole('dialog', { name: '달 고르기' })
    // 기록 있는 가장 오래된 해 ~ 올해.
    await within(dialog).findByRole('heading', { name: '2024년' })
    expect(
      within(dialog).getByRole('heading', { name: '2025년' }),
    ).toBeVisible()
    expect(
      within(dialog).getByRole('heading', { name: '2026년' }),
    ).toBeVisible()
    expect(within(dialog).queryByRole('heading', { name: '2023년' })).toBeNull()
    // 이번 달 이후 비활성.
    expect(
      within(dialog).getByRole('button', { name: '2026년 12월' }),
    ).toBeDisabled()
    expect(
      within(dialog).getByRole('button', { name: '2026년 11월' }),
    ).toHaveAttribute('aria-pressed', 'true')

    await user.click(within(dialog).getByRole('button', { name: '2025년 3월' }))

    await screen.findByRole('heading', { name: '2025년 3월' })
    expect(router.state.location.search).toEqual({ month: '2025-03' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })

  it('month_picker_without_records', async () => {
    const { user } = renderCalendar({ months: [] })
    await user.click(await screen.findByRole('button', { name: /2026년 11월/ }))
    const dialog = await screen.findByRole('dialog', { name: '달 고르기' })
    // 기록 없으면 올해만.
    await within(dialog).findByRole('heading', { name: '2026년' })
    expect(within(dialog).getAllByRole('heading')).toHaveLength(2)
  })

  // 칸 표시는 하나만. 마일스톤, 글(사진 없을 때), 10단위 일수 순서.
  it('cell_mark_priority', async () => {
    // 300일째 = 11월 12일.
    const baby = babyFixture({ birth_date: '2026-01-17' })
    const extra = (days: DaySummary[]) => ({
      'GET /api/days': () => json(200, { items: days, next_cursor: null }),
    })
    const kinds = (el: HTMLElement) =>
      within(el)
        .queryAllByTestId(/-mark$/)
        .map((m) => m.dataset.testid)
    const story = storyFixture('s1', { entry_date: '2026-11-12' })
    const milestone = milestoneFixture('m1', {
      preset_key: 'walk_alone',
      achieved_on: '2026-11-12',
    })
    const noPhoto = { photo_count: 0, preview: [] }

    // 마일스톤 > 글 > 일수. 이름에는 모두 남음.
    renderCalendar({
      babies: [baby],
      extra: extra([
        dayFixture('2026-11-12', {
          ...noPhoto,
          stories: [story],
          milestones: [milestone],
        }),
      ]),
    })
    const all = await screen.findByRole('button', {
      name: '11월 12일, 생후 300일, 이야기 1개, 마일스톤 혼자 걷기',
    })
    expect(kinds(all)).toEqual(['milestone-mark'])
    cleanup()

    // 글만 있는 날 = 연필과 옅은 강조 바탕.
    renderCalendar({
      babies: [baby],
      extra: extra([
        dayFixture('2026-11-12', { ...noPhoto, stories: [story] }),
      ]),
    })
    const text = await screen.findByRole('button', {
      name: '11월 12일, 생후 300일, 이야기 1개',
    })
    expect(kinds(text)).toEqual(['story-mark'])
    expect(text).toHaveClass('bg-accent-soft')
    cleanup()

    // 사진이 있으면 글 표시 없음. 일수.
    renderCalendar({
      babies: [baby],
      extra: extra([dayFixture('2026-11-12', { stories: [story] })]),
    })
    const photo = await screen.findByRole('button', {
      name: '11월 12일, 생후 300일, 사진 1장, 이야기 1개',
    })
    expect(kinds(photo)).toEqual(['day-mark'])
    expect(photo).not.toHaveClass('bg-accent-soft')
    cleanup()

    // 기록 없는 날.
    renderCalendar({ babies: [baby], extra: extra([]) })
    const none = await screen.findByRole('button', {
      name: '11월 12일, 생후 300일',
    })
    expect(kinds(none)).toEqual(['day-mark'])
    expect(none).toHaveTextContent(/^12300일$/)
    expect(none).not.toHaveClass('bg-accent-soft')
    expect(kinds(cell('11월 11일, 생후 299일'))).toEqual([])
  })

  // 누구 일수인지 알 수 있을 때만. 아기가 하나거나 고른 아기가 있을 때.
  it('day_marks_need_one_baby', async () => {
    const { user } = renderCalendar({
      babies: [SKY, HARIN],
      extra: primaryHarin,
    })
    // 읽히는 이름에는 대표 아기 일수가 그대로.
    await screen.findByRole('button', { name: '11월 15일, 생후 400일' })
    expect(marks()).toEqual([])

    await user.click(screen.getByRole('button', { name: '하린' }))
    await waitFor(() => {
      expect(marks()).toEqual([
        ['11월 5일', '390일'],
        ['11월 15일', '400일'],
        ['11월 25일', '410일'],
      ])
    })
  })

  it('day_mark_english', async () => {
    renderCalendar({
      babies: [HARIN],
      extra: {
        'GET /api/auth/me': () =>
          json(200, { user: { ...userFixture('guardian'), locale: 'en' } }),
      },
    })
    await waitFor(() => {
      expect(marks()).toEqual([
        ['November 5', '390d'],
        ['November 15', '400d'],
        ['November 25', '410d'],
      ])
    })
  })

  it('label_has_day_number', async () => {
    renderCalendar({ babies: [SKY, HARIN], extra: primaryHarin })
    expect(
      await screen.findByRole('button', { name: '11월 15일, 생후 400일' }),
    ).toBeDisabled()
    expect(
      cell('11월 12일, 생후 397일, 사진 18장, 마일스톤 혼자 걷기'),
    ).toBeInTheDocument()
  })

  it('future_mark_dimmed', async () => {
    renderCalendar({ babies: [HARIN] })
    const future = await screen.findByRole('button', {
      name: '11월 15일, 생후 400일',
    })
    // 흐림은 보조 글자색(대비 4.5:1 유지), 투명도 없음.
    const mark = within(future).getByTestId('day-mark')
    expect(mark).toHaveClass('text-muted-foreground')
    expect(mark).not.toHaveClass('text-accent-ink')
    expect(mark.className).not.toMatch(/opacity/)
    // 12px, 700.
    expect(mark).toHaveClass('text-[12px]', 'font-bold')
    expect(
      within(cell('11월 5일, 생후 390일')).getByTestId('day-mark'),
    ).toHaveClass('text-accent-ink')
  })

  // 칩으로 고른 아기가 대표 아기보다 우선.
  it('marks_follow_chip', async () => {
    const { user } = renderCalendar({
      babies: [SKY, HARIN],
      extra: primaryHarin,
    })
    await screen.findByRole('button', { name: '11월 15일, 생후 400일' })
    await user.click(screen.getByRole('button', { name: '하늘' }))
    await waitFor(() => {
      expect(marks()).toEqual([
        ['11월 1일', '640일'],
        ['11월 11일', '650일'],
        ['11월 21일', '660일'],
      ])
    })
    expect(cell('11월 13일, 생후 652일')).toBeInTheDocument()
  })

  // 태어난 날 = 1. 출생 전 칸은 숫자, 일수 이름 없음.
  it('no_marks_before_birth', async () => {
    renderCalendar({
      path: '/calendar?month=2026-10',
      babies: [babyFixture({ birth_date: '2026-10-15' })],
    })
    await screen.findByRole('button', { name: '10월 15일, 생후 1일' })
    expect(cell('10월 14일')).toBeInTheDocument()
    expect(marks()).toEqual([['10월 24일', '10일']])
    cleanup()

    // 출산 예정 아기는 표시 없음.
    renderCalendar({ babies: [babyFixture({ birth_date: '2027-01-01' })] })
    await screen.findByRole('heading', { name: '2026년 11월' })
    await screen.findByRole('button', { name: /^11월 12일, / })
    expect(marks()).toEqual([])
    expect(cell('11월 13일')).toBeInTheDocument()
  })
})
