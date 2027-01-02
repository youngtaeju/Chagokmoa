import {
  BABY_NAME,
  createFamilyPage,
  disconnectFrames,
  FILES,
  INSTANCE_NAME,
  openViewerMenu,
  OWNER,
  expect,
  expectClearOfActionBar,
  expectGatherBarSticks,
  expectThumbnailsLoaded,
  firstBaby,
  gatherBar,
  getAsset,
  listAssets,
  listFrames,
  mockActionBars,
  mockLongLists,
  resetExcluded,
  resetRecords,
  resetStories,
  sidebarAdd,
  sidebarUpload,
  STORY_FILE,
  test,
  tiles,
  trashAsset,
  uniqueJpeg,
} from './fixtures'
import type { Browser, Page } from '@playwright/test'
import type { AlbumSummary, AssetPage, Baby, Comment } from '@/api/types'

// 선언 순서대로 실행(워커 1개). 앞 테스트가 만든 계정·사진 사용.
// 첫 테스트 외에는 재시도해도 최종 상태가 같도록 작성(복구까지 한 테스트 안에서).

test('first_signup_and_baby', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/login$/)
  await page.getByRole('link', { name: '첫 계정 만들기' }).click()
  await expect(page.getByLabel('우리 집 이름')).toBeVisible()
  await page.getByLabel('우리 집 이름').fill(INSTANCE_NAME)
  await page.getByRole('button', { name: '다음' }).click()

  await page.getByLabel('표시 이름').fill(OWNER.displayName)
  await page.getByLabel('아이디').fill(OWNER.username)
  await page.getByLabel('비밀번호', { exact: true }).fill(OWNER.password)
  await page.getByLabel('비밀번호 확인', { exact: true }).fill(OWNER.password)
  await page.getByRole('button', { name: '계정 만들기' }).click()

  await page.getByLabel('아기 이름').fill(BABY_NAME)
  await page.getByLabel('생일 또는 출산 예정일').fill('2024-03-01')
  await page.getByRole('button', { name: '다음' }).click()

  await expect(page.getByRole('heading', { name: '준비됐어요' })).toBeVisible()
  await page.getByRole('button', { name: '홈으로 가기' }).click()
  await expect(page).toHaveURL(/\/$/)
  // 우리 집 이름은 사이드바와 홈 머리글 왼쪽. 홈 머리글 오른쪽은 아기 알약.
  await expect(
    page.getByText(INSTANCE_NAME).filter({ visible: true }).first(),
  ).toBeVisible()
  await expect(page.getByRole('banner').getByText(BABY_NAME)).toBeVisible()
  await expect(
    page.getByRole('heading', { name: '첫 사진을 올려 보세요' }),
  ).toBeVisible()
  await expect(tiles(page)).toHaveCount(0)
})

test('upload_and_process', async ({ ownerPage: page }) => {
  await page.goto('/')
  // 사이드바 올리기 → 올리기 시트 → 기기 선택창 → 확인 대화상자 → 올리기.
  const chooser = page.waitForEvent('filechooser')
  await sidebarUpload(page)
  await (await chooser).setFiles([FILES.jpg, FILES.heic, FILES.mp4])
  const confirm = page.getByRole('dialog', {
    name: '사진 2장 · 영상 1개 올리기',
  })
  // 미리보기(blob: 주소, CSP 허용). 브라우저가 못 그리는 HEIC 는 형식 표시.
  await expect
    .poll(() =>
      confirm
        .locator('img')
        .evaluate((e) => e instanceof HTMLImageElement && e.naturalWidth > 0),
    )
    .toBe(true)
  await expect(confirm.getByText('HEIC', { exact: true })).toBeVisible()
  // 아기 1명이면 자동 태그, 고르는 줄 없음.
  await expect(confirm.getByRole('group', { name: '아기' })).toHaveCount(0)
  await confirm.getByRole('button', { name: '올리기' }).click()
  await expect(confirm).toBeHidden()

  // 보던 화면 유지. 진행 알약 → 완료 3초 후 사라짐. 재시도 시엔 "이미 있어요"로 끝나도 완료 집계.
  await expect(page).toHaveURL(/\/$/)
  const done = page.getByRole('button', { name: '3개 올렸어요' })
  await expect(done).toBeVisible({ timeout: 60_000 })
  await expect(done).toBeHidden({ timeout: 10_000 })

  // 촬영일 하루 묶음. 사진 2장인 날 + 영상 1개인 날. 처리 후 촬영 시각 반영(폴링 + 재조회) 대기.
  const days = page.getByRole('main').getByRole('article')
  await expect(days).toHaveCount(2, { timeout: 60_000 })
  await expect(page.getByRole('img', { name: '처리 중' })).toHaveCount(0, {
    timeout: 60_000,
  })
  await expect(page.getByRole('img', { name: '처리 실패' })).toHaveCount(0)
  await expect(days.filter({ hasText: '영상 1개' })).toHaveCount(1)
  // 사진 2장은 비슷해서 한 칸. 묶기는 처리 직후라 묶인 목록을 받을 때까지 다시 열기.
  const photoDay = days.filter({ hasText: '사진 2장' })
  await expect(async () => {
    await page.reload()
    await expect(
      photoDay.getByRole('link', { name: /비슷한 사진 1장$/ }),
    ).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 30_000 })
  await expectThumbnailsLoaded(page, 2)
  // 아기 1명이면 자동 태그.
  const assets = await listAssets(page)
  expect(assets).toHaveLength(3)
  for (const a of assets) expect(a.baby_ids).toHaveLength(1)
})

test('day_page', async ({ ownerPage: page }) => {
  await page.goto('/')
  // 사진 2장인 날의 날짜 머리글 → 그날 화면. 사진 칸 2개, 영상 날은 포함되지 않음.
  const card = page
    .getByRole('main')
    .getByRole('article')
    .filter({ has: page.getByRole('link', { name: /^사진,/ }) })
  await card.getByRole('heading').getByRole('link').click()
  await expect(page).toHaveURL(/\/days\/\d{4}-\d{2}-\d{2}$/)
  await expect(page.getByRole('banner').getByRole('heading')).toBeVisible()
  await expect(page.getByRole('banner')).toContainText('사진 2장')
  await expect(tiles(page)).toHaveCount(2)
  await expectThumbnailsLoaded(page, 2)

  // 날짜 띠: 지금 날 표시, 다른 기록 날 링크로 이동. 뒤로가기는 홈(replace 이동).
  const strip = page.getByRole('navigation', { name: '날짜 이동' })
  await expect(strip).toBeVisible()
  const current = strip.locator('a[aria-current="date"]')
  await expect(current).toHaveCount(1)
  const fromHref = (await current.getAttribute('href')) ?? ''
  const other = strip.locator('a:not([aria-current])').first()
  const toHref = (await other.getAttribute('href')) ?? ''
  expect(fromHref).toMatch(/\/days\/\d{4}-\d{2}-\d{2}$/)
  expect(toHref).toMatch(/\/days\/\d{4}-\d{2}-\d{2}$/)
  expect(toHref).not.toBe(fromHref)
  await other.click()
  await expect(page).toHaveURL(new RegExp(`${toHref}$`))
  await expect(strip.locator(`a[href="${toHref}"]`)).toHaveAttribute(
    'aria-current',
    'date',
  )
  await expect(strip.locator(`a[href="${fromHref}"]`)).not.toHaveAttribute(
    'aria-current',
    'date',
  )
  await page.getByRole('button', { name: '뒤로' }).click()
  await expect(page).toHaveURL(/\/$/)
})

test('baby_age_album', async ({ ownerPage: page }) => {
  await page.goto('/')
  await expect(tiles(page)).toHaveCount(2)
  // 홈 머리글 아바타(아기 1명) → 아기 화면.
  await page.getByRole('banner').getByRole('link', { name: BABY_NAME }).click()
  await expect(page).toHaveURL(/\/babies\/[0-9a-f-]+$/)
  await expect(
    page.getByRole('heading', { level: 1, name: BABY_NAME }),
  ).toBeVisible()
  await expect(
    page.getByText('사진 2장, 영상 1개, 기록한 날 2일', { exact: true }),
  ).toBeVisible()

  // 2024-03-01 생. 사진 2장(5월 1일) = 2개월, 영상(6월 1일) = 3개월. 최신 개월부터.
  const albums = page.getByRole('region', { name: '개월별 앨범' })
  await expect(albums.getByRole('link')).toHaveCount(2)
  await expect(albums.getByRole('link').first()).toHaveAccessibleName(
    '3개월, 1장',
  )
  await albums.getByRole('link', { name: '2개월, 2장' }).click()
  await expect(page).toHaveURL(/\/babies\/[0-9a-f-]+\/age\/2$/)
  const banner = page.getByRole('banner')
  await expect(banner.getByRole('heading', { name: '2개월' })).toBeVisible()
  await expect(banner).toContainText('2024년 5월 1일 ~ 5월 31일')
  const ageDay = page.getByRole('main').getByRole('article')
  await expect(ageDay).toHaveCount(1)
  // 비슷한 사진 2장이라 한 칸.
  await expect(ageDay).toContainText('사진 2장')
  await expect(tiles(page)).toHaveCount(1)
  await expectThumbnailsLoaded(page, 1)

  // 뒤로 → 아기 화면.
  await banner.getByRole('button', { name: '뒤로' }).click()
  await expect(page).toHaveURL(/\/babies\/[0-9a-f-]+$/)
})

