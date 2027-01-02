import {
  BABY_NAME,
  createInvitePath,
  createRecords,
  createStory,
  FILES,
  openViewerMenu,
  OWNER,
  expect,
  expectClearOfActionBar,
  expectGatherBarSticks,
  expectNoHorizontalOverflow,
  expectThumbnailsLoaded,
  firstBaby,
  chooseGather,
  gatherPicker,
  listAssets,
  mockActionBars,
  mockLongLists,
  resetRecords,
  resetStories,
  STORY_FILE,
  test,
  tiles,
} from './fixtures'
import type { Page } from '@playwright/test'
import type { Baby, User } from '@/api/types'

// 달력의 아기 고르기 줄을 띄우는 가짜 둘째.
const TWIN = '00000000-0000-4000-8000-0000000000b2'

type Point = { x: number; y: number }

// 손가락 끌기. Playwright touchscreen 은 누르기만 지원해 CDP 터치 이벤트 사용.
async function touchDrag(page: Page, from: Point, to: Point) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [from],
  })
  const steps = 10
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        {
          x: from.x + ((to.x - from.x) * i) / steps,
          y: from.y + ((to.y - from.y) * i) / steps,
        },
      ],
    })
  }
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  })
  await cdp.detach()
}

async function doubleTap(page: Page, at: Point) {
  await page.touchscreen.tap(at.x, at.y)
  await page.touchscreen.tap(at.x, at.y)
}

// desktop 이 만든 데이터 사용(사진 2장, 영상 1개).

test('screens_fit_width', async ({ ownerPage: page }) => {
  await page.goto('/')
  await expectThumbnailsLoaded(page, 2)
  await expectNoHorizontalOverflow(page)

  // 사진 있는 날의 그날 화면(홈 날짜 링크).
  await page
    .getByRole('main')
    .getByRole('article')
    .first()
    .getByRole('heading')
    .getByRole('link')
    .click()
  await expect(page).toHaveURL(/\/days\//)
  await expect(tiles(page).first()).toBeVisible()
  await expectNoHorizontalOverflow(page)

  // 아기 화면(마지막 본 아기로 이동) → 개월 앨범.
  await page.goto('/babies')
  await expect(page).toHaveURL(/\/babies\/[0-9a-f-]+$/)
  await expect(
    page.getByRole('heading', { level: 1, name: BABY_NAME }),
  ).toBeVisible()
  await expect(
    page.getByRole('region', { name: '개월별 앨범' }).locator('img').first(),
  ).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await page
    .getByRole('region', { name: '개월별 앨범' })
    .getByRole('link', { name: '2개월, 2장' })
    .click()
  await expect(page).toHaveURL(/\/age\/2$/)
  // 비슷한 사진 2장이라 한 칸.
  await expect(tiles(page)).toHaveCount(1)
  await expect(
    page.getByRole('link', { name: /비슷한 사진 1장$/ }),
  ).toBeVisible()
  await expectNoHorizontalOverflow(page)

  await page.goto('/settings/trash')
  await expect(page.getByRole('heading', { name: '휴지통' })).toBeVisible()
  await expectNoHorizontalOverflow(page)

  // desktop favorites_flow 가 담은 사진 2장.
  await page.goto('/albums/favorites')
  await expect(page.getByRole('heading', { name: '모아보기' })).toBeVisible()
  await expect(tiles(page)).toHaveCount(2)
  await expectNoHorizontalOverflow(page)

  await page.goto('/family')
  await expect(page.getByText(OWNER.displayName).first()).toBeVisible()
  await expectNoHorizontalOverflow(page)

  await page.goto('/settings')
  await expect(
    page.getByRole('link', { name: `${OWNER.displayName} 관리자` }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: /^가족 \d+명$/ })).toBeVisible()
  await expectNoHorizontalOverflow(page)

  await page.goto('/settings/general')
  await expect(
    page.getByRole('heading', { level: 1, name: '시스템 일반' }),
  ).toBeVisible()
  await expect(page.getByLabel('시간대')).toBeVisible()
  await expectNoHorizontalOverflow(page)

  await page.goto('/settings/media')
  await expect(
    page.getByRole('heading', { level: 1, name: '시스템 사진 처리' }),
  ).toBeVisible()
  await expect(page.getByRole('button', { name: '다시 만들기' })).toBeVisible()
  await expectNoHorizontalOverflow(page)

  // desktop frame_starts_offline 이 연결해 둔 긴 이름 액자. 재시도로 남은 액자가 더 있어도 무방.
  await page.goto('/settings/frames')
  await expect(
    page.getByRole('heading', { level: 1, name: '디지털 액자' }),
  ).toBeVisible()
  await expect(
    page
      .getByRole('main')
      .getByRole('listitem')
      .filter({ hasText: '긴이름액자'.repeat(10) })
      .first(),
  ).toBeVisible()
  await expectNoHorizontalOverflow(page)
})

