import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Asset } from '@/api/types'
import { Toaster } from '@/components/ui/sonner'
import { initI18n } from '@/i18n'
import ko from '@/locales/ko.json'
import { json, mockFetch } from '@/test/fetch'
import { apiError, assetFixture } from '@/test/fixtures'
import { createTestQueryClient } from '@/test/query'
import { assetKey } from '@/timeline/useTimeline'
import { assetQuery } from '@/viewer/useAsset'
import { ReactionButtons } from './ReactionButtons'
import { useToggleLike } from './useReactions'

beforeEach(() => {
  initI18n('ko')
})

afterEach(() => {
  vi.restoreAllMocks()
})

const noop = () => undefined

describe('ReactionButtons', () => {
  // 보이는 글자가 곧 이름. 0 이면 숫자 없음.
  it('reaction_buttons_named', async () => {
    const onLike = vi.fn()
    const onOpen = vi.fn()
    const { rerender } = render(
      <ReactionButtons
        tone="dark"
        liked
        likeCount={3}
        onLike={onLike}
        comments={{ count: 2, open: false, onOpen }}
      />,
    )
    const user = userEvent.setup()
    const like = screen.getByRole('button', { name: '좋아요 3' })
    const comments = screen.getByRole('button', { name: '댓글 2' })
    for (const button of [like, comments]) {
      expect(button).not.toHaveAttribute('aria-label')
    }
    expect(like).toHaveAttribute('aria-pressed', 'true')
    expect(like.querySelector('svg')).toHaveClass('text-like')
    expect(comments).toHaveAttribute('aria-pressed', 'false')
    await user.click(like)
    await user.click(comments)
    expect(onLike).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenCalledTimes(1)

    rerender(
      <ReactionButtons
        tone="page"
        liked={false}
        likeCount={0}
        onLike={onLike}
        comments={{ count: 0, open: true, onOpen }}
      />,
    )
    expect(screen.getByRole('button', { name: '좋아요' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(
      screen.getByRole('button', { name: '좋아요' }).querySelector('svg'),
    ).not.toHaveClass('text-like')
    expect(screen.getByRole('button', { name: '댓글' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )

    rerender(
      <ReactionButtons tone="page" liked likeCount={1} onLike={onLike} />,
    )
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  // 시트를 여는 댓글 버튼만. 데스크톱 패널은 대화상자가 아님.
  it('comment_button_announces_sheet', () => {
    const comments = { count: 0, open: false, onOpen: noop }
    const base = { liked: false, likeCount: 0, onLike: noop } as const
    const { rerender } = render(
      <ReactionButtons
        tone="dark"
        {...base}
        comments={{ ...comments, sheet: true }}
      />,
    )
    const button = screen.getByRole('button', { name: '댓글' })
    expect(button).toHaveAttribute('aria-haspopup', 'dialog')
    rerender(
      <ReactionButtons
        tone="dark"
        {...base}
        comments={{ ...comments, sheet: false }}
      />,
    )
    expect(button).not.toHaveAttribute('aria-haspopup')
    expect(screen.getByRole('button', { name: '좋아요' })).not.toHaveAttribute(
      'aria-haspopup',
    )
  })

  it('reaction_buttons_named_en', () => {
    initI18n('en')
    render(
      <ReactionButtons
        tone="dark"
        liked={false}
        likeCount={12}
        onLike={noop}
        comments={{ count: 1, open: false, onOpen: noop }}
      />,
    )
    expect(screen.getByRole('button', { name: 'Like 12' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Comments 1' })).toBeVisible()
  })

  it('like_toggles_and_rolls_back', async () => {
    let release = () => {}
    const gate = new Promise<void>((r) => {
      release = r
    })
    mockFetch({
      'PUT /api/assets/a/like': () =>
        gate.then(() => apiError(500, 'internal')),
      'GET /api/assets/a': () =>
        json(200, assetFixture('a', { like_count: 2 })),
    })
    const qc = createTestQueryClient()
    qc.setQueryData<Asset>(assetKey('a'), assetFixture('a', { like_count: 2 }))
    function Bound() {
      const asset = useQuery({ ...assetQuery('a'), staleTime: Infinity }).data
      const like = useToggleLike({ kind: 'asset', id: 'a' })
      if (!asset) return null
      return (
        <ReactionButtons
          tone="dark"
          liked={asset.liked}
          likeCount={asset.like_count}
          onLike={() => {
            like.mutate(!asset.liked)
          }}
        />
      )
    }
    render(
      <QueryClientProvider client={qc}>
        <Bound />
        <Toaster />
      </QueryClientProvider>,
    )
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: '좋아요 2' }))
    // 응답 전 즉시 반영.
    expect(
      await screen.findByRole('button', { name: '좋아요 3' }),
    ).toHaveAttribute('aria-pressed', 'true')

    release()
    expect(await screen.findByText(ko.reactions.saveFailed)).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '좋아요 2' })).toHaveAttribute(
        'aria-pressed',
        'false',
      )
    })
  })

  // 누르려던 버튼이 오프라인으로 바뀌어도 포커스 유지, 동작만 막음. 댓글은 열림.
  it('offline_keeps_focus', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    const onLike = vi.fn()
    const onOpen = vi.fn()
    render(
      <ReactionButtons
        tone="page"
        liked={false}
        likeCount={1}
        onLike={onLike}
        comments={{ count: 0, open: false, onOpen }}
      />,
    )
    const user = userEvent.setup()
    const like = screen.getByRole('button', { name: '좋아요 1' })
    expect(like).toHaveAttribute('aria-disabled', 'false')
    like.focus()

    onLine.mockReturnValue(false)
    act(() => {
      window.dispatchEvent(new Event('offline'))
    })
    expect(like).toHaveFocus()
    expect(like).toHaveAttribute('aria-disabled', 'true')
    expect(like).not.toBeDisabled()
    await user.keyboard('{Enter}')
    await user.click(like)
    expect(onLike).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '댓글' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })
})