test('baby_avatar_pick_and_crop', async ({ ownerPage: page }) => {
  await page.goto('/babies')
  await expect(page).toHaveURL(/\/babies\/[0-9a-f-]+$/)
  const id = new URL(page.url()).pathname.split('/').at(-1) ?? ''

  // ⋮ → 아기 정보 고치기 → 우리 사진에서 고르기.
  await page.getByRole('button', { name: '아기 메뉴' }).click()
  await page.getByRole('menuitem', { name: '아기 정보 고치기' }).click()
  const sheet = page.getByRole('dialog', { name: '아기 정보 고치기' })
  await sheet.getByRole('button', { name: '우리 사진에서 고르기' }).click()
  const grid = sheet.getByRole('list', { name: '우리 사진에서 고르기' })
  // 사진 2장(영상 제외).
  await expect(grid.getByRole('button')).toHaveCount(2)
  await grid.getByRole('button').first().click()

  // 원 안 미리보기 로드 후 키보드로 확대·이동.
  const stage = sheet.getByRole('group', { name: '사진 위치' })
  await expect
    .poll(() =>
      stage
        .locator('img')
        .evaluate((e) => e instanceof HTMLImageElement && e.naturalWidth > 0),
    )
    .toBe(true)
  await stage.focus()
  await page.keyboard.press('+')
  await page.keyboard.press('ArrowLeft')
  await sheet.getByRole('button', { name: '이 위치로 정하기' }).click()
  await sheet.getByRole('button', { name: '저장하기' }).click()
  await expect(sheet).toBeHidden()

  // 머리글 아바타(72px = preview) 표시. 저장된 자르기 영역.
  const avatar = page.getByRole('main').locator('img[src$="/preview.webp"]')
  await expect
    .poll(() =>
      avatar
        .first()
        .evaluate((e) => e instanceof HTMLImageElement && e.naturalWidth > 0),
    )
    .toBe(true)
  const res = await page.request.get('/api/babies')
  const baby = ((await res.json()) as Baby[]).find((b) => b.id === id)
  expect(baby?.avatar_asset_id).toBeTruthy()
  expect(baby?.avatar_crop?.size).toBeCloseTo(0.8)
})

test('viewer_edit_trash_restore', async ({ ownerPage: page }) => {
  // 홈 피드가 스크롤되도록 낮은 창.
  await page.setViewportSize({ width: 1280, height: 400 })
  await page.goto('/')
  await expectThumbnailsLoaded(page, 2)
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight)
  })
  // 첫 사진은 목록 중간(영상이 최신). 다음 항목 존재.
  const target = page
    .getByRole('main')
    .getByRole('link', { name: /^사진,/ })
    .first()
  await expect(target).toBeInViewport()
  const scrollY = await page.evaluate(() => window.scrollY)
  expect(scrollY).toBeGreaterThan(0)

  // 한 칸짜리 사진은 창보다 높음. 가운데를 누르면 Playwright 가 먼저 스크롤하므로 보이는 아래쪽을 누름.
  const box = await target.boundingBox()
  if (!box) throw new Error('사진 위치 없음')
  await target.click({ position: { x: 20, y: box.height - 20 } })
  await expect(page).toHaveURL(/\/photos\//)
  const id = new URL(page.url()).pathname.split('/').at(-1) ?? ''

  // 1024px 이상은 오른쪽 고정 패널(모달 아님).
  await openViewerMenu(page, '정보')
  const info = page.getByRole('complementary', { name: '정보' })
  await info.getByRole('button', { name: '설명 고치기' }).click()
  const caption = `첫 나들이 ${String(test.info().retry)}`
  await info.getByRole('textbox', { name: '설명' }).fill(caption)
  await info.getByRole('button', { name: '저장' }).click()
  await expect(info.getByText(caption)).toBeVisible()

  await openViewerMenu(page, '휴지통으로 옮기기')
  await page
    .getByRole('dialog', { name: '휴지통으로 옮길까요?' })
    .getByRole('button', { name: '휴지통으로 옮기기' })
    .click()
  // 다음 항목으로 교체 이동.
  await expect(page).not.toHaveURL(new RegExp(id))
  await page.getByRole('button', { name: '실행 취소' }).click()
  await expect(page.getByText('복구했어요')).toBeVisible()

  const restored = await getAsset(page, id)
  expect(restored.deleted_at).toBeNull()
  expect(restored.caption).toBe(caption)

  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/$/)
  await expect(tiles(page)).toHaveCount(2)
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeCloseTo(scrollY, 0)
})

test('duplicate_in_trash_restore', async ({ ownerPage: page }) => {
  const items = await listAssets(page)
  const details = await Promise.all(items.map((i) => getAsset(page, i.id)))
  const jpg = details.find((a) => a.original_filename === 'orient6.jpg')
  if (!jpg) throw new Error('orient6.jpg 없음')
  await trashAsset(page, jpg.id)

  await page.goto('/')
  const chooser = page.waitForEvent('filechooser')
  await sidebarUpload(page)
  await (await chooser).setFiles(FILES.jpg)
  await page
    .getByRole('dialog', { name: '사진 1장 올리기' })
    .getByRole('button', { name: '올리기' })
    .click()
  // 휴지통에 있는 중복은 누를 때까지 알약 유지. 눌러 업로드 목록.
  await page
    .getByRole('button', { name: '휴지통에 있는 사진 1개' })
    .click({ timeout: 30_000 })
  const row = page
    .getByRole('dialog', { name: '업로드 목록' })
    .getByRole('list', { name: '업로드 목록' })
    .getByRole('listitem')
    .filter({ hasText: 'orient6.jpg' })
  await expect(row.getByText('휴지통에 있어요')).toBeVisible()
  await row.getByRole('button', { name: '복구' }).click()
  await expect(row.getByText('복구했어요')).toBeVisible()
  await expect(row.getByRole('link', { name: '보기' })).toBeVisible()

  expect((await getAsset(page, jpg.id)).deleted_at).toBeNull()
})

test('invite_family_cannot_upload', async ({
  ownerPage: page,
  browser,
  baseURL,
  locale,
  timezoneId,
}) => {
  const { guest, close } = await createFamilyPage(page, browser, {
    baseURL,
    locale,
    timezoneId,
    displayName: '할머니',
    username: `family${String(test.info().retry)}`,
  })
  try {
    await expect(tiles(guest)).toHaveCount(2)
    await expectThumbnailsLoaded(guest, 2)
    // 주 메뉴는 역할 무관. 올리기 없음.
    const nav = guest.getByRole('navigation', { name: '주 메뉴' })
    await expect(nav.getByRole('link')).toHaveText([
      '홈',
      '모아보기',
      '아기',
      '설정',
    ])
    await expect(
      guest.getByRole('button', { name: '올리기', exact: true }),
    ).toHaveCount(0)
    await expect(
      guest.getByRole('button', { name: '사진 올리기' }),
    ).toHaveCount(0)

    // 아기 탭 → 아기 화면. 아기 탭 선택.
    await nav.getByRole('link', { name: '아기' }).click()
    await expect(guest).toHaveURL(/\/babies\/[0-9a-f-]+$/)
    await expect(
      guest.getByRole('heading', { level: 1, name: BABY_NAME }),
    ).toBeVisible()
    await expect(nav.getByRole('link', { name: '아기' })).toHaveAttribute(
      'aria-current',
      'page',
    )

    // 주소 직접 입력도 홈으로.
    await guest.goto('/upload')
    await expect(guest).toHaveURL(/\/$/)
  } finally {
    await close()
  }
})

// 이전 시도가 남긴 하트와 소유자 댓글 제거. 재시도해도 같은 상태에서 시작.
async function resetReactions(page: Page, assetId: string): Promise<void> {
  const headers = { 'X-Requested-With': 'Chagokmoa' }
  const unlike = await page.request.delete(`/api/assets/${assetId}/like`, {
    headers,
  })
  expect(unlike.status()).toBeLessThan(300)
  const res = await page.request.get(
    `/api/assets/${assetId}/comments?limit=100`,
  )
  expect(res.status()).toBe(200)
  const { items } = (await res.json()) as { items: Comment[] }
  for (const c of items) {
    const del = await page.request.delete(`/api/comments/${c.id}`, { headers })
    expect(del.status()).toBeLessThan(300)
  }
}