// 그날 화면 날짜 띠. 다른 기록 날 칸을 눌러 이동.
test('day_strip_tap', async ({ ownerPage: page }) => {
  await page.goto('/')
  await page
    .getByRole('main')
    .getByRole('article')
    .filter({ has: page.getByRole('link', { name: /^사진,/ }) })
    .getByRole('heading')
    .getByRole('link')
    .click()
  await expect(page).toHaveURL(/\/days\/\d{4}-\d{2}-\d{2}$/)

  const strip = page.getByRole('navigation', { name: '날짜 이동' })
  await expect(strip).toBeVisible()
  const current = strip.locator('a[aria-current="date"]')
  await expect(current).toHaveCount(1)
  const fromHref = (await current.getAttribute('href')) ?? ''
  const other = strip.locator('a:not([aria-current])').first()
  const toHref = (await other.getAttribute('href')) ?? ''
  expect(toHref).toMatch(/\/days\/\d{4}-\d{2}-\d{2}$/)
  expect(toHref).not.toBe(fromHref)

  await other.tap()
  await expect(page).toHaveURL(new RegExp(`${toHref}$`))
  await expect(strip.locator(`a[href="${toHref}"]`)).toHaveAttribute(
    'aria-current',
    'date',
  )
  await expect(strip.locator(`a[href="${fromHref}"]`)).not.toHaveAttribute(
    'aria-current',
    'date',
  )
  await expectNoHorizontalOverflow(page)
})

test('browse_screens_fit_width', async ({ ownerPage: page }) => {
  await page.goto('/dates')
  await expect(tiles(page)).toHaveCount(3)
  await expectNoHorizontalOverflow(page)

  // 사진이 있는 달(2024년 5월)의 달력. 칸 라벨이 사진 수를 포함.
  await page.goto('/calendar?month=2024-05')
  await expect(
    page.getByRole('button', { name: '5월 1일, 생후 62일, 사진 2장' }),
  ).toBeVisible()
  await expectNoHorizontalOverflow(page)

  await page.goto('/albums')
  await expect(
    page.getByRole('heading', { level: 1, name: '모아보기' }),
  ).toBeVisible()
  await expectNoHorizontalOverflow(page)

  // 긴 이름(공백 없음) 앨범 화면과 뷰어 앨범에 담기 시트. 끝나면 지움.
  const headers = { 'X-Requested-With': 'Chagokmoa' }
  const name = '하늘빛처럼맑은아기의첫번째여행'.repeat(3)
  const photos = (await listAssets(page)).filter((a) => a.kind === 'photo')
  const created = await page.request.post('/api/albums', {
    headers,
    data: { name, asset_ids: photos.map((a) => a.id) },
  })
  expect(created.status(), await created.text()).toBe(201)
  const { id } = (await created.json()) as { id: string }
  try {
    await page.goto('/albums')
    await expect(
      page.getByRole('link', { name: new RegExp(`^${name},`) }),
    ).toBeVisible()
    await expectNoHorizontalOverflow(page)

    await page.goto(`/albums/${id}`)
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    const grid = page.getByRole('list', { name: '앨범 사진' })
    await expect(grid.getByRole('link')).toHaveCount(photos.length)
    await expectNoHorizontalOverflow(page)

    await grid.getByRole('link').first().click()
    await expect(page).toHaveURL(/\/photos\/[0-9a-f-]+\?from=album&of=/)
    await openViewerMenu(page, '앨범에 담기')
    const sheet = page.getByRole('dialog', { name: '앨범에 담기' })
    await expect(sheet.getByRole('checkbox', { name })).toBeChecked()
    await expectNoHorizontalOverflow(page)
  } finally {
    const del = await page.request.delete(`/api/albums/${id}`, { headers })
    expect(del.status()).toBeLessThan(300)
  }
})

