import { onlineManager, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { json, mockFetch } from '@/test/fetch'
import { assetFixture, assetSummaryFixture } from '@/test/fixtures'
import { createTestQueryClient } from '@/test/query'
import { useProcessingPoll } from '@/timeline/useTimeline'
import { useAsset } from './useAsset'

afterEach(() => {
  onlineManager.setOnline(true)
  vi.useRealTimers()
})

const item = assetSummaryFixture('a', { status: 'processing' })

// 오프라인이면 서비스 워커의 저장본이 계속 '처리 중'. 재연결 때 다시 시작.
describe('processing_poll_stops_offline', () => {
  it.each([
    ['viewer', () => void useAsset('a')],
    [
      'tile',
      () => {
        useProcessingPoll(item, true)
      },
    ],
  ])('%s', async (_, hook) => {
    vi.useFakeTimers()
    let calls = 0
    mockFetch({
      'GET /api/assets/a': () => {
        calls += 1
        return json(200, assetFixture('a', { status: 'processing' }))
      },
    })
    const qc = createTestQueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    )
    const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

    renderHook(hook, { wrapper })
    await advance(5500)
    expect(calls).toBe(2)

    // 이미 예약된 한 번까지만.
    onlineManager.setOnline(false)
    await advance(60_000)
    expect(calls).toBeLessThanOrEqual(3)

    const before = calls
    onlineManager.setOnline(true)
    await advance(5500)
    expect(calls).toBeGreaterThanOrEqual(before + 2)
  })
})