test('reactions_round_trip', async ({
  ownerPage: page,
  browser,
  baseURL,
  locale,
  timezoneId,
}) => {
  // 재시도마다 가족이 늘어 이름이 겹치면 멘션 목록 선택이 모호.
  const aunt = `이모${String(test.info().retry)}`
  const { guest, close } = await createFamilyPage(page, browser, {
    baseURL,
    locale,
    timezoneId,
    displayName: aunt,
    username: `aunt${String(test.info().retry)}`,
  })
  try {
    await page.goto('/')
    await expectThumbnailsLoaded(page, 2)
    const photo = tiles(page).first()
    const href = (await photo.getAttribute('href')) ?? ''
    await resetReactions(page, href.split('/').at(-1) ?? '')
    await photo.click()
    await expect(page).toHaveURL(/\/photos\//)
    const photoUrl = page.url()

    // 보이는 글자가 곧 이름.
    await expect(
      page.getByRole('button', { name: '좋아요', exact: true }),
    ).toHaveAttribute('aria-pressed', 'false')
    await page.getByRole('button', { name: '좋아요', exact: true }).click()
    await expect(
      page.getByRole('button', { name: '좋아요 1', exact: true }),
    ).toHaveAttribute('aria-pressed', 'true')

    // 누른 가족은 더 보기에서. 닫으면 더 보기로 포커스 복귀.
    await openViewerMenu(page, '좋아요 누른 가족')
    const likers = page.getByRole('dialog', { name: '좋아요 누른 가족' })
    await expect(likers.getByRole('listitem')).toHaveText([
      new RegExp(OWNER.displayName),
    ])
    await page.keyboard.press('Escape')
    await expect(likers).toHaveCount(0)
    await expect(page.getByRole('button', { name: '더 보기' })).toBeFocused()

    // 1024px 이상은 오른쪽 댓글 탭. `@` 로 가족 이름 고르기.
    await page.getByRole('button', { name: '댓글', exact: true }).click()
    const panel = page.getByRole('complementary', { name: '댓글' })
    const input = panel.getByRole('textbox', { name: '댓글 입력' })
    await input.click()
    await input.pressSequentially('@')
    await panel
      .getByRole('listbox')
      .getByRole('option', { name: aunt, exact: true })
      .click()
    await input.pressSequentially('고마워요')
    await panel.getByRole('button', { name: '올리기' }).click()
    await expect(panel.getByText(`@${aunt}`, { exact: true })).toBeVisible()
    await expect(panel.getByText(/고마워요/)).toBeVisible()
    await expect(
      page.getByRole('button', { name: '댓글 1', exact: true }),
    ).toBeVisible()
    // 작성자 본인에게는 메뉴가 있음. 아래 가족 쪽 부재 확인의 양성 대조.
    await expect(panel.getByRole('button', { name: '댓글 메뉴' })).toHaveCount(
      1,
    )

    // 홈 하루 묶음 합계.
    await page.goto('/')
    await expectThumbnailsLoaded(page, 2)
    const days = page.getByRole('main').getByRole('article')
    await expect(days.getByText('좋아요 1', { exact: true })).toBeVisible()
    await expect(days.getByText('댓글 1', { exact: true })).toBeVisible()

    // 가족은 남의 댓글을 지울 수 없음(메뉴 자체가 없음).
    await guest.goto(photoUrl)
    await guest.getByRole('button', { name: '댓글 1', exact: true }).click()
    const guestPanel = guest.getByRole('complementary', { name: '댓글' })
    await expect(guestPanel.getByText(/고마워요/)).toBeVisible()
    await expect(
      guestPanel.getByRole('button', { name: '댓글 메뉴' }),
    ).toHaveCount(0)
    await expect(guest.getByRole('menuitem', { name: '지우기' })).toHaveCount(0)
  } finally {
    await close()
  }
})

// 이전 시도가 남긴 즐겨찾기 제거. 재시도해도 빈 즐겨찾기에서 시작.
async function resetFavorites(page: Page): Promise<void> {
  const headers = { 'X-Requested-With': 'Chagokmoa' }
  const res = await page.request.get('/api/favorites?limit=100')
  expect(res.status()).toBe(200)
  const { items } = (await res.json()) as AssetPage
  for (const a of items) {
    const del = await page.request.delete(`/api/assets/${a.id}/favorite`, {
      headers,
    })
    expect(del.status()).toBeLessThan(300)
  }
}

// 담긴 사진은 더 보기 항목이 빼기로 바뀜.
async function expectFavorited(page: Page): Promise<void> {
  await page.getByRole('button', { name: '더 보기' }).click()
  await expect(
    page.getByRole('menuitem', { name: '즐겨찾기에서 빼기' }),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
}

test('favorites_flow', async ({ ownerPage: page }) => {
  await resetFavorites(page)
  await page.goto('/')
  await expectThumbnailsLoaded(page, 2)

  // 첫 사진 담기 → 다음 사진 담기. 첫 사진은 목록 중간(영상이 최신)이라 다음 항목 존재.
  await page
    .getByRole('main')
    .getByRole('link', { name: /^사진,/ })
    .first()
    .click()
  await expect(page).toHaveURL(/\/photos\//)
  await openViewerMenu(page, '즐겨찾기에 담기')
  await expectFavorited(page)
  const first = new URL(page.url()).pathname
  await page.getByRole('button', { name: '다음', exact: true }).click()
  await expect.poll(() => new URL(page.url()).pathname).not.toBe(first)
  await openViewerMenu(page, '즐겨찾기에 담기')
  await expectFavorited(page)
  const second = new URL(page.url()).pathname
  await expect
    .poll(async () => {
      const res = await page.request.get('/api/favorites')
      return ((await res.json()) as AssetPage).items.length
    })
    .toBe(2)
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/$/)

  // 모아보기 → 즐겨찾기. 최근에 담은 사진이 먼저.
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('link', { name: '모아보기' })
    .click()
  const favorites = gatherBar(page).getByRole('link', { name: '즐겨찾기' })
  await favorites.click()
  await expect(page).toHaveURL(/\/albums\/favorites$/)
  await expect(favorites).toHaveAttribute('aria-current', 'page')
  await expect(tiles(page)).toHaveCount(2)
  await expectThumbnailsLoaded(page, 2)

  // 즐겨찾기 순서로 넘김. 닫으면 즐겨찾기 화면.
  await tiles(page).first().click()
  await expect(page).toHaveURL(new RegExp(`${second}\\?from=favorites$`))
  await expect(
    page.getByRole('button', { name: '이전', exact: true }),
  ).toHaveCount(0)
  await page.getByRole('button', { name: '다음', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`${first}\\?from=favorites$`))
  await page.keyboard.press('Escape')
  await expect(page).toHaveURL(/\/albums\/favorites$/)
  await expect(tiles(page)).toHaveCount(2)
})

test('story_round_trip', async ({
  ownerPage: page,
  browser,
  baseURL,
  locale,
  timezoneId,
}) => {
  const retry = String(test.info().retry)
  await resetStories(page, STORY_FILE)
  const body = `바닷가에서 처음 모래를 만졌어요 ${retry}`
  const { guest, close } = await createFamilyPage(page, browser, {
    baseURL,
    locale,
    timezoneId,
    displayName: `삼촌${retry}`,
    username: `uncle${retry}`,
  })
  try {
    // 쓰기: 본문 + 새 사진 1장(날짜 오늘, 아기 1명 자동). 올리면 상세로.
    // 사이드바 올리기 → 올리기 시트 → 이야기.
    await page.goto('/')
    await page
      .getByRole('navigation', { name: '주 메뉴' })
      .locator('..')
      .getByRole('button', { name: '올리기' })
      .click()
    await page
      .getByRole('dialog', { name: '무엇을 올릴까요?' })
      .getByRole('button', { name: '이야기' })
      .click()
    await expect(page).toHaveURL(/\/stories\/new$/)
    await page.getByRole('textbox', { name: '이야기' }).fill(body)
    const chooser = page.waitForEvent('filechooser')
    await page.getByRole('button', { name: '새로 올리기' }).click()
    await (
      await chooser
    ).setFiles({
      name: `${STORY_FILE}-${retry}.jpg`,
      mimeType: 'image/jpeg',
      buffer: uniqueJpeg(`${STORY_FILE}-${retry}-${String(Date.now())}`),
    })
    // 사이드바의 올리기와 같은 이름. 본문 안에서만.
    await page
      .getByRole('main')
      .getByRole('button', { name: '올리기', exact: true })
      .click()
    await expect(page).toHaveURL(/\/stories\/[0-9a-f-]+$/)
    const storyUrl = page.url()
    await expect(page.getByText(body)).toBeVisible()

    // 업로드 마무리 때 서버가 연결 → 상세 재조회. 처리 끝날 때까지 폴링.
    const grid = page.getByRole('list', { name: '붙인 사진' })
    const photo = grid.getByRole('link', { name: /^사진,/ })
    await expect(photo).toHaveCount(1, { timeout: 60_000 })
    await expect(grid.getByRole('img', { name: '처리 중' })).toHaveCount(0, {
      timeout: 60_000,
    })
    await expect
      .poll(() =>
        grid
          .locator('img')
          .evaluate((e) => e instanceof HTMLImageElement && e.naturalWidth > 0),
      )
      .toBe(true)

    // 사진 → 이야기 출처 뷰어. 닫으면 상세.
    await photo.click()
    await expect(page).toHaveURL(/\/photos\/[0-9a-f-]+\?from=story&of=/)
    await expect(page.getByRole('button', { name: '닫기' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(storyUrl)

    // 홈 하루 묶음(오늘, 글과 다른 날 사진 썸네일).
    await page.goto('/')
    const card = page
      .getByRole('main')
      .getByRole('article')
      .filter({ hasText: body })
    await expect(card).toBeVisible()
    await expect(card.getByText('사진 1장')).toBeVisible()
    await expect(
      card.getByRole('link', {
        name: `${OWNER.displayName} 이야기: 바닷가에서 처음 모래를 만졌어요 ${retry}`,
      }),
    ).toHaveAttribute('href', new URL(storyUrl).pathname)

    // 가족: 올리기와 이야기 메뉴 없음, 댓글은 가능.
    await guest.goto(storyUrl)
    await expect(guest.getByText(body)).toBeVisible()
    // 댓글의 올리기와 같은 이름. 사이드바 안에서만.
    await expect(
      guest
        .getByRole('navigation', { name: '주 메뉴' })
        .locator('..')
        .getByRole('button', { name: '올리기' }),
    ).toHaveCount(0)
    await expect(
      guest.getByRole('button', { name: '이야기 메뉴' }),
    ).toHaveCount(0)
    // 앞선 댓글로 목록이 패널 안에서 스크롤되게.
    const storyPath = new URL(storyUrl).pathname
    for (let i = 1; i <= 10; i++) {
      const res = await page.request.post(`/api${storyPath}/comments`, {
        headers: { 'X-Requested-With': 'Chagokmoa' },
        data: { body: `앞선 댓글 ${String(i)}` },
      })
      expect(res.status(), await res.text()).toBe(201)
    }
    await guest.reload()
    const comments = guest.getByRole('complementary', { name: /^댓글/ })
    await comments.getByRole('textbox', { name: '댓글 입력' }).fill('좋았겠다')
    await comments.getByRole('button', { name: '올리기' }).click()
    await expect(comments.getByText('좋았겠다')).toBeInViewport()
    await expect(
      guest.getByRole('complementary', { name: '댓글 11' }),
    ).toBeVisible()

    // 소유자: 낮은 창에서도 스크롤 없이 좋아요와 입력칸이 보임. 목록은 처음부터.
    await page.setViewportSize({ width: 1280, height: 420 })
    await page.goto(storyUrl)
    const panel = page.getByRole('complementary', { name: '댓글 11' })
    await expect(
      panel.getByText('앞선 댓글 1', { exact: true }),
    ).toBeInViewport()
    await expect(panel.getByText('좋았겠다')).not.toBeInViewport()
    await expect(
      panel.getByRole('button', { name: '좋아요', exact: true }),
    ).toBeInViewport({ ratio: 1 })
    await expect(
      panel.getByRole('textbox', { name: '댓글 입력' }),
    ).toBeInViewport({ ratio: 1 })

    // 댓글 알림 → 패널 목록만 최근 댓글로. 화면은 그대로.
    await page.getByRole('link', { name: /^알림/ }).click()
    await expect(page).toHaveURL(/\/notifications$/)
    await page
      .getByRole('main')
      .getByRole('link', { name: /이야기에 댓글을 남겼어요 좋았겠다/ })
      .first()
      .click()
    await expect(page).toHaveURL(storyUrl)
    await expect(panel.getByText('좋았겠다')).toBeInViewport()

    // 두 칸은 따로 스크롤. 한쪽이 끝에 닿아도 다른 쪽과 창은 그대로.
    const lines = Array.from({ length: 20 }, (_, i) => `줄 ${String(i + 1)}`)
    const longer = await page.request.patch(`/api${storyPath}`, {
      headers: { 'X-Requested-With': 'Chagokmoa' },
      data: { body: [body, ...lines].join('\n') },
    })
    expect(longer.status(), await longer.text()).toBe(200)
    await page.setViewportSize({ width: 1280, height: 500 })
    await page.goto(storyUrl)
    const offsets = () =>
      page.evaluate(() => {
        const top = (id: string) =>
          Math.round(
            document.querySelector(`[data-scroll-restoration-id^="${id}-"]`)
              ?.scrollTop ?? -1,
          )
        return [Math.round(window.scrollY), top('story'), top('comments')]
      })
    await expect(panel.getByText('앞선 댓글 1', { exact: true })).toBeVisible()
    await expect(photo).toBeAttached()
    await panel.getByText('앞선 댓글 1', { exact: true }).hover()
    await page.mouse.wheel(0, 2000)
    await expect(panel.getByText('좋았겠다')).toBeInViewport()
    await page.mouse.wheel(0, 200)
    await panel.getByRole('heading', { name: '댓글 11' }).hover()
    await page.mouse.wheel(0, 200)
    // 움직이지 않음을 확인할 시간.
    await page.waitForTimeout(300)
    const [win, story, list = 0] = await offsets()
    expect([win, story]).toEqual([0, 0])
    expect(list).toBeGreaterThan(0)
    await page.getByText(body).hover()
    await page.mouse.wheel(0, 2000)
    await expect(photo).toBeInViewport({ ratio: 1 })
    const scrolled = await offsets()
    expect(scrolled[1]).toBeGreaterThan(0)
    expect(scrolled).toEqual([0, scrolled[1], list])

    // 사진을 보고 돌아오면 두 칸 모두 보던 위치.
    await photo.click()
    await expect(page).toHaveURL(/\/photos\//)
    await expect(page.getByRole('button', { name: '닫기' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(storyUrl)
    await expect.poll(offsets).toEqual(scrolled)
  } finally {
    await close()
    // 뒤 테스트(홈 칸 2개, 하루 묶음 수) 전제 유지.
    await resetStories(page, STORY_FILE)
  }
})

// 키와 몸무게, 마일스톤을 올리기 시트로 기록. 끝나면 지움(뒤 테스트의 하루 묶음 수 유지).
test('records_round_trip', async ({ ownerPage: page }) => {
  const baby = await firstBaby(page)
  await resetRecords(page, baby.id)
  try {
    // 키와 몸무게(아기 1명이라 고르기 없음, 날짜 오늘).
    await page.goto('/')
    await sidebarAdd(page, '키, 몸무게')
    const growth = page.getByRole('dialog', { name: '키, 몸무게 기록' })
    await growth.getByLabel('키(cm)').fill('88.5')
    await growth.getByLabel('몸무게(kg)').fill('12.3')
    await growth.getByRole('button', { name: '저장' }).click()
    await expect(growth).toBeHidden()

    // 아기 화면 차트에 점 하나.
    await page.goto(`/babies/${baby.id}`)
    const section = page.getByRole('region', { name: '성장' })
    const latest = section.getByTestId('growth-latest')
    await expect(latest).toContainText('88.5cm')
    await expect(latest).toContainText('12.3kg')
    await expect(latest).toContainText(/\d+월 \d+일$/)
    await expect(
      section.getByTestId('growth-points').locator('circle'),
    ).toHaveCount(1)

    // 마일스톤 "혼자 걷기"(범위 안내, 날짜 오늘).
    await sidebarAdd(page, '마일스톤')
    const picker = page.getByRole('dialog', { name: '마일스톤 기록' })
    const walk = picker.getByRole('button', { name: /^혼자 걷기/ })
    await expect(walk).toContainText('보통 8~18개월')
    await walk.click()
    const sheet = page.getByRole('dialog', { name: '혼자 걷기' })
    await sheet.getByLabel('메모').fill('거실에서 세 걸음')
    // 올린 사진에서 한 장(오늘 사진 없음 → 다른 날). 시트 위 시트.
    await sheet.getByRole('button', { name: '올린 사진에서 고르기' }).click()
    const assets = page.getByRole('dialog', { name: '사진 고르기' })
    await assets.getByRole('button', { name: '다른 날' }).click()
    await assets
      .getByRole('button', { name: /^사진,/ })
      .first()
      .click()
    await assets.getByRole('button', { name: '1장 고르기' }).click()
    await expect(assets).toBeHidden()
    // 촬영일이 다른 사진이라 날짜 변경 확인. 오늘 유지.
    const dateAsk = page.getByRole('alertdialog', {
      name: /로 날짜를 바꿀까요\?/,
    })
    await expect(dateAsk).toBeVisible()
    await dateAsk.getByRole('button', { name: '그대로 두기' }).click()
    await expect(dateAsk).toBeHidden()
    await expect(
      sheet.getByRole('list', { name: '사진' }).getByRole('listitem'),
    ).toHaveCount(1)
    await sheet.getByRole('button', { name: '저장' }).click()
    await expect(sheet).toBeHidden()

    // 아기 화면 타임라인.
    const timeline = page
      .getByRole('region', { name: '마일스톤' })
      .getByRole('list', { name: '마일스톤 목록' })
    await expect(timeline.getByRole('link')).toHaveCount(1)
    await expect(timeline.getByRole('link')).toHaveAccessibleName(
      /^혼자 걷기, /,
    )

    // 홈 날짜 아래 표시, 마일스톤만 있는 날 한 줄은 메모.
    await page.goto('/')
    const card = page
      .getByRole('main')
      .getByRole('article')
      .filter({ hasText: '혼자 걷기' })
    await expect(card).toBeVisible()
    await expect(card.getByText('거실에서 세 걸음')).toBeVisible()

    // 고르기 시트에서 같은 항목은 흐림 + 날짜. 누르면 상세.
    await sidebarAdd(page, '마일스톤')
    const again = page
      .getByRole('dialog', { name: '마일스톤 기록' })
      .getByRole('button', { name: /^혼자 걷기/ })
    await expect(again).toHaveAttribute('data-recorded', '')
    await expect(again).toContainText('기록함')
    await again.click()
    await expect(page).toHaveURL(/\/milestones\/[0-9a-f-]+$/)
    await expect(
      page.getByRole('heading', { level: 1, name: '혼자 걷기' }),
    ).toBeVisible()
    await expect(
      page.getByText('보통 8~18개월, 아이마다 시기가 달라요'),
    ).toBeVisible()
    await expect(page.getByText('거실에서 세 걸음')).toBeVisible()

    // 붙인 사진 → 마일스톤 출처 뷰어. 닫으면 상세.
    const detailUrl = page.url()
    await page
      .getByRole('list', { name: '붙인 사진' })
      .getByRole('link', { name: /^사진,/ })
      .click()
    await expect(page).toHaveURL(/\/photos\/[0-9a-f-]+\?from=milestone&of=/)
    await expect(page.getByRole('button', { name: '닫기' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(detailUrl)
  } finally {
    await resetRecords(page, baby.id)
  }
})

// 시간대 tz 의 시각 t 벽시계 값(UTC 로 읽은 ms)과 날짜 부분.
function wallParts(t: number, tz: string): Record<string, number> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(t)
  return Object.fromEntries(
    parts
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, Number(p.value)]),
  )
}

// 인스턴스 시간대 기준 지금의 1년 전 같은 날 정오. taken_at(UTC)과 그 날짜.
function lastYearNoon(tz: string): { taken_at: string; date: string } {
  const now = wallParts(Date.now(), tz)
  const naive = Date.UTC(
    (now.year ?? 0) - 1,
    (now.month ?? 1) - 1,
    now.day ?? 1,
    12,
  )
  const w = wallParts(naive, tz)
  const offset =
    Date.UTC(
      w.year ?? 0,
      (w.month ?? 1) - 1,
      w.day ?? 1,
      w.hour,
      w.minute,
      w.second,
    ) - naive
  return {
    taken_at: new Date(naive - offset).toISOString(),
    date: new Date(naive).toISOString().slice(0, 10),
  }
}

test('calendar_flow', async ({ ownerPage: page }) => {
  await page.goto('/')
  await page
    .getByRole('navigation', { name: '주 메뉴' })
    .getByRole('link', { name: '모아보기' })
    .click()
  await gatherBar(page).getByRole('link', { name: '달력' }).click()
  await expect(page).toHaveURL(/\/calendar$/)
  // 사진은 2024년 5월 1일. 달 고르기에서 이동.
  await page.getByRole('button', { name: /^\d{4}년 \d+월$/ }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: '2024년 5월', exact: true })
    .click()
  await expect(page).toHaveURL(/month=2024-05/)

  // 2024-03-01 생. 10단위 일수 칸만 표시(5월 9일 = 70일).
  await expect(
    page
      .getByRole('button', { name: '5월 9일, 생후 70일', exact: true })
      .getByTestId('day-mark'),
  ).toHaveText('70일')
  await expect(
    page
      .getByRole('button', { name: '5월 10일, 생후 71일', exact: true })
      .getByTestId('day-mark'),
  ).toHaveCount(0)

  // 기록 없는 칸을 먼저 골라 두면 사진 칸 첫 누름이 "고르기".
  await page
    .getByRole('button', { name: '5월 15일, 생후 76일', exact: true })
    .click()
  await expect(page.getByText('이 날은 기록이 없어요')).toBeVisible()
  const cell = page.getByRole('button', {
    name: '5월 1일, 생후 62일, 사진 2장',
  })
  await expect(cell).toHaveAttribute('aria-pressed', 'false')
  await cell.click()
  await expect(cell).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(/date=2024-05-01/)
  // 미리보기는 홈의 하루 묶음과 같은 모양. 날짜가 그날 화면 링크.
  await expect(
    page
      .getByRole('article', { name: '5월 1일' })
      .getByRole('link', { name: '5월 1일', exact: true }),
  ).toHaveAttribute('href', '/days/2024-05-01')

  // 같은 칸을 다시 누르면 그날 화면. 뒤로 오면 같은 달, 같은 칸.
  await cell.click()
  await expect(page).toHaveURL(/\/days\/2024-05-01/)
  await expect(tiles(page)).toHaveCount(2)
  await page.getByRole('banner').getByRole('button', { name: '뒤로' }).click()
  await expect(page).toHaveURL(/\/calendar\?.*month=2024-05/)
  await expect(page).toHaveURL(/date=2024-05-01/)
  await expect(
    page.getByRole('button', { name: '5월 1일, 생후 62일, 사진 2장' }),
  ).toHaveAttribute('aria-pressed', 'true')
})

test('memory_card', async ({ ownerPage: page }) => {
  const headers = { 'X-Requested-With': 'Chagokmoa' }
  const settings = (await (await page.request.get('/api/settings')).json()) as {
    timezone: string
  }
  const past = lastYearNoon(settings.timezone)
  // 인스턴스 오늘이 2월 29일이면 1년 전 같은 날이 없어 서버 후보 없음.
  const nowWall = wallParts(Date.now(), settings.timezone)
  test.skip(
    nowWall.month === 2 && nowWall.day === 29,
    '인스턴스 오늘이 2월 29일',
  )
  // 2024-05 촬영 사진(fixtures). 이전 시도가 옮긴 값은 후보에서 제외되므로 항상 원래 값을 읽음.
  const photo = (await listAssets(page)).find(
    (a) => a.kind === 'photo' && a.taken_at.startsWith('2024-05'),
  )
  expect(photo).toBeDefined()
  const id = photo?.id ?? ''
  const original = photo?.taken_at ?? ''
  try {
    const patched = await page.request.patch(`/api/assets/${id}`, {
      headers,
      data: { taken_at: past.taken_at },
    })
    expect(patched.status(), await patched.text()).toBeLessThan(300)

    await page.goto('/')
    const card = page.getByRole('link', { name: /1년 전 오늘/ })
    await expect(card).toBeVisible()
    await expect(card.locator('img')).toBeVisible()
    await card.click()
    await expect(page).toHaveURL(new RegExp(`/days/${past.date}`))
    await expect(tiles(page)).toHaveCount(1)
  } finally {
    const restored = await page.request.patch(`/api/assets/${id}`, {
      headers,
      data: { taken_at: original },
    })
    expect(restored.status(), await restored.text()).toBeLessThan(300)
  }
})

const ALBUM_NAME = '가족 여행'

// 이전 시도가 남긴 앨범 제거. 사진은 그대로.
async function resetAlbums(page: Page): Promise<void> {
  const res = await page.request.get('/api/albums')
  expect(res.status()).toBe(200)
  for (const a of (await res.json()) as AlbumSummary[]) {
    if (!a.name.startsWith(ALBUM_NAME)) continue
    const del = await page.request.delete(`/api/albums/${a.id}`, {
      headers: { 'X-Requested-With': 'Chagokmoa' },
    })
    expect(del.status()).toBeLessThan(300)
  }
}

test('album_round_trip', async ({
  ownerPage: page,
  browser,
  baseURL,
  locale,
  timezoneId,
}) => {
  const retry = String(test.info().retry)
  const name = `${ALBUM_NAME} ${retry}`
  await resetAlbums(page)
  let guestClose: (() => Promise<void>) | undefined
  try {
    // 모아보기 앨범 → 새 앨범 → 앨범 화면.
    await page.goto('/albums')
    await page.getByRole('button', { name: '새 앨범' }).click()
    const dialog = page.getByRole('dialog', { name: '새 앨범' })
    await dialog.getByLabel('앨범 이름').fill(name)
    await dialog.getByRole('button', { name: '만들기' }).click()
    await expect(page).toHaveURL(/\/albums\/[0-9a-f-]+$/)
    const albumUrl = page.url()
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()

    // 사진 추가 → 올린 사진 고르기. 사진 2장.
    await page.getByRole('button', { name: '사진 추가' }).click()
    await page.getByRole('button', { name: '올린 사진 고르기' }).click()
    const picker = page.getByRole('dialog', { name: '사진 고르기' })
    const photos = picker.getByRole('button', { name: /^사진,/ })
    await expect(photos).toHaveCount(2)
    await photos.nth(0).click()
    await photos.nth(1).click()
    await picker.getByRole('button', { name: '2장 고르기' }).click()
    await expect(page.getByText('2개를 담았어요')).toBeVisible()
    const grid = page.getByRole('list', { name: '앨범 사진' })
    await expect(grid.getByRole('link', { name: /^사진,/ })).toHaveCount(2)
    await expect(page.getByText(/^사진 2/)).toBeVisible()

    // 뷰어: 앨범 순서로 넘기기.
    await grid.getByRole('link').first().click()
    await expect(page).toHaveURL(/\/photos\/[0-9a-f-]+\?from=album&of=/)
    const next = page.getByRole('button', { name: '다음', exact: true })
    await next.click()
    await expect(next).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: '이전', exact: true }),
    ).toBeVisible()
    const lastId = new URL(page.url()).pathname.split('/').at(-1) ?? ''

    // ⋮ 앨범에 담기: 체크 끄고 다시 켜기(누르는 즉시 저장).
    await openViewerMenu(page, '앨범에 담기')
    const sheet = page.getByRole('dialog', { name: '앨범에 담기' })
    const check = sheet.getByRole('checkbox', { name })
    await expect(check).toBeChecked()
    await check.click()
    await expect(check).not.toBeChecked()
    await expect
      .poll(async () => (await getAsset(page, lastId)).album_ids.length)
      .toBe(0)
    await check.click()
    await expect(check).toBeChecked()
    await expect
      .poll(async () => (await getAsset(page, lastId)).album_ids.length)
      .toBe(1)
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)

    // 앨범에서 빼기: 마지막 사진이라 앨범 화면으로. 1장 남음.
    await openViewerMenu(page, '앨범에서 빼기')
    await expect(page).toHaveURL(albumUrl)
    await expect(grid.getByRole('link', { name: /^사진,/ })).toHaveCount(1)
    await expect(page.getByText(/^사진 1/)).toBeVisible()

    // 가족: 보기만.
    const { guest, close } = await createFamilyPage(page, browser, {
      baseURL,
      locale,
      timezoneId,
      displayName: `고모${retry}`,
      username: `albumfam${retry}`,
    })
    guestClose = close
    await guest.goto(albumUrl)
    await expect(guest.getByRole('heading', { level: 1, name })).toBeVisible()
    const guestGrid = guest.getByRole('list', { name: '앨범 사진' })
    await expect(guestGrid.getByRole('link')).toHaveCount(1)
    await expect(guest.getByRole('button', { name: '사진 추가' })).toHaveCount(
      0,
    )
    await expect(guest.getByRole('button', { name: '고르기' })).toHaveCount(0)
    await expect(guest.getByRole('button', { name: '앨범 메뉴' })).toHaveCount(
      0,
    )
    await guestGrid.getByRole('link').click()
    await expect(guest).toHaveURL(/\/photos\/[0-9a-f-]+\?from=album&of=/)
    await guest.getByRole('button', { name: '더 보기' }).click()
    await expect(guest.getByRole('menuitem')).toHaveText([
      '즐겨찾기에 담기',
      '정보',
      '원본 내려받기',
    ])
    await guest.keyboard.press('Escape')
    await guest.goto('/albums')
    await expect(
      guest
        .getByRole('main')
        .getByRole('link', { name: new RegExp(`^${name},`) }),
    ).toBeVisible()
    await expect(guest.getByRole('button', { name: '새 앨범' })).toHaveCount(0)
  } finally {
    await guestClose?.()
    await resetAlbums(page)
  }
})

test('tabs_navigation', async ({ ownerPage: page }) => {
  await page.goto('/')
  const nav = page.getByRole('navigation', { name: '주 메뉴' })
  const gather = nav.getByRole('link', { name: '모아보기' })
  await gather.click()
  await expect(page).toHaveURL(/\/dates$/)
  await expect(
    page.getByRole('heading', { level: 1, name: '모아보기' }),
  ).toBeVisible()
  const bar = gatherBar(page)
  for (const [name, url] of [
    ['달력', /\/calendar$/],
    ['앨범', /\/albums$/],
  ] as const) {
    const link = bar.getByRole('link', { name })
    await link.click()
    await expect(page).toHaveURL(url)
    await expect(link).toHaveAttribute('aria-current', 'page')
    await expect(gather).toHaveAttribute('aria-current', 'page')
  }
  // 모아보기 안의 이동은 기록에 남지 않음.
  await page.goBack()
  await expect(page).toHaveURL(/\/$/)
  await nav.getByRole('link', { name: '설정' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  // 로그인(OIDC) 미설정 스택: 내 계정 묶음에 연결 줄 없음.
  await expect(page.getByText('비밀번호 바꾸기')).toBeVisible()
  await expect(page.getByText('로그인 연결')).toHaveCount(0)
  await nav.getByRole('link', { name: '홈' }).click()
  await expect(page).toHaveURL(/\/$/)

  // 설정 → 우리 집 → 가족. 설정 탭이 계속 선택.
  await nav.getByRole('link', { name: '설정' }).click()
  await expect(
    page.getByRole('heading', { name: '설정', level: 1 }),
  ).toBeVisible()
  await expect(
    page.getByRole('link', {
      name: /^화면과 언어 (시스템|밝게|어둡게), 한국어$/,
    }),
  ).toBeVisible()
  await page.getByRole('link', { name: /^가족 \d+명$/ }).click()
  await expect(page).toHaveURL(/\/family$/)
  await expect(
    page.getByRole('heading', { name: '가족', level: 1 }),
  ).toBeVisible()
  await expect(nav.getByRole('link', { name: '설정' })).toHaveAttribute(
    'aria-current',
    'page',
  )

  // 올리기는 화면 이동이 아니라 시트.
  await page.getByRole('button', { name: '올리기', exact: true }).click()
  await expect(
    page.getByRole('dialog', { name: '무엇을 올릴까요?' }),
  ).toBeVisible()
  await page.keyboard.press('Escape')
})

test.describe('긴 목록', () => {
  // 목록 가로채기는 서비스 워커가 없어야 동작.
  test.use({ serviceWorkers: 'block' })

  test('gather_bar_sticks', async ({ ownerPage: page }) => {
    await mockLongLists(page)
    await expectGatherBarSticks(page)

    // 달력 옆 미리보기는 붙었을 때도 줄 아래.
    await page.setViewportSize({ width: 1280, height: 640 })
    await page.goto('/calendar?month=2024-05&date=2024-05-01')
    const preview = page
      .getByRole('main')
      .getByRole('article', { name: '5월 1일' })
    await expect(preview).toBeVisible()
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight)
    })
    const bar = gatherBar(page)
    await expect.poll(async () => (await bar.boundingBox())?.y).toBe(0)
    const barBox = await bar.boundingBox()
    const box = await preview.boundingBox()
    if (!barBox || !box) throw new Error('줄, 미리보기 위치 없음')
    expect(box.y).toBeGreaterThanOrEqual(barBox.y + barBox.height)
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
        await page.getByRole('button', { name: '취소' }).click()
        expect((await pill.boundingBox())?.y, path).toBe(before)
      }
    } finally {
      const del = await page.request.delete(`/api/albums/${id}`, {
        headers: { 'X-Requested-With': 'Chagokmoa' },
      })
      expect(del.status()).toBeLessThan(300)
    }
  })
})

test('offline_banner', async ({ ownerPage: page, context }) => {
  const banner = page.getByText('연결이 없어 저장된 사진만 보여요')
  await page.goto('/')
  await expectThumbnailsLoaded(page, 2)
  await expect(banner).toBeHidden()

  await context.setOffline(true)
  await expect(banner).toBeVisible()
  await expectThumbnailsLoaded(page, 2)

  await context.setOffline(false)
  await expect(banner).toBeHidden()
})

test('security_headers_and_no_csp_violations', async ({ ownerPage: page }) => {
  const violations: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Content Security Policy')) {
      violations.push(m.text())
    }
  })

  const res = await page.goto('/')
  if (!res) throw new Error('응답 없음')
  const headers = res.headers()
  expect(headers['content-security-policy']).toContain("script-src 'self'")
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'")
  expect(headers['x-content-type-options']).toBe('nosniff')
  expect(headers['referrer-policy']).toBe('same-origin')
  const api = await page.request.get('/api/auth/me')
  expect(api.headers()['content-security-policy']).toBeTruthy()
  expect(api.headers()['x-content-type-options']).toBe('nosniff')

  await expectThumbnailsLoaded(page, 2)
  // 사진·영상 뷰어(이미지·영상 요소 로드).
  for (const [name, ready] of [
    // 뷰어는 지연 로드. 진입 포커스 = 키 입력 수신 준비 완료(영상은 플레이어, 사진은 닫기 버튼).
    [/^영상,/, page.locator('main [role="group"]')],
    [/^사진,/, page.getByRole('button', { name: '닫기' })],
  ] as const) {
    await page.getByRole('link', { name }).first().click()
    await expect(page).toHaveURL(/\/photos\//)
    await expect(ready).toBeFocused()
    await expect(page.locator('main img, main video').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/\/$/)
  }
  const nav = page.getByRole('navigation', { name: '주 메뉴' })
  await nav.getByRole('link', { name: '모아보기' }).click()
  await expect(page).toHaveURL(/\/dates$/)
  for (const [name, url] of [
    ['달력', /\/calendar$/],
    ['앨범', /\/albums$/],
  ] as const) {
    await gatherBar(page).getByRole('link', { name }).click()
    await expect(page).toHaveURL(url)
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  }
  // 가족은 설정 탭 우리 집에서. 뒤로 가기로 설정 화면 복귀.
  await nav.getByRole('link', { name: '설정' }).click()
  await page
    .getByRole('main')
    .getByRole('link', { name: /^가족 \d+명$/ })
    .click()
  await expect(
    page.getByRole('heading', { name: '가족', level: 1 }),
  ).toBeVisible()
  await page.getByRole('button', { name: '뒤로' }).click()
  await expect(page).toHaveURL(/\/settings$/)
  await nav.getByRole('link', { name: '설정' }).click()
  await expect(
    page.getByRole('heading', { name: '설정', level: 1 }),
  ).toBeVisible()
  // 휴지통은 설정 화면 우리 집에서.
  await page.getByRole('main').getByRole('link', { name: '휴지통' }).click()
  await expect(
    page.getByRole('heading', { name: '휴지통' }).first(),
  ).toBeVisible()
  // 첫 화면 전체 로드(테마 스크립트·매니페스트 포함).
  await page.reload()
  await expect(
    page.getByRole('heading', { name: '휴지통' }).first(),
  ).toBeVisible()

  expect(violations).toEqual([])
})