test.describe('긴 목록', () => {
  // 목록 가로채기는 서비스 워커가 없어야 동작.
  test.use({ serviceWorkers: 'block' })

  test('gather_bar_sticks', async ({ ownerPage: page }) => {
    await mockLongLists(page)
    await expectGatherBarSticks(page)

    // 가장 좁은 화면. 이름이 가장 긴 즐겨찾기도 제목 옆에 들어가고 메뉴 다섯 줄이 모두 보임.
    await page.setViewportSize({ width: 320, height: 568 })
    await page.goto('/albums/favorites')
    const picker = gatherPicker(page, '즐겨찾기')
    await expect(picker).toBeInViewport({ ratio: 1 })
    await expectNoHorizontalOverflow(page)
    await picker.click()
    const options = page.getByRole('menuitemradio')
    await expect(options).toHaveCount(5)
    for (const option of await options.all()) {
      await expect(option).toBeInViewport({ ratio: 1 })
    }
  })

  // 모아보기 → 사진 → 닫기. 같은 스크롤 위치.
  test('dates_flow', async ({ ownerPage: page }) => {
    await mockLongLists(page)
    await page.goto('/')
    await page
      .getByTestId('tab-bar')
      .getByRole('link', { name: '모아보기' })
      .click()
    await expect(page).toHaveURL(/\/dates$/)
    // 실제 사진은 복제 뒤, 맨 아래.
    await expect(tiles(page)).toHaveCount(123)
    const photo = tiles(page).last()
    await photo.scrollIntoViewIfNeeded()
    const before = await page.evaluate(() => window.scrollY)
    expect(before).toBeGreaterThan(1000)
    await photo.click()
    await expect(page).toHaveURL(/\/photos\/[0-9a-f-]+$/)
    await expect(page.getByRole('button', { name: '닫기' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/\/dates$/)
    await expect(photo).toBeInViewport()
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(before)
  })

  // 앨범과 제외한 사진의 고르기 줄. 알약과 토스트는 줄 위, 고르기가 끝나면 원래 자리.
  test('select_bar_stays_clear', async ({ ownerPage: page }) => {
    const created = await page.request.post('/api/albums', {
      headers: { 'X-Requested-With': 'Chagokmoa' },
      data: { name: '고르기 줄' },
    })
    expect(created.status(), await created.text()).toBe(201)
    const { id } = (await created.json()) as { id: string }
    try {
      await mockActionBars(page)
      const pill = page.getByRole('button', { name: '이어서 올릴 사진 1개' })
      for (const [path, action] of [
        [`/albums/${id}`, '앨범에서 빼기 (1)'],
        ['/settings/frames/excluded', '액자에 다시 보이기 (1)'],
      ] as const) {
        await page.goto(path)
        await expect(pill).toBeVisible()
        const before = (await pill.boundingBox())?.y
        await page.getByRole('button', { name: '고르기', exact: true }).click()
        await page
          .getByRole('main')
          .getByRole('button', { name: /^사진,/ })
          .first()
          .click()
        await expectClearOfActionBar(
          page,
          page.getByRole('button', { name: action }),
        )
        // 많이 내린 채 끝내도 보던 자리.
        await page.evaluate(() => {
          window.scrollTo(0, 1200)
        })
        await page.getByRole('button', { name: '취소' }).click()
        expect((await pill.boundingBox())?.y, path).toBe(before)
        await expect(
          page.getByRole('button', { name: '고르기', exact: true }),
        ).toBeFocused()
        expect(await page.evaluate(() => window.scrollY), path).toBe(1200)
      }

      // 가장 좁은 영어 화면에서 100장 이상 골라도 줄과 글자가 화면 안.
      await page.route('**/api/auth/me', async (route) => {
        const res = await route.fetch()
        const body = (await res.json()) as { user: User }
        await route.fulfill({
          response: res,
          json: { user: { ...body.user, locale: 'en' } },
        })
      })
      await page.setViewportSize({ width: 320, height: 640 })
      for (const [path, name] of [
        [`/albums/${id}`, 'Remove from album (120)'],
        ['/settings/frames/excluded', 'Show on frames again (120)'],
      ] as const) {
        await page.goto(path)
        await page.getByRole('button', { name: 'Select', exact: true }).click()
        await page
          .getByRole('main')
          .getByRole('button', { name: /^Photo,/ })
          .evaluateAll((els) => {
            for (const e of els) if (e instanceof HTMLElement) e.click()
          })
        const button = page.getByRole('button', { name })
        await expectNoHorizontalOverflow(page)
        await expect(button).toBeInViewport({ ratio: 1 })
        expect(
          await button.evaluate((e) => ({
            fits:
              e.scrollWidth <= e.clientWidth &&
              e.scrollHeight <= e.clientHeight,
            height: e.getBoundingClientRect().height,
          })),
        ).toEqual({ fits: true, height: 44 })
      }
    } finally {
      const del = await page.request.delete(`/api/albums/${id}`, {
        headers: { 'X-Requested-With': 'Chagokmoa' },
      })
      expect(del.status()).toBeLessThan(300)
    }
  })

  // 키보드로 오갈 때 포커스가 아래 메뉴와 붙은 머리글 뒤에 숨지 않음.
  test('keyboard_focus_stays_clear', async ({ ownerPage: page }) => {
    const baby = await firstBaby(page)
    const created = await page.request.post('/api/albums', {
      headers: { 'X-Requested-With': 'Chagokmoa' },
      data: { name: '키보드' },
    })
    expect(created.status(), await created.text()).toBe(201)
    const { id } = (await created.json()) as { id: string }
    await mockLongLists(page)
    await mockActionBars(page)
    // 세로 사진(4:5)이 머리글과 메뉴 사이에 다 들어가는 높이.
    await page.setViewportSize({ width: 360, height: 780 })
    // 포커스된 요소가 메뉴나 머리글과 겹치는 높이.
    const covered = () =>
      page.evaluate(() => {
        const el = document.activeElement
        // 끝까지 가면 body.
        if (!el || el === document.body) return 0
        const at = el.getBoundingClientRect()
        return Math.max(
          0,
          ...Array.from(document.querySelectorAll('[data-tab-bar], header'))
            .filter((bar) => !bar.contains(el))
            .map((bar) => {
              const box = bar.getBoundingClientRect()
              return Math.min(at.bottom, box.bottom) - Math.max(at.top, box.top)
            }),
        )
      })
    try {
      for (const path of [
        '/',
        '/dates',
        `/babies/${baby.id}`,
        '/settings',
        `/albums/${id}`,
      ]) {
        await page.goto(path)
        await page.waitForLoadState('networkidle')
        for (const key of ['Tab', 'Shift+Tab']) {
          for (let i = 0; i < 25; i++) {
            await page.keyboard.press(key)
            expect(await covered(), `${path} ${key}`).toBeLessThanOrEqual(1)
          }
        }
      }
    } finally {
      const del = await page.request.delete(`/api/albums/${id}`, {
        headers: { 'X-Requested-With': 'Chagokmoa' },
      })
      expect(del.status()).toBeLessThan(300)
    }
  })

  // 이야기 상세의 반응 줄. 좋아요가 실패해도 버튼을 가리지 않음.
  test('reaction_bar_stays_clear', async ({ ownerPage: page }) => {
    const [photo] = await listAssets(page)
    if (!photo) throw new Error('사진 없음')
    const baby = await firstBaby(page)
    const story = await createStory(page, {
      entry_date: photo.local_date,
      body: '모래를 만졌다\n'.repeat(60),
      baby_ids: [baby.id],
      asset_ids: [],
    })
    try {
      await mockActionBars(page)
      await page.goto(`/stories/${story.id}`)
      await expectClearOfActionBar(
        page,
        page.getByRole('button', { name: '좋아요', exact: true }),
      )
    } finally {
      await resetStories(page)
    }
  })

  // 내린 채 날을 고르면 그 자리. 같은 곳을 한 번 더 누르면 그날 화면, 뒤로 오면 다시 그 자리.
  test('calendar_keeps_scroll', async ({ ownerPage: page }) => {
    await page.route(/\/api\/babies$/, async (route) => {
      const res = await route.fetch()
      const babies = (await res.json()) as Baby[]
      await route.fulfill({
        response: res,
        json: babies.flatMap((b) => [b, { ...b, id: TWIN, name: '둘째' }]),
      })
    })
    // 둘째의 기록은 첫째와 같게.
    await page.route(/\/api\/days\?.*baby_id=/, async (route) => {
      const url = new URL(route.request().url())
      url.searchParams.delete('baby_id')
      await route.fulfill({ response: await route.fetch({ url: url.href }) })
    })
    await page.setViewportSize({ width: 393, height: 500 })
    await page.goto('/calendar?month=2024-05&date=2024-05-02')
    await expect(page.getByText('이 날은 기록이 없어요')).toBeVisible()
    const scrollY = () => page.evaluate(() => window.scrollY)
    const scrollTo = async (y: number) => {
      await page.evaluate((top) => {
        window.scrollTo(0, top)
      }, y)
      await expect.poll(scrollY).toBe(y)
    }

    await scrollTo(100)
    // click() 은 누르기 전에 스스로 스크롤하므로 보이는 자리를 직접 누름.
    const centerOf = async (name: string | RegExp) => {
      const box = await page
        .getByRole('button', { name, exact: true })
        .boundingBox()
      if (!box) throw new Error('누를 위치 없음')
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    const at = await centerOf(/^5월 1일,/)
    await page.touchscreen.tap(at.x, at.y)
    await expect(page).toHaveURL(/date=2024-05-01/)
    await expect(page.getByRole('article', { name: '5월 1일' })).toBeVisible()
    expect(await scrollY()).toBe(100)
    await page.touchscreen.tap(at.x, at.y)
    await expect(page).toHaveURL(/\/days\/2024-05-01/)
    await expect(tiles(page)).toHaveCount(2)
    await page.goBack()
    await expect(page).toHaveURL(/\/calendar\?.*date=2024-05-01/)
    await expect.poll(scrollY).toBe(100)

    // 아기 바꾸기, 달 이동.
    await scrollTo(20)
    const twin = await centerOf('둘째')
    await page.touchscreen.tap(twin.x, twin.y)
    await expect(page).toHaveURL(new RegExp(`baby=${TWIN}`))
    await expect(page.getByRole('article', { name: '5월 1일' })).toBeVisible()
    expect(await scrollY()).toBe(20)
    await page.getByRole('button', { name: '이전 달' }).click()
    await expect(page).toHaveURL(/month=2024-04/)
    await expect(
      page.getByRole('button', { name: '2024년 4월', exact: true }),
    ).toBeVisible()
    expect(await scrollY()).toBe(20)

    // 메뉴로 다른 화면에 가면 맨 위부터.
    await chooseGather(page, '날짜')
    await expect(page).toHaveURL(/\/dates/)
    await expect.poll(scrollY).toBe(0)
  })
})

// 비로그인 화면. ownerPage 와 별개의 새 컨텍스트(쿠키 없음).
test('auth_screens_fit_width', async ({ page, request }) => {
  await page.goto('/login')
  await expect(page.getByRole('heading', { name: '차곡모아' })).toBeVisible()
  await expect(
    page.getByRole('button', { name: /(다크|라이트) 모드로 바꾸기/ }),
  ).toBeVisible()
  await expect(
    page.getByRole('button', { name: '비밀번호를 잊었어요' }),
  ).toBeVisible()
  // 로그인(OIDC) 미설정 스택: SSO 버튼 없음.
  await expect(page.locator('a[href*="/api/auth/oidc/start"]')).toHaveCount(0)
  await expectNoHorizontalOverflow(page)

  await page.goto(await createInvitePath(request))
  await expect(page.getByRole('heading', { name: /초대했어요$/ })).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await page.getByLabel('표시 이름').fill('이모')
  await page.getByRole('button', { name: '다음' }).click()
  await expect(
    page.getByRole('heading', { name: '아이디와 비밀번호를 정해 주세요' }),
  ).toBeVisible()
  await expectNoHorizontalOverflow(page)
  // 마지막 제출 버튼이 장식 언덕 시작 위치보다 위.
  const submit = await page
    .getByRole('button', { name: '계정 만들기' })
    .boundingBox()
  const hills = await page.locator('[data-auth-hills]').boundingBox()
  if (!submit || !hills) throw new Error('버튼 또는 언덕 위치 없음')
  expect(submit.y + submit.height).toBeLessThanOrEqual(hills.y)

  await page.goto('/invite/not-a-real-link')
  await expect(
    page.getByRole('heading', { name: '초대 링크가 올바르지 않아요' }),
  ).toBeVisible()
  await expectNoHorizontalOverflow(page)
})

// 가족 초대로 가입한 새 컨텍스트. 하단 탭은 다른 역할과 같고 올리기 없음.
test('family_tab_bar_fits_width', async ({ page, request }) => {
  await page.goto(await createInvitePath(request))
  await page.getByLabel('표시 이름').fill('삼촌')
  await page.getByRole('button', { name: '다음' }).click()
  await page.getByLabel('아이디').fill(`mfamily${String(test.info().retry)}`)
  await page.getByLabel('비밀번호', { exact: true }).fill('e2e-family-password')
  await page
    .getByLabel('비밀번호 확인', { exact: true })
    .fill('e2e-family-password')
  await page.getByRole('button', { name: '계정 만들기' }).click()
  await expect(page).toHaveURL(/\/$/)

  const tabs = page.getByTestId('tab-bar')
  await expect(tabs.getByRole('link')).toHaveText([
    '홈',
    '모아보기',
    '아기',
    '설정',
  ])
  await expect(
    page.getByRole('button', { name: '올리기', exact: true }),
  ).toHaveCount(0)
  await expectThumbnailsLoaded(page, 2)
  await expectNoHorizontalOverflow(page)
  // 고정 위치라 문서 넘침에 안 잡힘. 탭 줄 자체 검사.
  expect(
    await tabs
      .getByRole('list')
      .evaluate((e) => e.scrollWidth <= e.clientWidth),
  ).toBe(true)

  await tabs.getByRole('link', { name: '아기' }).click()
  await expect(page).toHaveURL(/\/babies\/[0-9a-f-]+$/)
  await expect(
    page.getByRole('heading', { level: 1, name: BABY_NAME }),
  ).toBeVisible()
  await expect(tabs.getByRole('link', { name: '아기' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expectNoHorizontalOverflow(page)
})

// 데스크톱 reactions_round_trip 이 남긴 댓글이 보이는 시트.
test('comment_sheet_fits_width', async ({ ownerPage: page }) => {
  await page.goto('/')
  await expectThumbnailsLoaded(page, 2)
  await tiles(page).first().click()
  await expect(page).toHaveURL(/\/photos\//)
  await expectNoHorizontalOverflow(page)
  await page.getByRole('button', { name: /^댓글/ }).click()
  const sheet = page.getByRole('dialog', { name: /^댓글/ })
  await expect(sheet.getByRole('textbox', { name: '댓글 입력' })).toBeVisible()
  await expect(sheet.getByText(/고마워요/)).toBeVisible()
  await expectNoHorizontalOverflow(page)

  // 뒤로 가기는 시트만 닫고, 한 번 더 누르면 온 화면.
  const photoUrl = page.url().replace(/\?.*/, '')
  await page.goBack()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(photoUrl)
  await expect(page.getByRole('button', { name: /^댓글/ })).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)

  // 닫기 버튼으로 닫은 뒤에는 한 번에 온 화면. 정보 시트도 같음.
  await tiles(page).first().click()
  await page.getByRole('button', { name: /^댓글/ }).click()
  await sheet.getByRole('button', { name: '닫기' }).click()
  await expect(sheet).toHaveCount(0)
  await expect(page).toHaveURL(photoUrl)
  await openViewerMenu(page, '정보')
  const info = page.getByRole('dialog', { name: '정보' })
  await expect(info).toBeVisible()
  await info.getByRole('button', { name: '닫기' }).click()
  await expect(info).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
})

test('viewer_nav_buttons_visible', async ({ ownerPage: page }) => {
  await page.goto('/')
  await expect(tiles(page)).toHaveCount(2)
  const prev = page.getByRole('button', { name: '이전' })
  const next = page.getByRole('button', { name: '다음' })

  // 영상이 최신이라 첫 항목. 다음만.
  await page.getByRole('link', { name: /^영상,/ }).click()
  await expect(page.locator('main video')).toBeVisible()
  const videoUrl = page.url()
  await expect(next).toBeInViewport()
  // 재생 막대는 좋아요, 댓글 막대 바로 위. 겹침 없음.
  const gap = await page.evaluate(() => {
    const seek = document.querySelector('main input[type="range"]')
    const bar = document.querySelector('[data-viewer-bar]')
    if (!seek?.parentElement || !bar) throw new Error('막대 없음')
    return (
      bar.getBoundingClientRect().top -
      seek.parentElement.getBoundingClientRect().bottom
    )
  })
  expect(Math.abs(gap)).toBeLessThanOrEqual(1)
  for (const name of [/^좋아요/, /^댓글/]) {
    const button = page.getByRole('button', { name })
    await expect(button).toBeInViewport({ ratio: 1 })
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  }
  // 재생 버튼으로 재생 시작. 자동 재생 없음.
  const video = page.locator('main video')
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true)
  await page.getByRole('button', { name: '재생', exact: true }).click()
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.paused))
    .toBe(false)
  await expect(prev).toHaveCount(0)
  await expectNoHorizontalOverflow(page)

  // 가운데 사진. 둘 다.
  await next.click()
  await expect(page).not.toHaveURL(videoUrl)
  const middleUrl = page.url()
  await expect(page.locator('main img')).toBeVisible()
  await expect(prev).toBeInViewport()
  await expect(next).toBeInViewport()
  await expectNoHorizontalOverflow(page)

  // 마지막 사진. 이전만. 이동마다 주소 확인 후 다음 클릭.
  await next.click()
  await expect(page).not.toHaveURL(middleUrl)
  await expect(next).toHaveCount(0)
  await expect(prev).toBeInViewport()
  await prev.click()
  await expect(page).toHaveURL(middleUrl)
  await prev.click()
  await expect(page).toHaveURL(videoUrl)
  // 영상으로 돌아가도 버튼 유지.
  await expect(page.locator('main video')).toBeVisible()
  await expect(next).toBeInViewport()
})

test('upload_sheet_and_pill', async ({ ownerPage: page }) => {
  await page.goto('/')
  await expect(tiles(page)).toHaveCount(2)
  // 아래 메뉴 올리기 → 올리기 시트 → 선택창 → 아래 확인 시트. 이미 올린 사진이라 "이미 있어요"로 끝남.
  await page
    .getByTestId('tab-bar')
    .getByRole('button', { name: '올리기' })
    .click()
  const add = page.getByRole('dialog', { name: '무엇을 올릴까요?' })
  await expect(add).toBeVisible()
  await expectNoHorizontalOverflow(page)
  const chooser = page.waitForEvent('filechooser')
  await add.getByRole('button', { name: '사진, 영상 고르기' }).click()
  await (await chooser).setFiles(FILES.jpg)
  const confirm = page.getByRole('dialog', { name: '사진 1장 올리기' })
  await expect(confirm).toBeVisible()
  await expectNoHorizontalOverflow(page)
  await confirm.getByRole('button', { name: '올리기' }).click()

  // 알약은 탭 바 위.
  const pill = page.getByRole('button', { name: '1개 올렸어요' })
  await expect(pill).toBeVisible({ timeout: 30_000 })
  const pillBox = await pill.boundingBox()
  const barBox = await page.getByTestId('tab-bar').boundingBox()
  if (!pillBox || !barBox) throw new Error('알약·탭 바 위치 없음')
  expect(pillBox.y + pillBox.height).toBeLessThanOrEqual(barBox.y)
  await expect(pill).toBeHidden({ timeout: 10_000 })
})

// 올리기는 메뉴가 있는 모든 화면에. 맨 아래로 내려도 본문 끝과 알약이 메뉴 위.
test('upload_button_and_pill_fit', async ({ ownerPage: page }) => {
  const baby = await firstBaby(page)
  const bar = page.getByTestId('tab-bar')
  const upload = bar.getByRole('button', { name: '올리기' })
  // 맨 아래로 내렸을 때 본문 내용의 끝.
  const contentBottom = () =>
    page.getByRole('main').evaluate((m) => {
      window.scrollTo(0, document.documentElement.scrollHeight)
      const pad = parseFloat(getComputedStyle(m).paddingBottom)
      return m.getBoundingClientRect().bottom - pad
    })
  for (const path of [
    '/',
    '/dates',
    '/calendar',
    '/albums',
    `/babies/${baby.id}`,
    '/settings',
    '/albums/favorites',
    `/babies/${baby.id}/growth`,
  ]) {
    await page.goto(path)
    await expect(upload).toBeInViewport({ ratio: 1 })
    await expectNoHorizontalOverflow(page)
    // 고정 위치라 문서 넘침에 안 잡힘. 메뉴 줄과 칸 자체 검사.
    const fits = await bar
      .locator('ul, a, button')
      .evaluateAll((els) => els.every((e) => e.scrollWidth <= e.clientWidth))
    expect(fits, path).toBe(true)
    const uploadBox = await upload.boundingBox()
    const barBox = await bar.boundingBox()
    if (!uploadBox || !barBox) throw new Error('버튼, 메뉴 위치 없음')
    expect(uploadBox.width, path).toBeGreaterThanOrEqual(44)
    expect(uploadBox.height, path).toBeGreaterThanOrEqual(44)
    expect(await contentBottom(), path).toBeLessThanOrEqual(barBox.y)
  }

  // 새로고침 전 남은 업로드(이어 올리기 대기) 알약. 끝나면 지움.
  await page.goto('/')
  await page.evaluate(() => {
    localStorage.setItem(
      'cgm.upload.pending',
      JSON.stringify([
        {
          id: 'e2e-pill',
          name: 'a.jpg',
          size: 1,
          lastModified: 1,
          babyIds: [],
        },
      ]),
    )
  })
  try {
    await page.reload()
    const pill = page.getByRole('button', { name: '이어서 올릴 사진 1개' })
    await expect(pill).toBeVisible()
    await expectNoHorizontalOverflow(page)
    const bottom = await contentBottom()
    const pillBox = await pill.boundingBox()
    const barBox = await bar.boundingBox()
    const viewport = page.viewportSize()
    if (!pillBox || !barBox || !viewport)
      throw new Error('알약, 메뉴 위치 없음')
    expect(pillBox.x).toBeGreaterThanOrEqual(0)
    expect(pillBox.x + pillBox.width).toBeLessThanOrEqual(viewport.width)
    expect(pillBox.y + pillBox.height).toBeLessThanOrEqual(barBox.y)
    // 알약도 본문 끝을 가리지 않음.
    expect(bottom).toBeLessThanOrEqual(pillBox.y)

    // 아래 메뉴가 없는 이야기 쓰기는 화면 바로 아래(12px).
    await page.goto('/stories/new')
    await expect(pill).toBeVisible()
    await expect(bar).toHaveCount(0)
    const low = await pill.boundingBox()
    if (!low) throw new Error('알약 위치 없음')
    expect(low.y + low.height).toBe(viewport.height - 12)
    expect(await contentBottom()).toBeLessThanOrEqual(low.y)

    // 데스크톱 왼쪽 메뉴의 올리기는 알약과 높이가 겹쳐도 포커스로 본문이 밀리지 않음.
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/settings')
    await expect(pill).toBeVisible()
    await page.getByRole('button', { name: '올리기' }).focus()
    await page.keyboard.press('Shift+Tab')
    await page.evaluate(() => {
      window.scrollTo(0, 0)
    })
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: '올리기' })).toBeFocused()
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
  } finally {
    await page.evaluate(() => {
      localStorage.removeItem('cgm.upload.pending')
    })
  }
})

