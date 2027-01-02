import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Role, Story, StoryComment, User } from '@/api/types'
import { meQueryKey } from '@/auth/session'
import { initI18n } from '@/i18n'
import ko from '@/locales/ko.json'
import { json, mockFetch } from '@/test/fetch'
import {
  apiError,
  assetSummaryFixture,
  babyFixture,
  emptyFeedRoutes,
  settingsFixture,
  storyCommentFixture,
  storyFixture,
  userFixture,
} from '@/test/fixtures'
import { renderApp } from '@/test/router'
import { storyKey } from './useStory'

beforeEach(() => {
  initI18n('ko')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => null,
  )
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

type Routes = Parameters<typeof mockFetch>[0]

const SKY = babyFixture({ birth_date: '2024-01-31' })
const GRANDMA: User = {
  ...userFixture('family'),
  id: '00000000-0000-4000-8000-000000000002',
  display_name: '할머니',
}
const DAD: User = {
  ...userFixture('guardian'),
  id: '00000000-0000-4000-8000-000000000003',
  display_name: '아빠',
}

function me(role: Role): User {
  return { ...userFixture(role), display_name: '엄마' }
}

// 1024px 이상.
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

function setup(opts: {
  path?: string
  role?: Role
  story?: Story
  comments?: StoryComment[]
  extra?: Routes
}) {
  const role = opts.role ?? 'guardian'
  const story =
    opts.story ??
    storyFixture('s', {
      author_id: me(role).id,
      baby_ids: [SKY.id],
    })
  mockFetch({
    ...emptyFeedRoutes,
    'GET /api/auth/me': () => json(200, { user: me(role) }),
    'GET /api/settings': () => json(200, settingsFixture),
    'GET /api/babies': () => json(200, [SKY]),
    'GET /api/users': () => json(200, { users: [me(role), GRANDMA, DAD] }),
    'GET /api/stories/s': () => json(200, story),
    'GET /api/stories/s/comments': () =>
      json(200, { items: opts.comments ?? [], next_cursor: null }),
    ...opts.extra,
  })
  return renderApp(opts.path ?? '/stories/s')
}

const WITH_COMMENT = {
  story: storyFixture('s', { author_id: DAD.id, comment_count: 1 }),
  comments: [
    storyCommentFixture('c1', { author_id: GRANDMA.id, body: '귀여워요' }),
  ],
}

async function menuNames(user: ReturnType<typeof setup>['user']) {
  await user.click(screen.getByRole('button', { name: ko.stories.menu }))
  const names = within(await screen.findByRole('menu'))
    .getAllByRole('menuitem')
    .map((m) => m.textContent)
  await user.keyboard('{Escape}')
  return names
}

describe('StoryPage', () => {
  it('detail_renders_and_reacts', async () => {
    let liked = false
    const story = () =>
      storyFixture('s', {
        author_id: DAD.id,
        baby_ids: [SKY.id],
        body: `오늘 처음 뒤집었어요\n<@${GRANDMA.id}> 보세요`,
        entry_date: '2024-05-10',
        edited_at: '2024-05-11T00:00:00Z',
        assets: [
          assetSummaryFixture('a2', { local_date: '2024-05-08' }),
          assetSummaryFixture('a1', { local_date: '2024-05-10' }),
        ],
        asset_count: 2,
        liked,
        like_count: liked ? 1 : 0,
        comment_count: 1,
      })
    let likes = 0
    const { user } = setup({
      story: story(),
      comments: [
        storyCommentFixture('c1', { author_id: GRANDMA.id, body: '귀여워요' }),
      ],
      extra: {
        'GET /api/stories/s': () => json(200, story()),
        'PUT /api/stories/s/like': () => {
          likes += 1
          liked = true
          return json(204, null)
        },
      },
    })

    // 날짜(올해 아님 → 연도), 나이, 쓴 사람, 수정됨.
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: '2024년 5월 10일 금요일',
      }),
    ).toBeInTheDocument()
    const main = screen.getByRole('main')
    expect(within(main).getByText('3개월 10일')).toBeInTheDocument()
    expect(within(main).getByText('아빠')).toBeInTheDocument()
    expect(within(main).getByText(ko.comments.edited)).toBeInTheDocument()
    // 본문 전체와 멘션 강조.
    const mention = within(main).getByText('@할머니')
    expect(mention).toHaveClass('text-accent-ink')
    expect(mention.parentElement).toHaveTextContent(
      '오늘 처음 뒤집었어요 @할머니 보세요',
    )

    // 사진 격자: 이야기 사진 순서, 뷰어는 이야기 출처.
    const grid = within(main).getByRole('list', { name: ko.stories.photoGrid })
    const links = within(grid).getAllByRole('link', { name: /^사진,/ })
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/photos/a2?from=story&of=s',
      '/photos/a1?from=story&of=s',
    ])

    // 누른 가족 보기는 1명 이상일 때 이야기 메뉴에.
    const like = within(main).getByRole('button', { name: '좋아요' })
    expect(like).toHaveAttribute('aria-pressed', 'false')
    expect(await menuNames(user)).toEqual([ko.stories.delete])
    await user.click(like)
    expect(like).toHaveAttribute('aria-pressed', 'true')
    expect(like).toHaveTextContent('좋아요 1')
    expect(likes).toBe(1)
    expect(
      within(main).getByRole('button', { name: '댓글 1' }),
    ).toBeInTheDocument()
  })

  it('likers_reachable_on_story', async () => {
    const { user } = setup({
      story: storyFixture('s', { author_id: DAD.id, like_count: 1 }),
      extra: {
        'GET /api/stories/s/likes': () =>
          json(200, [{ user_id: GRANDMA.id, created_at: '2024-05-10' }]),
      },
    })
    await screen.findByRole('button', { name: '좋아요 1' })
    expect(await menuNames(user)).toEqual([
      ko.reactions.likersTitle,
      ko.stories.delete,
    ])
    await user.click(screen.getByRole('button', { name: ko.stories.menu }))
    await user.click(
      await screen.findByRole('menuitem', { name: ko.reactions.likersTitle }),
    )
    const sheet = await screen.findByRole('dialog', {
      name: ko.reactions.likersTitle,
    })
    // 닫기 버튼이 아니라 시트.
    expect(sheet).toHaveFocus()
    expect(await within(sheet).findByText('할머니')).toBeInTheDocument()
    expect(sheet.closest('.dark')).toBeNull()
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: ko.stories.menu }),
      ).toHaveFocus()
    })
  })

  // 가족은 좋아요가 0 이면 메뉴가 없지만, 보던 시트는 닫을 때까지 유지.
  it('likers_sheet_stays_when_likes_drop', async () => {
    let likers = [{ user_id: GRANDMA.id, created_at: '2024-05-10' }]
    const { user, queryClient } = setup({
      role: 'family',
      extra: {
        'GET /api/stories/s': () =>
          json(
            200,
            storyFixture('s', {
              author_id: DAD.id,
              like_count: likers.length,
            }),
          ),
        'GET /api/stories/s/likes': () => json(200, likers),
      },
    })
    await user.click(
      await screen.findByRole('button', { name: ko.stories.menu }),
    )
    await user.click(
      await screen.findByRole('menuitem', { name: ko.reactions.likersTitle }),
    )
    const sheet = await screen.findByRole('dialog', {
      name: ko.reactions.likersTitle,
    })
    await within(sheet).findByText('할머니')

    likers = []
    await act(() => queryClient.invalidateQueries({ queryKey: ['story'] }))
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: '좋아요', hidden: true }),
      ).toBeInTheDocument()
    })
    expect(sheet).toBeInTheDocument()
    expect(sheet).toContainElement(document.activeElement as HTMLElement)

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(screen.queryByRole('button', { name: ko.stories.menu })).toBeNull()
  })

  // 메뉴가 없던 가족. 좋아요가 있으면 누른 가족 보기만 있는 메뉴.
  it('story_menu_for_family', async () => {
    const { user } = setup({
      role: 'family',
      story: storyFixture('s', { author_id: DAD.id, like_count: 2 }),
    })
    await screen.findByRole('button', { name: '좋아요 2' })
    expect(await menuNames(user)).toEqual([ko.reactions.likersTitle])
  })

  // 휴대폰. 시트 열림은 주소의 panel 기준. 열며 쌓은 방문 기록은 닫으면 되돌림.
  it('comment_button_toggles_sheet', async () => {
    const { user, router } = setup(WITH_COMMENT)
    const button = await screen.findByRole('button', {
      name: '댓글 1',
    })
    expect(
      screen.queryByRole('textbox', { name: ko.comments.input }),
    ).toBeNull()
    expect(screen.queryByRole('complementary')).toBeNull()
    const index = router.history.location.state.__TSR_index

    await user.click(button)
    const sheet = await screen.findByRole('dialog', { name: '댓글 1' })
    expect(await within(sheet).findByText('귀여워요')).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ panel: 'comments' })

    await user.click(
      within(sheet).getByRole('button', { name: ko.common.close }),
    )
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(router.state.location.href).toBe('/stories/s')
    expect(router.history.location.state.__TSR_index).toBe(index)
  })

  // 홈에서 이야기로 들어와 댓글 시트를 연 상태.
  async function openFromHome() {
    const app = setup({ ...WITH_COMMENT, path: '/' })
    await waitFor(() => {
      expect(app.router.state.location.pathname).toBe('/')
    })
    await act(() =>
      app.router.navigate({ to: '/stories/$id', params: { id: 's' } }),
    )
    await app.user.click(await screen.findByRole('button', { name: '댓글 1' }))
    await screen.findByRole('dialog', { name: '댓글 1' })
    return app
  }
  function back(router: ReturnType<typeof setup>['router']) {
    act(() => {
      router.history.back()
    })
  }
  async function sheetClosed() {
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  }

  it('back_closes_only_sheet', async () => {
    const { router } = await openFromHome()
    back(router)
    await sheetClosed()
    expect(router.state.location.href).toBe('/stories/s')
    expect(screen.getByRole('button', { name: '댓글 1' })).toBeVisible()

    back(router)
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/')
    })
  })

  // 앞으로 가기로 다시 열린 시트도 닫히고, 닫은 뒤에는 한 번에 온 화면으로.
  it('forward_reopens_closable_sheet', async () => {
    const { user, router } = await openFromHome()
    await user.keyboard('{Escape}')
    await sheetClosed()
    act(() => {
      router.history.forward()
    })
    await screen.findByRole('dialog', { name: '댓글 1' })
    await user.keyboard('{Escape}')
    await sheetClosed()
    expect(router.state.location.href).toBe('/stories/s')

    back(router)
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/')
    })
  })

  // 전체 높이로 키운 채 뒤로 닫아도 다음에는 반쯤부터.
  it('back_resets_sheet_height', async () => {
    const { user, router } = await openFromHome()
    fireEvent.click(screen.getByRole('button', { name: ko.comments.expand }))
    await screen.findByRole('button', { name: ko.comments.collapse })
    back(router)
    await sheetClosed()
    await user.click(screen.getByRole('button', { name: '댓글 1' }))
    expect(
      await screen.findByRole('button', { name: ko.comments.expand }),
    ).toBeInTheDocument()
  })

  // 알림 진입. 쌓은 기록이 없어 주소에서 panel 만 제거.
  it('entry_sheet_closes_in_place', async () => {
    const { user, router } = setup({
      ...WITH_COMMENT,
      path: '/stories/s?panel=comments',
    })
    await screen.findByRole('dialog', { name: '댓글 1' })
    const length = router.history.length
    await user.keyboard('{Escape}')
    await sheetClosed()
    expect(router.state.location.href).toBe('/stories/s')
    expect(router.history.length).toBe(length)
  })

  // 버튼으로 열든 알림에서 열린 채 들어오든 닫으면 댓글 버튼으로.
  it.each(['/stories/s', '/stories/s?panel=comments'])(
    'comment_sheet_returns_focus %s',
    async (path) => {
      const { user } = setup({ ...WITH_COMMENT, path })
      if (path === '/stories/s') {
        await user.click(await screen.findByRole('button', { name: '댓글 1' }))
      }
      await screen.findByRole('dialog', { name: '댓글 1' })
      await user.keyboard('{Escape}')
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '댓글 1' })).toHaveFocus()
      })
      expect(screen.queryByRole('dialog')).toBeNull()
    },
  )

  it('panel_opens_sheet_on_entry', async () => {
    setup({ ...WITH_COMMENT, path: '/stories/s?panel=comments' })
    expect(
      await screen.findByRole('dialog', { name: '댓글 1' }),
    ).toBeInTheDocument()
  })

  // 보고 있는 이야기의 댓글 알림. 다시 마운트되지 않음.
  it('panel_opens_sheet_while_viewing', async () => {
    const { router } = setup(WITH_COMMENT)
    await screen.findByRole('button', { name: '댓글 1' })
    await act(() => router.navigate({ href: '/stories/s?panel=comments' }))
    expect(
      await screen.findByRole('dialog', { name: '댓글 1' }),
    ).toBeInTheDocument()
  })

  // 보고 있는 이야기의 댓글 푸시. 다시 마운트되지 않아 받아 둔 목록이 남는 경우.
  describe('push_while_viewing', () => {
    const URL_COMMENTS = '/stories/s?panel=comments'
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
    const push = (url = URL_COMMENTS) => {
      act(() => {
        sw.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'cgm.navigate', url },
          }),
        )
      })
    }

    it.each([false, true])('shows_new_comment wide=%s', async (wide) => {
      if (wide) wideScreen()
      const items = [...WITH_COMMENT.comments]
      const { router } = setup({
        ...WITH_COMMENT,
        path: wide ? '/stories/s' : URL_COMMENTS,
        extra: {
          'GET /api/stories/s': () =>
            json(200, { ...WITH_COMMENT.story, comment_count: items.length }),
          'GET /api/stories/s/comments': () =>
            json(200, { items, next_cursor: null }),
        },
      })
      expect(await screen.findByText('귀여워요')).toBeInTheDocument()
      items.push(storyCommentFixture('c2', { body: '방금 단 댓글' }))
      // 보던 위치 유지, 뒤로 가기에 같은 이야기가 두 번 남지 않음.
      const length = router.history.length
      const scrollTo = vi.spyOn(window, 'scrollTo')
      push()
      expect(await screen.findByText('방금 단 댓글')).toBeInTheDocument()
      expect(router.history.length).toBe(length)
      expect(scrollTo).not.toHaveBeenCalled()
      expect(
        await screen.findByRole('heading', { name: '댓글 2' }),
      ).toBeInTheDocument()
    })

    // 데스크톱. 받아 둔 옛 목록이 아니라 새 댓글까지 받은 뒤 끝으로.
    it('wide_waits_for_new_comment', async () => {
      wideScreen()
      const items = [...WITH_COMMENT.comments]
      let release = () => {}
      let held = Promise.resolve()
      const { router } = setup({
        ...WITH_COMMENT,
        extra: {
          'GET /api/stories/s/comments': async () => {
            await held
            return json(200, { items, next_cursor: null })
          },
        },
      })
      expect(await screen.findByText('귀여워요')).toBeInTheDocument()
      held = new Promise<void>((resolve) => {
        release = resolve
      })
      items.push(storyCommentFixture('c2', { body: '방금 단 댓글' }))
      push()
      await waitFor(() => {
        expect(router.state.location.search).toEqual({ panel: 'comments' })
      })
      await new Promise((r) => setTimeout(r, 50))
      expect(router.state.location.search).toEqual({ panel: 'comments' })
      release()
      await waitFor(() => {
        expect(router.state.location.href).toBe('/stories/s')
      })
      expect(screen.getByText('방금 단 댓글')).toBeInTheDocument()
    })

    // 직접 연 시트에서 알림을 눌러도 쌓은 기록 표시 유지.
    it('sheet_still_undone_after_push', async () => {
      const { user, router } = await openFromHome()
      push()
      await new Promise((r) => setTimeout(r, 50))
      await user.keyboard('{Escape}')
      await sheetClosed()
      expect(router.state.location.href).toBe('/stories/s')
      back(router)
      await waitFor(() => {
        expect(router.state.location.pathname).toBe('/')
      })
    })

    // 본문 멘션 등 댓글 아닌 알림. 열린 시트와 기록 그대로.
    it('without_panel_keeps_sheet', async () => {
      const { router } = await openFromHome()
      const { href, state } = router.history.location
      push('/stories/s')
      await new Promise((r) => setTimeout(r, 50))
      expect(router.history.location.href).toBe(href)
      expect(router.history.location.state.__TSR_index).toBe(state.__TSR_index)
      expect(screen.getByRole('dialog', { name: '댓글 1' })).toBeVisible()
    })

    it('deleted_story_shows_not_found', async () => {
      let gone = false
      setup({
        extra: {
          'GET /api/stories/s': () =>
            gone
              ? apiError(404, 'story.notFound')
              : json(200, WITH_COMMENT.story),
          'GET /api/stories/s/comments': () =>
            gone
              ? apiError(404, 'story.notFound')
              : json(200, { items: [], next_cursor: null }),
        },
      })
      await screen.findByRole('button', { name: '댓글 1' })
      gone = true
      push()
      expect(
        await screen.findByRole('link', { name: ko.day.home }),
      ).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })

  it('panel_ignored_when_missing', async () => {
    setup({
      path: '/stories/s?panel=comments',
      extra: { 'GET /api/stories/s': () => apiError(404, 'story.notFound') },
    })
    expect(
      await screen.findByText(ko.errors.story.notFound),
    ).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  // 데스크톱. 좋아요와 댓글은 늘 열린 오른쪽 패널.
  it('wide_shows_comment_panel', async () => {
    wideScreen()
    setup({
      ...WITH_COMMENT,
      story: { ...WITH_COMMENT.story, like_count: 2 },
    })
    const panel = await screen.findByRole('complementary', { name: '댓글 1' })
    expect(await within(panel).findByText('귀여워요')).toBeInTheDocument()
    expect(
      within(panel).getByRole('textbox', { name: ko.comments.input }),
    ).toBeInTheDocument()
    expect(
      within(panel).getByRole('button', { name: '좋아요 2' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '댓글 1' })).toBeNull()
  })

  // 받는 동안 자리 유지(본문이 옆으로 밀리지 않게), 못 찾으면 없음.
  it('wide_no_panel_when_missing', async () => {
    wideScreen()
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    setup({
      extra: {
        'GET /api/stories/s': async () => {
          await held
          return apiError(404, 'story.notFound')
        },
      },
    })
    expect(await screen.findByRole('complementary')).toBeInTheDocument()
    release()
    expect(
      await screen.findByText(ko.errors.story.notFound),
    ).toBeInTheDocument()
    expect(screen.queryByRole('complementary')).toBeNull()
  })

  // 목록 스크롤 칸. 댓글 ul 의 부모.
  const scroller = () => {
    const el = screen.getByText('귀여워요').closest('ul')?.parentElement
    if (!el) throw new Error('목록 없음')
    return el
  }

  // 댓글 알림 진입. 댓글을 다 받은 뒤 목록 끝으로 내리고 주소에서 panel 제거.
  it('wide_panel_scrolls_list_to_latest', async () => {
    wideScreen()
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(500)
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const { router } = setup({
      ...WITH_COMMENT,
      path: '/stories/s?panel=comments',
      extra: {
        'GET /api/stories/s/comments': async () => {
          await held
          return json(200, { items: WITH_COMMENT.comments, next_cursor: null })
        },
      },
    })
    await screen.findByRole('complementary', { name: '댓글 1' })
    await new Promise((r) => setTimeout(r, 50))
    expect(router.state.location.search).toEqual({ panel: 'comments' })

    release()
    await waitFor(() => {
      expect(router.state.location.href).toBe('/stories/s')
    })
    expect(scroller().scrollTop).toBe(500)
    expect(screen.queryByRole('dialog')).toBeNull()

    // 보고 있는 중 같은 알림을 다시 누름.
    scroller().scrollTop = 0
    await act(() => router.navigate({ href: '/stories/s?panel=comments' }))
    await waitFor(() => {
      expect(scroller().scrollTop).toBe(500)
    })
  })

  // 여러 쪽이면 마지막 쪽까지 받은 뒤.
  it('wide_panel_waits_for_last_page', async () => {
    wideScreen()
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() =>
      screen.queryByText('마지막 쪽') ? 900 : 500,
    )
    const { router } = setup({
      ...WITH_COMMENT,
      path: '/stories/s?panel=comments',
      extra: {
        'GET /api/stories/s/comments': (r: Request) =>
          json(
            200,
            new URL(r.url).searchParams.has('cursor')
              ? {
                  items: [storyCommentFixture('c2', { body: '마지막 쪽' })],
                  next_cursor: null,
                }
              : { items: WITH_COMMENT.comments, next_cursor: 'x' },
          ),
      },
    })
    await waitFor(() => {
      expect(router.state.location.href).toBe('/stories/s')
    })
    expect(scroller().scrollTop).toBe(900)
  })

  // 댓글을 받는 중 다른 화면으로 이동. 늦게 온 댓글이 이동을 되돌리지 않음.
  it('wide_panel_keeps_pending_navigation', async () => {
    wideScreen()
    let releaseComments = () => {}
    const comments = new Promise<void>((resolve) => {
      releaseComments = resolve
    })
    let releaseMe = () => {}
    let heldMe = Promise.resolve()
    const { router, queryClient } = setup({
      ...WITH_COMMENT,
      path: '/stories/s?panel=comments',
      extra: {
        'GET /api/auth/me': async () => {
          await heldMe
          return json(200, { user: me('guardian') })
        },
        'GET /api/stories/s/comments': async () => {
          await comments
          return json(200, { items: WITH_COMMENT.comments, next_cursor: null })
        },
      },
    })
    await screen.findByRole('complementary', { name: '댓글 1' })
    // 로그인 확인이 만료돼 이동이 응답을 기다리는 상태.
    heldMe = new Promise<void>((resolve) => {
      releaseMe = resolve
    })
    await act(() =>
      queryClient.invalidateQueries({
        queryKey: meQueryKey,
        refetchType: 'none',
      }),
    )
    act(() => {
      void router.navigate({ to: '/' })
    })
    await waitFor(() => {
      expect(router.latestLocation.pathname).toBe('/')
    })
    releaseComments()
    expect(await screen.findByText('귀여워요')).toBeInTheDocument()
    releaseMe()
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/')
    })
    expect(router.history.location.pathname).toBe('/')
  })

  it('wide_starts_at_first_comment_without_panel', async () => {
    wideScreen()
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(500)
    setup(WITH_COMMENT)
    expect(await screen.findByText('귀여워요')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 50))
    expect(scroller().scrollTop).toBe(0)
  })

  it('author_menu', async () => {
    let deleted = 0
    const { user, router } = setup({
      extra: {
        'DELETE /api/stories/s': () => {
          deleted += 1
          return json(204, null)
        },
      },
    })
    const menu = await screen.findByRole('button', { name: ko.stories.menu })
    await user.click(menu)
    const items = await screen.findByRole('menu')
    expect(items.closest('.dark')).toBeNull()
    expect(
      within(items)
        .getAllByRole('menuitem')
        .map((i) => i.textContent),
    ).toEqual([ko.stories.edit, ko.stories.delete])

    await user.click(
      within(items).getByRole('menuitem', { name: ko.stories.delete }),
    )
    const dialog = await screen.findByRole('dialog', {
      name: ko.stories.deleteTitle,
    })
    expect(dialog.closest('.dark')).toBeNull()
    await user.click(
      within(dialog).getByRole('button', { name: ko.stories.delete }),
    )
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/')
    })
    expect(deleted).toBe(1)
    expect(await screen.findByText(ko.stories.deleted)).toBeInTheDocument()
  })

  it('author_menu_edit_navigates', async () => {
    const { user, router } = setup({})
    await user.click(
      await screen.findByRole('button', { name: ko.stories.menu }),
    )
    await user.click(
      await screen.findByRole('menuitem', { name: ko.stories.edit }),
    )
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/stories/s/edit')
    })
  })

  // 남의 이야기: 보호자는 지우기만.
  it('guardian_deletes_others_only', async () => {
    const { user } = setup({
      story: storyFixture('s', { author_id: DAD.id }),
    })
    await user.click(
      await screen.findByRole('button', { name: ko.stories.menu }),
    )
    const items = await screen.findByRole('menu')
    expect(
      within(items)
        .getAllByRole('menuitem')
        .map((i) => i.textContent),
    ).toEqual([ko.stories.delete])
  })

  it('family_comments_only', async () => {
    let posted: unknown = null
    const { user } = setup({
      role: 'family',
      story: storyFixture('s', { author_id: DAD.id }),
      extra: {
        'POST /api/stories/s/comments': async (req) => {
          posted = await req.json()
          return json(201, storyCommentFixture('c1', { body: '좋아요' }))
        },
      },
    })
    expect(await screen.findByText(storyFixture('s').body)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: ko.stories.menu })).toBeNull()
    expect(
      screen.getByRole('button', { name: ko.reactions.like }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '댓글' }))
    const box = await screen.findByRole('textbox', { name: ko.comments.input })
    await user.type(box, '좋아요')
    await user.click(screen.getByRole('button', { name: ko.comments.post }))
    await waitFor(() => {
      expect(posted).toEqual({ body: '좋아요' })
    })
  })

  // 고치기 저장은 상세로 되돌아감(같은 상세를 쌓지 않음). 지우면 이야기 화면을 떠남.
  it('edit_then_delete_leaves_page', async () => {
    let current: Story | null = storyFixture('s', {
      author_id: me('guardian').id,
      baby_ids: [SKY.id],
    })
    let getsAfterDelete = 0
    const { user, router, queryClient } = setup({
      extra: {
        'GET /api/stories/s': () => {
          if (current) return json(200, current)
          getsAfterDelete += 1
          return apiError(404, 'story.notFound')
        },
        'PATCH /api/stories/s': async (req) => {
          const patch = (await req.json()) as { body: string }
          current = current && { ...current, body: patch.body }
          return json(200, current)
        },
        'DELETE /api/stories/s': () => {
          current = null
          return json(204, null)
        },
      },
    })
    await screen.findByRole('button', { name: ko.stories.menu })
    // 홈에서 들어온 기록.
    await router.navigate({ to: '/' })
    await router.navigate({ to: '/stories/$id', params: { id: 's' } })

    await user.click(
      await screen.findByRole('button', { name: ko.stories.menu }),
    )
    await user.click(
      await screen.findByRole('menuitem', { name: ko.stories.edit }),
    )
    const body = await screen.findByRole('textbox', { name: ko.stories.body })
    await user.clear(body)
    await user.type(body, '고친 이야기')
    await user.click(screen.getByRole('button', { name: ko.common.save }))
    expect(await screen.findByText('고친 이야기')).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/stories/s')

    await user.click(screen.getByRole('button', { name: ko.stories.menu }))
    await user.click(
      await screen.findByRole('menuitem', { name: ko.stories.delete }),
    )
    const dialog = await screen.findByRole('dialog', {
      name: ko.stories.deleteTitle,
    })
    // 캐시 제거 시점의 화면. 상세가 남아 있으면 다시 받아 404 깜박임.
    const removedAt: string[] = []
    const remove = queryClient.removeQueries.bind(queryClient)
    vi.spyOn(queryClient, 'removeQueries').mockImplementation((filters) => {
      removedAt.push(router.state.resolvedLocation?.pathname ?? '')
      remove(filters)
    })
    await user.click(
      within(dialog).getByRole('button', { name: ko.stories.delete }),
    )
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/')
    })
    await waitFor(() => {
      expect(removedAt).toEqual(['/'])
    })
    expect(screen.queryByText('고친 이야기')).toBeNull()
    expect(
      screen.queryByRole('dialog', { name: ko.stories.deleteTitle }),
    ).toBeNull()
    // 떠나기 전 캐시를 지우면 남은 화면이 다시 받아 404(찾을 수 없음 깜박임).
    await new Promise((r) => setTimeout(r, 50))
    expect(getsAfterDelete).toBe(0)
    expect(screen.queryByText(ko.errors.story.notFound)).toBeNull()
  })

  // 다른 가족이 지운 이야기. 남은 캐시 대신 찾을 수 없음.
  it('deleted_elsewhere_shows_not_found', async () => {
    let gone = false
    const { queryClient } = setup({
      extra: {
        'GET /api/stories/s': () =>
          gone
            ? apiError(404, 'story.notFound')
            : json(200, storyFixture('s', { author_id: me('guardian').id })),
      },
    })
    expect(await screen.findByText(storyFixture('s').body)).toBeInTheDocument()
    gone = true
    await queryClient.invalidateQueries({ queryKey: storyKey('s') })
    expect(
      await screen.findByText(ko.errors.story.notFound),
    ).toBeInTheDocument()
    expect(screen.queryByText(storyFixture('s').body)).toBeNull()
    expect(screen.queryByRole('button', { name: ko.stories.menu })).toBeNull()
  })

  it('not_found_shows_message', async () => {
    setup({
      extra: { 'GET /api/stories/s': () => apiError(404, 'story.notFound') },
    })
    expect(
      await screen.findByText(ko.errors.story.notFound),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: ko.day.home })).toBeInTheDocument()
  })
})