test('service_worker_registered', async ({ ownerPage: page }) => {
  await page.goto('/')
  // ready 는 activating 단계에서도 해결. 활성화 완료까지 대기.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready
        return reg.active?.state
      }),
    )
    .toBe('activated')
  // 새로고침 후 페이지 제어.
  await page.reload()
  await expect
    .poll(() =>
      page.evaluate(() => navigator.serviceWorker.controller !== null),
    )
    .toBe(true)
})

test('notifications_flow', async ({
  ownerPage: page,
  browser,
  baseURL,
  locale,
  timezoneId,
}) => {
  // 가입 이후 올린 것만 알림 대상. 재시도마다 가족이 늘어 이름 고유화.
  const retry = String(test.info().retry)
  const { guest, close } = await createFamilyPage(page, browser, {
    baseURL,
    locale,
    timezoneId,
    displayName: `알림가족${retry}`,
    username: `notifyfam${retry}`,
  })
  try {
    await page.goto('/')
    const chooser = page.waitForEvent('filechooser')
    await sidebarUpload(page)
    await (
      await chooser
    ).setFiles({
      name: `notify-${retry}.jpg`,
      mimeType: 'image/jpeg',
      buffer: uniqueJpeg(`notify-${retry}-${String(Date.now())}`),
    })
    await page
      .getByRole('dialog', { name: /올리기$/ })
      .getByRole('button', { name: '올리기' })
      .click()
    await expect(
      page.getByRole('button', { name: '1개 올렸어요' }),
    ).toBeVisible({ timeout: 60_000 })

    // 사이드바에도 알림 링크가 있어 홈 머리글로 한정.
    await guest.reload()
    const header = guest.getByRole('banner')
    const bell = header.getByRole('link', { name: '알림, 새 알림 1개' })
    await expect(bell).toBeVisible()
    await bell.click()
    await expect(guest).toHaveURL(/\/notifications$/)
    // 이름만 굵게 나뉘어도 한 문장으로 읽힘.
    const row = guest.getByRole('link', {
      name: `${OWNER.displayName}가 사진을 올렸어요`,
    })
    await expect(row).toBeVisible()
    await expect(row.locator('b')).toHaveText(OWNER.displayName)

    // 화면을 열면 읽음 처리.
    await guest.goBack()
    await expect(
      header.getByRole('link', { name: '알림', exact: true }),
    ).toBeVisible()

    await header.getByRole('link', { name: '알림', exact: true }).click()
    await row.click()
    await expect(guest).toHaveURL(/\/photos\//)
  } finally {
    // 이어지는 모바일 프로젝트가 타일 수를 단정. 휴지통은 픽스처가 복구하므로 완전 삭제.
    await resetStories(page, 'notify-')
    await close()
  }
})

test('push_settings_flow', async ({ ownerPage: page }) => {
  await page.goto('/settings')
  await page.getByRole('link', { name: '알림 설정' }).click()
  await expect(page).toHaveURL(/\/settings\/notifications$/)

  const mention = page.getByRole('switch', { name: '멘션' })
  // 스위치는 저장 전에 먼저 바뀜. 응답을 기다려야 새로 고침이나 종료가 저장을 끊지 않음.
  const toggle = async () => {
    const saved = page.waitForResponse(
      (r) =>
        r.request().method() === 'PATCH' && r.url().endsWith('/api/push/prefs'),
    )
    await mention.click()
    expect((await saved).ok()).toBe(true)
  }
  await expect(mention).toHaveAttribute('aria-checked', 'true')
  try {
    await toggle()
    await expect(mention).toHaveAttribute('aria-checked', 'false')
    await page.reload()
    await expect(mention).toHaveAttribute('aria-checked', 'false')
  } finally {
    // 사용자별 DB 설정이라 다른 테스트를 위해 원복.
    if ((await mention.getAttribute('aria-checked')) === 'false') await toggle()
    await expect(mention).toHaveAttribute('aria-checked', 'true')
  }
})

test('push_banner_dismiss', async ({ ownerPage: page }) => {
  // 헤드리스 Chromium 은 grantPermissions 와 무관하게 permission 이 denied. 기본 상태로 고정.
  await page.addInitScript(() => {
    Object.defineProperty(Notification, 'permission', {
      get: () => 'default',
    })
  })
  await page.goto('/notifications')
  try {
    const banner = page.getByText('새 소식을 휴대폰 알림으로 받아 보세요')
    await expect(banner).toBeVisible()
    await page.getByRole('button', { name: '닫기' }).click()
    await expect(banner).toBeHidden()

    await page.reload()
    await expect(
      page.getByRole('heading', { name: '알림', exact: true }).first(),
    ).toBeVisible()
    await expect(banner).toBeHidden()
  } finally {
    // 실패해도 다른 테스트에 영향 없게 닫힘 표시 제거.
    await page.evaluate(() => {
      localStorage.removeItem('cgm.push.banner.dismissed')
    })
  }
})

test('password_reset_link', async ({
  ownerPage: page,
  browser,
  baseURL,
  locale,
  timezoneId,
}) => {
  const retry = String(test.info().retry)
  const name = `조카${retry}`
  const username = `aunt2${retry}`
  const { close } = await createFamilyPage(page, browser, {
    baseURL,
    locale,
    timezoneId,
    displayName: name,
    username,
  })
  const newPassword = 'e2e-reset-new-password'
  try {
    // owner: 멤버 시트 → 재설정 링크 만들기.
    await page.goto('/family')
    await page.getByRole('button', { name }).click()
    await page.getByRole('button', { name: '비밀번호 재설정 링크' }).click()
    await page.getByRole('button', { name: '링크 만들기' }).click()
    const url = await page
      .getByLabel('재설정 링크', { exact: true })
      .inputValue()
    expect(url).toContain('/reset/')

    // 링크 받은 멤버(새 컨텍스트): 새 비밀번호 설정 → 홈.
    const context = await browser.newContext({ baseURL, locale, timezoneId })
    try {
      const fresh = await context.newPage()
      await fresh.goto(url)
      await expect(
        fresh.getByRole('heading', { name: `${name}님의 새 비밀번호` }),
      ).toBeVisible()
      await expect(fresh.getByText(`아이디: ${username}`)).toBeVisible()
      await fresh.getByLabel('비밀번호', { exact: true }).fill(newPassword)
      await fresh.getByLabel('비밀번호 확인', { exact: true }).fill(newPassword)
      await fresh.getByRole('button', { name: '비밀번호 바꾸기' }).click()
      await expect(fresh).toHaveURL(/\/$/)
    } finally {
      await context.close()
    }

    // 또 다른 컨텍스트: 새 비밀번호로 로그인.
    const loginContext = await browser.newContext({
      baseURL,
      locale,
      timezoneId,
    })
    try {
      const loginPage = await loginContext.newPage()
      await loginPage.goto('/login')
      await loginPage.getByLabel('아이디').fill(username)
      await loginPage.getByLabel('비밀번호', { exact: true }).fill(newPassword)
      await loginPage
        .getByRole('button', { name: '로그인', exact: true })
        .click()
      await expect(loginPage).toHaveURL(/\/$/)
    } finally {
      await loginContext.close()
    }
  } finally {
    await close()
  }
})

test('backup_enable_and_run', async ({ ownerPage: page }) => {
  await page.goto('/settings/backup')
  // 이미 켜진 상태(재시도)면 키 만들기 단계 생략.
  const createKey = page.getByRole('button', { name: '복구 키 만들기' })
  const runNow = page.getByRole('button', { name: '지금 백업' })
  await expect(createKey.or(runNow)).toBeVisible()
  if (await createKey.isVisible()) {
    await createKey.click()
    await page.getByLabel('복구 키를 안전한 곳에 적어 뒀어요').check()
    await page.getByRole('button', { name: '백업 켜기' }).click()
  }
  await expect(page.getByRole('heading', { name: '백업 상태' })).toBeVisible()
  // 재시도나 일정 실행으로 기록이 이미 있을 수 있어 클릭 전 개수 기준.
  const runs = page
    .getByRole('list', { name: '최근 기록' })
    .getByRole('listitem')
  const before = await runs.count()
  await runNow.click()
  await expect(runs).toHaveCount(before + 1, { timeout: 60_000 })
  await expect(runs.first()).toContainText('성공', { timeout: 60_000 })
})

test('mail_settings_save', async ({ ownerPage: page }) => {
  await page.goto('/settings/mail')
  await page.getByLabel('SMTP 서버').fill('127.0.0.1')
  await page.getByLabel('포트').fill('2525')
  await page.getByLabel('보안').selectOption({ label: '없음' })
  await page.getByLabel('보내는 주소').fill('family@example.com')
  await page.getByRole('button', { name: '저장' }).click()
  await expect(page.getByText('메일 설정을 저장했어요')).toBeVisible()

  await page.reload()
  await expect(page.getByLabel('SMTP 서버')).toHaveValue('127.0.0.1')
  await expect(page.getByLabel('포트')).toHaveValue('2525')
  await expect(page.getByLabel('보안')).toHaveValue('none')
  await expect(page.getByLabel('보내는 주소')).toHaveValue('family@example.com')

  await page.getByRole('button', { name: '메일 설정 지우기' }).click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: '지우기' })
    .click()
  await expect(page.getByLabel('SMTP 서버')).toHaveValue('')
})