test('viewer_zoom_and_dismiss', async ({ ownerPage: page }) => {
  await page.goto('/')
  await expect(tiles(page)).toHaveCount(2)
  // 첫 사진은 목록 중간(영상이 최신). 다음 항목 있음.
  await page
    .getByRole('link', { name: /^사진,/ })
    .first()
    .click()
  await expect(page).toHaveURL(/\/photos\//)
  const url = page.url()
  await expect(page.getByRole('button', { name: '닫기' })).toBeFocused()
  await expect(page.locator('main img').first()).toBeVisible()

  const viewport = page.viewportSize()
  if (!viewport) throw new Error('화면 크기 없음')
  const center = { x: viewport.width / 2, y: viewport.height / 2 }
  // 확대 단추는 데스크톱 전용(휴대폰은 숨김). 상태 확인용.
  const zoomOut = page.getByRole('button', {
    name: '화면에 맞추기',
    includeHidden: true,
  })
  const zoomIn = page.getByRole('button', {
    name: '크게 보기',
    includeHidden: true,
  })

  // 두 번 눌러 확대 → 가로로 끌어도 넘기지 않고 이동만.
  await doubleTap(page, center)
  await expect(zoomOut).toHaveCount(1)
  await touchDrag(
    page,
    { x: center.x + 80, y: center.y },
    { x: center.x - 120, y: center.y },
  )
  await expect(zoomOut).toHaveCount(1)
  expect(page.url()).toBe(url)

  // 다시 두 번 눌러 맞춤 → 아래로 끌어 닫기.
  await doubleTap(page, center)
  await expect(zoomIn).toHaveCount(1)
  await touchDrag(
    page,
    { x: center.x, y: center.y - 100 },
    { x: center.x, y: center.y + 200 },
  )
  await expect(page).toHaveURL(/\/$/)
})

// 영상 날에 사진 2장(다른 날)을 붙인 긴 이야기. 끝나면 지움(뒤 테스트의 하루 묶음 유지).
test('story_screens_fit_width', async ({ ownerPage: page }) => {
  // 앞 데스크톱 시도가 남긴 이야기 사진까지 정리.
  await resetStories(page, STORY_FILE)
  const assets = await listAssets(page)
  const video = assets.find((a) => a.kind === 'video')
  if (!video) throw new Error('영상 없음')
  const res = await page.request.get('/api/babies')
  const babies = (await res.json()) as Baby[]
  // 띄어쓰기 없는 긴 낱말: 줄바꿈 누락 시 가로 넘침.
  const body = `${'모래놀이'.repeat(40)} 바다에 다녀왔어요\n${'파도 소리 '.repeat(200)}`
  const story = await createStory(page, {
    entry_date: video.local_date,
    body,
    baby_ids: babies.map((b) => b.id),
    asset_ids: assets.filter((a) => a.kind === 'photo').map((a) => a.id),
  })
  try {
    // 홈: 영상 날 모자이크 → 메타 줄 → 이야기(3줄 접힘, 다른 날 썸네일).
    await page.goto('/')
    const card = page
      .getByRole('main')
      .getByRole('article')
      .filter({ has: page.getByRole('link', { name: /^영상,/ }) })
    await expect(card.getByText('사진 2장')).toBeVisible()
    const more = card.getByRole('button', { name: '더 보기' })
    await expect(more).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await more.click()
    const less = card.getByRole('button', { name: '접기' })
    await expect(less).toBeFocused()
    await expectNoHorizontalOverflow(page)
    // 붙은 머리글 자리로 올라간 버튼이 머리글을 덮지 않음.
    const covering = await less.evaluate((el) => {
      window.scrollBy(0, el.getBoundingClientRect().top - 4)
      const { left, top, height } = el.getBoundingClientRect()
      const hit = document.elementFromPoint(left + 8, top + height / 2)
      return { top: Math.round(top), covers: el.contains(hit) }
    })
    expect(covering).toEqual({ top: 4, covers: false })

    // 이야기 상세.
    await card.getByRole('link', { name: / 이야기: / }).click()
    await expect(page).toHaveURL(new RegExp(`/stories/${story.id}$`))
    await expect(
      page.getByRole('list', { name: '붙인 사진' }).locator('img'),
    ).toHaveCount(2)
    // 긴 이야기에서도 스크롤 없이 좋아요 줄이 탭 바 위에 붙어 보임. 끝까지 내려도 같음.
    const comments = page.getByRole('button', { name: '댓글', exact: true })
    await expect(comments).toBeInViewport({ ratio: 1 })
    const layout = () =>
      page.evaluate(() => {
        const tabs = document.querySelector('[data-testid="tab-bar"]')
        const bar = document.querySelector('main [data-action-bar]')
        if (!tabs || !bar) throw new Error('좋아요 줄 없음')
        return {
          screens: document.documentElement.scrollHeight / window.innerHeight,
          gap: Math.abs(
            tabs.getBoundingClientRect().top -
              bar.getBoundingClientRect().bottom,
          ),
        }
      })
    const before = await layout()
    expect(before.screens).toBeGreaterThan(1.5)
    expect(before.gap).toBeLessThanOrEqual(1)
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight)
    })
    expect((await layout()).gap).toBeLessThanOrEqual(1)
    await expectNoHorizontalOverflow(page)

    // 사진과 같은 댓글 시트. 뒤로 가기는 시트만 닫고 보던 자리 유지.
    const scrollY = () => page.evaluate(() => window.scrollY)
    await page.evaluate(() => {
      window.scrollTo(0, 200)
    })
    await expect.poll(scrollY).toBe(200)
    await comments.click()
    const sheet = page.getByRole('dialog', { name: /^댓글/ })
    await expect(sheet).toBeVisible()
    await page.goBack()
    await expect(sheet).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`/stories/${story.id}$`))
    expect(await scrollY()).toBe(200)
    await comments.click()
    await sheet.getByRole('textbox', { name: '댓글 입력' }).fill('파도 좋다')
    await sheet.getByRole('button', { name: '올리기' }).click()
    await expect(sheet.getByText('파도 좋다')).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await sheet.getByRole('button', { name: '닫기' }).click()
    await expect(sheet).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`/stories/${story.id}$`))
    expect(await scrollY()).toBe(200)
    await page.goBack()
    await expect(page).toHaveURL(/\/$/)

    // 그날 화면(사진 그리드 뒤 이야기 전체).
    await page.goto(`/days/${video.local_date}`)
    await expect(page.getByRole('link', { name: / 이야기: / })).toBeVisible()
    await expectNoHorizontalOverflow(page)

    // 아래 메뉴 올리기 → 이야기.
    await page.goto('/')
    await page
      .getByTestId('tab-bar')
      .getByRole('button', { name: '올리기' })
      .click()
    await page
      .getByRole('dialog', { name: '무엇을 올릴까요?' })
      .getByRole('button', { name: '이야기' })
      .click()
    await expect(page).toHaveURL(/\/stories\/new$/)
    await expect(page.getByRole('textbox', { name: '이야기' })).toBeVisible()
    await expectNoHorizontalOverflow(page)
  } finally {
    await resetStories(page, STORY_FILE)
  }
})

