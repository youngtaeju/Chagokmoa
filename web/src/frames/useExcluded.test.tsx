import { QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Asset } from '@/api/types'
import { Toaster } from '@/components/ui/sonner'
import { initI18n } from '@/i18n'
import ko from '@/locales/ko.json'
import { json, mockFetch } from '@/test/fetch'
import { apiError, assetFixture, assetSummaryFixture } from '@/test/fixtures'
import { createTestQueryClient } from '@/test/query'
import { assetKey, timelineKey } from '@/timeline/useTimeline'
import { useExclude, useExcludedPhotos, useInclude } from './useExcluded'

beforeEach(() => {
  initI18n('ko')
})

afterEach(() => {
  toast.dismiss()
  cleanup()
  vi.restoreAllMocks()
})

const range = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => `p${String(from + i)}`)

// respond: 몇 번째 요청(1부터)인지에 따른 응답. 없으면 성공.
function setup(
  respond: (nth: number) => Response | undefined = () => undefined,
) {
  const sent: string[][] = []
  const lists = { count: 0 }
  const receive = async (req: Request, ok: () => Response) => {
    sent.push(((await req.json()) as { asset_ids: string[] }).asset_ids)
    return respond(sent.length) ?? ok()
  }
  mockFetch({
    'GET /api/frames/excluded': () => {
      lists.count++
      return json(200, { items: [], next_cursor: null })
    },
    'POST /api/frames/excluded': (req) =>
      receive(req, () => json(200, { similar_ids: [] })),
    'POST /api/frames/excluded/remove': (req) =>
      receive(req, () => json(204, null)),
  })
  const qc = createTestQueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      {children}
      <Toaster />
    </QueryClientProvider>
  )
  const { result } = renderHook(
    () => {
      useExcludedPhotos()
      return { exclude: useExclude(), include: useInclude() }
    },
    { wrapper },
  )
  const cacheAssets = (ids: string[], frame_excluded: boolean) => {
    for (const id of ids)
      qc.setQueryData(assetKey(id), assetFixture(id, { frame_excluded }))
  }
  const isExcluded = (id: string) =>
    qc.getQueryData<Asset>(assetKey(id))?.frame_excluded
  return { qc, result, sent, lists, cacheAssets, isExcluded }
}

function toasts() {
  return [...document.querySelectorAll('[data-sonner-toast]')]
}

describe('useExcluded', () => {
  it('exclude_splits_requests', async () => {
    const { result, sent, cacheAssets, isExcluded } = setup()
    const ids = range(0, 1001)
    cacheAssets(['p0', 'p500', 'p1000'], false)
    act(() => {
      result.current.exclude.mutate({ ids })
    })
    expect(await screen.findByText(ko.frames.excluded)).toBeInTheDocument()
    expect(sent).toEqual([range(0, 500), range(500, 1000), range(1000, 1001)])
    expect(toasts()).toHaveLength(1)
    expect(['p0', 'p500', 'p1000'].map(isExcluded)).toEqual([true, true, true])
  })

  it('exact_limit_is_one_request', async () => {
    const { result, sent } = setup()
    act(() => {
      result.current.exclude.mutate({ ids: range(0, 500) })
    })
    expect(await screen.findByText(ko.frames.excluded)).toBeInTheDocument()
    expect(sent).toEqual([range(0, 500)])
  })

  // 요청별 비슷한 사진 합치기. 겹친 사진과 이번에 함께 고른 사진은 뺌.
  it('merges_similar_and_splits_them_too', async () => {
    const similar = [
      // p700: 두 번째 요청에서 제외할 사진.
      ['p700', ...range(2000, 2400)],
      range(2300, 2601),
    ]
    const { result, sent } = setup((nth) => {
      const ids = similar[nth - 1]
      return ids && json(200, { similar_ids: ids })
    })
    act(() => {
      result.current.exclude.mutate({ ids: range(0, 800) })
    })
    // sonner 의 pointerdown 이 jsdom 미구현 setPointerCapture 호출. click 만 발생.
    fireEvent.click(
      await screen.findByRole('button', { name: '비슷한 사진 601장도 제외' }),
    )
    expect(
      await screen.findByText('비슷한 사진 601장도 액자에서 제외했어요'),
    ).toBeInTheDocument()
    expect(sent.slice(2)).toEqual([range(2000, 2500), range(2500, 2601)])
  })

  it('exclude_failure_stops_and_applies_sent', async () => {
    const { result, sent, lists, cacheAssets, isExcluded } = setup((nth) =>
      nth === 2 ? apiError(404, 'asset.notFound') : undefined,
    )
    cacheAssets(['p0', 'p500', 'p1000'], false)
    await waitFor(() => {
      expect(lists.count).toBe(1)
    })
    act(() => {
      result.current.exclude.mutate({ ids: range(0, 1001) })
    })
    expect(
      await screen.findByText(ko.errors.asset.notFound),
    ).toBeInTheDocument()
    expect(sent).toEqual([range(0, 500), range(500, 1000)])
    expect(toasts()).toHaveLength(1)
    expect(['p0', 'p500', 'p1000'].map(isExcluded)).toEqual([
      true,
      false,
      false,
    ])
    await waitFor(() => {
      expect(lists.count).toBe(2)
    })
  })

  it('include_splits_requests', async () => {
    const { result, sent } = setup()
    act(() => {
      result.current.include.mutate(range(0, 1001))
    })
    expect(await screen.findByText(ko.frames.included)).toBeInTheDocument()
    expect(sent).toEqual([range(0, 500), range(500, 1000), range(1000, 1001)])
    expect(toasts()).toHaveLength(1)
  })

  it('include_failure_stops_and_applies_sent', async () => {
    const { result, sent, lists, cacheAssets, isExcluded } = setup((nth) =>
      nth === 2 ? apiError(400, 'request.invalidBody') : undefined,
    )
    cacheAssets(['p0', 'p500'], true)
    await waitFor(() => {
      expect(lists.count).toBe(1)
    })
    act(() => {
      result.current.include.mutate(range(0, 1001))
    })
    expect(
      await screen.findByText(ko.errors.request.invalidBody),
    ).toBeInTheDocument()
    expect(sent).toEqual([range(0, 500), range(500, 1000)])
    expect(['p0', 'p500'].map(isExcluded)).toEqual([false, true])
    await waitFor(() => {
      expect(lists.count).toBe(2)
    })
  })

  // 고르기 후보만 비움. 타임라인과 영상 목록은 받은 그대로.
  it.each(['exclude', 'include'] as const)(
    '%s_resets_only_candidates',
    async (action) => {
      const { qc, result } = setup()
      const page = {
        pages: [{ items: [assetSummaryFixture('p0')], next_cursor: null }],
        pageParams: [undefined],
      }
      const candidates = timelineKey(undefined, {
        kind: 'photo',
        frameExcluded: false,
      })
      const others = [timelineKey(), timelineKey(undefined, { kind: 'video' })]
      for (const key of [candidates, ...others]) qc.setQueryData(key, page)
      act(() => {
        if (action === 'exclude') result.current.exclude.mutate({ ids: ['p0'] })
        else result.current.include.mutate(['p0'])
      })
      await waitFor(() => {
        expect(qc.getQueryData(candidates)).toBeUndefined()
      })
      for (const key of others) {
        expect(qc.getQueryData(key)).toEqual(page)
        expect(qc.getQueryState(key)?.isInvalidated).toBe(false)
      }
    },
  )
})