test('oidc_settings_screen', async ({ ownerPage: page }) => {
  await page.goto('/settings/login')
  await expect(page.getByLabel('IdP 에 등록할 callback 주소')).toHaveValue(
    /\/api\/auth\/oidc\/callback$/,
  )
  await page.getByLabel('Issuer URL').fill('http://127.0.0.1:9/')
  await page.getByLabel('Client ID').fill('chagokmoa')
  await page.getByRole('button', { name: '저장' }).click()
  await expect(page.getByText(/IdP 정보를 가져오지 못했어요/)).toBeVisible()
})

test('update_check_toggle', async ({ ownerPage: page }) => {
  await page.goto('/settings/general')
  const box = page.getByLabel('새 버전 확인')
  await expect(box).toBeChecked()
  await box.uncheck()
  await page.getByRole('button', { name: '저장' }).click()
  await expect(page.getByText('설정을 저장했어요')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('새 버전 확인')).not.toBeChecked()

  // 다음 실행에 영향 없게 다시 켬
  await page.getByLabel('새 버전 확인').check()
  await page.getByRole('button', { name: '저장' }).click()
  await expect(page.getByText('설정을 저장했어요').first()).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('새 버전 확인')).toBeChecked()
})

// 액자 컨텍스트: 쿠키 없는 새 브라우저, 1280x800.
async function newFrameContext(browser: Browser, baseURL: string | undefined) {
  const context = await browser.newContext({
    baseURL,
    viewport: { width: 1280, height: 800 },
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
  })
  return { context, frame: await context.newPage() }
}