// 띄어쓰기 없는 긴 이름과 메모의 기록. 끝나면 지움(뒤 시도와 데스크톱 전제 유지).
test('records_screens_fit_width', async ({ ownerPage: page }) => {
  const baby = await firstBaby(page)
  await resetRecords(page, baby.id)
  const label = '처음으로바닷가모래사장을혼자서끝까지걸어갔어요'.slice(0, 30)
  const note = '파도'.repeat(50)
  try {
    // 만들기 도중 실패해도 finally 가 정리.
    const milestone = await createRecords(page, baby.id, {
      growth: {
        measured_on: '2025-03-01',
        height_cm: 80.5,
        weight_kg: 10.25,
        note,
      },
      milestone: { custom_label: label, achieved_on: '2025-03-01', note },
    })
    // 아기 화면(성장, 마일스톤 타임라인).
    await page.goto(`/babies/${baby.id}`)
    const timeline = page.getByRole('list', { name: '마일스톤 목록' })
    await expect(timeline.getByRole('link')).toHaveCount(1)
    await expect(
      page.getByTestId('growth-points').locator('circle'),
    ).toHaveCount(1)
    await expectNoHorizontalOverflow(page)

    // 고르기 시트.
    await page
      .getByRole('region', { name: '마일스톤' })
      .getByRole('button', { name: '마일스톤 기록하기' })
      .click()
    const picker = page.getByRole('dialog', { name: '마일스톤 기록' })
    await expect(
      picker.getByRole('button', { name: /^혼자 걷기/ }),
    ).toBeVisible()
    await expectNoHorizontalOverflow(page)
    const box = await picker.boundingBox()
    expect(box?.width ?? 0).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0)
    await page.keyboard.press('Escape')
    await expect(picker).toBeHidden()

    // 마일스톤 상세.
    await timeline.getByRole('link').click()
    await expect(page).toHaveURL(new RegExp(`/milestones/${milestone.id}$`))
    await expect(page.getByText(note)).toBeVisible()
    await expectNoHorizontalOverflow(page)

    // 성장 기록 목록.
    await page.goto(`/babies/${baby.id}/growth`)
    await expect(
      page
        .getByRole('list', { name: '키와 몸무게 기록' })
        .getByRole('listitem'),
    ).toHaveCount(1)
    await expectNoHorizontalOverflow(page)
  } finally {
    await resetRecords(page, baby.id)
  }
})