// 액자 페이지가 보여 주는 코드(숫자 6자리).
async function readFrameCode(frame: Page): Promise<string> {
  const code = frame.locator('.code')
  await expect(code).toHaveText(/^\s*\d{3}\s*\d{3}\s*$/)
  return ((await code.textContent()) ?? '').replace(/\D/g, '')
}

// 소유자 화면에서 코드로 연결한 뒤 밤 시간을 끔. 어느 시각에 돌려도 사진이 보이게.
// baby: 그 아기 사진만. 없으면 전체.
async function connectFrame(
  owner: Page,
  code: string,
  name: string,
  baby?: string,
) {
  await owner.goto('/settings/frames')
  // 편집 폼에도 같은 라벨(보여 줄 사진)이 있어 등록 폼 안에서만.
  const form = owner
    .locator('form')
    .filter({ has: owner.getByRole('heading', { name: '액자 연결' }) })
  await form.getByLabel('액자 화면의 코드', { exact: true }).fill(code)
  await form.getByLabel('액자 이름', { exact: true }).fill(name)
  const scope = form.getByLabel('보여 줄 사진', { exact: true })
  await expect(scope).toHaveValue('all')
  if (baby !== undefined) {
    await scope.selectOption({ label: '아기 선택' })
    await form.getByRole('checkbox', { name: baby }).check()
  }
  await form.getByRole('button', { name: '연결', exact: true }).click()
  await expect(owner.getByText('액자를 연결했어요')).toBeVisible()
  // 재시도로 같은 이름이 남아 있을 수 있어 방금 만든 마지막 항목.
  await owner.getByRole('button', { name }).last().click()
  const night = owner.getByRole('switch', { name: '밤에 사진 끄기' })
  if (await night.isChecked()) await night.click()
  await expect(night).not.toBeChecked()
  await owner.getByRole('button', { name: '저장', exact: true }).click()
  await expect(owner.getByText('액자 설정을 저장했어요')).toBeVisible()
}

// 보이는 사진 중 실제로 받아진 것이 있는지.
async function expectFramePhoto(frame: Page, timeout = 30_000) {
  await expect
    .poll(
      () =>
        frame
          .locator('.cell:not([hidden]) img')
          .evaluateAll((imgs) =>
            Math.max(
              0,
              ...imgs.map((i) => (i as HTMLImageElement).naturalWidth),
            ),
          ),
      { timeout },
    )
    .toBeGreaterThan(0)
}

test('frame_pair_and_slideshow', async ({
  ownerPage: owner,
  browser,
  baseURL,
}) => {
  const { context, frame } = await newFrameContext(browser, baseURL)
  try {
    await frame.goto('/frame')
    const code = await readFrameCode(frame)
    await connectFrame(owner, code, '거실 액자')

    // 설정 반영은 다음 조회나 새로 고침. 새로 고침으로 밤 끔 상태를 확실히 적용.
    await frame.reload()
    await expectFramePhoto(frame)
    await expect(frame.locator('.slideshow')).not.toHaveClass(/no-info/)
    await expect(frame.locator('.clock-time')).toBeVisible()
    await expect(frame.locator('.clock-time')).toHaveText(/^\d{2}:\d{2}$/)

    // 앞선 저장의 알림이 남아 있을 수 있어 응답으로 확인.
    const save = async () => {
      const saved = owner.waitForResponse(
        (r) =>
          r.request().method() === 'PATCH' && r.url().includes('/api/frames/'),
      )
      await owner.getByRole('button', { name: '저장', exact: true }).click()
      expect((await saved).ok()).toBe(true)
      await frame.reload()
    }
    const info = owner.getByRole('switch', { name: '화면 정보 표시' })

    await info.click()
    await save()
    await expectFramePhoto(frame)
    await expect(frame.locator('.slideshow')).toHaveClass(/no-info/)
    await expect(frame.locator('.info:visible')).toHaveCount(0)
    await expect(frame.locator('.clock')).toBeHidden()

    // 여백 흐리게 채우기 끔은 관리 화면 새로 고침 뒤에도 유지.
    const blur = owner.getByRole('switch', { name: '여백 흐리게 채우기' })
    await expect(blur).toBeChecked()
    await blur.click()
    await save()
    await owner.reload()
    await owner.getByRole('button', { name: '거실 액자' }).last().click()
    await expect(blur).not.toBeChecked()
    await expect(info).not.toBeChecked()

    // 하루 종일 밤. 사진 없이 시계만.
    await info.click()
    await owner.getByRole('switch', { name: '밤에 사진 끄기' }).click()
    await owner.getByLabel('끄는 시각').fill('00:00')
    await owner.getByLabel('켜는 시각').fill('23:59')
    await save()
    await expect(frame.locator('.clock.night .clock-time')).toBeVisible()
    await expect(frame.locator('.stage')).toBeHidden()

    // 연결 끊기 뒤 액자는 코드 화면.
    await owner.getByRole('button', { name: '연결 끊기' }).click()
    await owner
      .getByRole('alertdialog')
      .getByRole('button', { name: '연결 끊기' })
      .click()
    await expect(owner.getByText('액자 연결을 끊었어요')).toBeVisible()
    await frame.reload()
    await readFrameCode(frame)
    await expect(frame.locator('img[src]')).toHaveCount(0)
  } finally {
    await context.close()
  }
})

test('frame_connect_with_scope', async ({
  ownerPage: owner,
  browser,
  baseURL,
}) => {
  const name = '아기 사진 액자'
  const baby = await firstBaby(owner)
  await disconnectFrames(owner, name)
  const { context, frame } = await newFrameContext(browser, baseURL)
  try {
    await frame.goto('/frame')
    await connectFrame(owner, await readFrameCode(frame), name, baby.name)
    const added = (await listFrames(owner)).filter((f) => f.name === name)
    expect(added).toHaveLength(1)
    expect(added[0]?.settings.scope).toBe('babies')
    expect(added[0]?.settings.baby_ids).toEqual([baby.id])

    await frame.reload()
    await expectFramePhoto(frame)
  } finally {
    await context.close()
    await disconnectFrames(owner, name)
  }
})

test('frame_shows_videos', async ({ ownerPage: owner, browser, baseURL }) => {
  const name = '영상 액자'
  await disconnectFrames(owner, name)
  const { context, frame } = await newFrameContext(browser, baseURL)
  try {
    await frame.goto('/frame')
    await connectFrame(owner, await readFrameCode(frame), name)
    const videos = owner.getByRole('switch', { name: '영상 표시' })
    await expect(videos).not.toBeChecked()
    await videos.click()
    const saved = owner.waitForResponse(
      (r) =>
        r.request().method() === 'PATCH' && r.url().includes('/api/frames/'),
    )
    await owner.getByRole('button', { name: '저장', exact: true }).click()
    expect((await saved).ok()).toBe(true)

    // 짧은 영상이 준비되면 묶음에 포함.
    const findClip = async () => {
      const res = await frame.request.get('/api/frame/photos')
      expect(res.status()).toBe(200)
      const { items } = (await res.json()) as {
        items: { id: string; clip: number | null }[]
      }
      return items.find((i) => i.clip !== null)
    }
    await expect.poll(findClip, { timeout: 60_000 }).toBeDefined()
    const item = await findClip()
    const clip = await frame.request.get(
      `/api/frame/photos/${item?.id ?? ''}/clips/${String(item?.clip)}`,
    )
    expect(clip.status()).toBe(200)
    expect(clip.headers()['content-type']).toBe('video/mp4')

    // 사진을 넘기다 보면 영상 재생.
    await frame.reload()
    await expectFramePhoto(frame)
    await expect(async () => {
      await frame.mouse.click(1200, 400)
      await expect
        .poll(
          () =>
            frame
              .locator('.layer.top video')
              .evaluateAll((els) =>
                els.some((v) => (v as HTMLVideoElement).currentTime > 0),
              ),
          { timeout: 1_500 },
        )
        .toBe(true)
    }).toPass({ timeout: 60_000 })
  } finally {
    await context.close()
    await disconnectFrames(owner, name)
  }
})

test('frame_exclude_and_restore', async ({ ownerPage: page }) => {
  await resetExcluded(page)
  try {
    await page.goto('/')
    await page
      .getByRole('main')
      .getByRole('link', { name: /^사진,/ })
      .first()
      .click()
    await expect(page).toHaveURL(/\/photos\//)
    const id = new URL(page.url()).pathname.split('/').at(-1) ?? ''
    await openViewerMenu(page, '액자에서 제외')
    await expect(
      page.getByText('액자에서 제외했어요', { exact: true }),
    ).toBeVisible()
    expect((await getAsset(page, id)).frame_excluded).toBe(true)

    // 설정 → 디지털 액자 → 제외한 사진.
    await page.goto('/settings')
    await page.getByRole('link', { name: '디지털 액자' }).click()
    await page.getByRole('link', { name: '제외한 사진' }).click()
    await expect(page).toHaveURL(/\/settings\/frames\/excluded$/)
    const grid = page.getByRole('list', { name: '제외한 사진' })
    await expect(grid.getByRole('link')).toHaveCount(1)
    await expect(grid.getByRole('link')).toHaveAttribute('href', new RegExp(id))

    await page.getByRole('button', { name: '고르기', exact: true }).click()
    await grid.getByRole('button', { name: /^사진,/ }).click()
    await page.getByRole('button', { name: '액자에 다시 보이기 (1)' }).click()
    await expect(page.getByText('제외한 사진이 없어요')).toBeVisible()
    expect((await getAsset(page, id)).frame_excluded).toBe(false)
  } finally {
    await resetExcluded(page)
  }
})

test('frame_page_csp_and_not_webapp', async ({ ownerPage: page }) => {
  const violations: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Content Security Policy')) {
      violations.push(m.text())
    }
  })
  // 웹앱 서비스 워커가 페이지를 제어하는 상태에서 액자 주소 열기.
  await page.goto('/')
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const reg = await navigator.serviceWorker.ready
        return reg.active?.state
      }),
    )
    .toBe('activated')
  await page.reload()
  await expectThumbnailsLoaded(page, 2)
  await expect
    .poll(() =>
      page.evaluate(() => navigator.serviceWorker.controller !== null),
    )
    .toBe(true)

  const res = await page.goto('/frame')
  if (!res) throw new Error('응답 없음')
  expect(res.headers()['content-security-policy']).toContain(
    "script-src 'self'",
  )
  await expect(page.locator('#frame')).toBeAttached()
  await expect(page.locator('#root')).toHaveCount(0)
  await expect(page).toHaveTitle('차곡모아 액자')
  // 소유자 세션이 있어도 액자는 자기 연결 코드를 받음.
  await readFrameCode(page)

  // 액자 전용 서비스 워커가 화면 파일 저장.
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const reg = await navigator.serviceWorker.getRegistration('/frame')
          if (reg?.active?.scriptURL.endsWith('/frame-sw.js') !== true) {
            return false
          }
          const keys = await (await caches.open('cgm-frame-shell')).keys()
          const paths = keys.map((k) => new URL(k.url).pathname)
          return (
            paths.includes('/frame') &&
            paths.some((p) => p.startsWith('/assets/'))
          )
        }),
      { timeout: 15_000 },
    )
    .toBe(true)
  expect(violations).toEqual([])
})

test('frame_starts_offline', async ({ ownerPage: owner, browser, baseURL }) => {
  const { context, frame } = await newFrameContext(browser, baseURL)
  try {
    await frame.goto('/frame')
    const code = await readFrameCode(frame)
    // 긴 이름은 모바일 화면 너비 검사용(연결을 남겨 둠).
    await connectFrame(owner, code, '긴이름액자'.repeat(10))
    await frame.reload()
    await expectFramePhoto(frame)

    // 액자 서비스 워커가 활성화되고 페이지와 딸린 파일이 저장된 뒤 오프라인.
    await expect
      .poll(
        () =>
          frame.evaluate(async () => {
            const reg = await navigator.serviceWorker.getRegistration('/frame')
            if (reg?.active?.state !== 'activated') return false
            const keys = await (await caches.open('cgm-frame-shell')).keys()
            const paths = keys.map((k) => new URL(k.url).pathname)
            return (
              paths.includes('/frame') &&
              paths.some((p) => p.startsWith('/assets/'))
            )
          }),
        { timeout: 15_000 },
      )
      .toBe(true)

    await context.setOffline(true)
    await frame.reload()
    // 브라우저 오류 화면이 아니라 액자 페이지의 연결 중 문구. 코드 화면으로 빠지지 않음.
    await expect(frame.locator('#frame')).toBeAttached()
    await expect(frame.getByText('연결 중')).toBeVisible()
    await expect(frame.locator('.code')).toHaveCount(0)

    // 손대지 않고 사진 표시.
    await context.setOffline(false)
    await expectFramePhoto(frame, 45_000)
    await expect(frame.locator('.code')).toHaveCount(0)
  } finally {
    await context.close()
  }
})
