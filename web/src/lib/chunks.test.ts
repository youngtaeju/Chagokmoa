import { describe, expect, it, vi } from 'vitest'
import { sendInChunks } from './chunks'

const range = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, i) => `p${String(from + i)}`)

describe('sendInChunks', () => {
  it('sends_in_order_one_at_a_time', async () => {
    const log: string[] = []
    const onSent = vi.fn()
    const results = await sendInChunks(
      range(0, 1001),
      async (chunk) => {
        log.push(`start ${String(chunk.length)}`)
        await Promise.resolve()
        log.push(`end ${String(chunk.length)}`)
        return chunk[0]
      },
      onSent,
    )
    expect(results).toEqual(['p0', 'p500', 'p1000'])
    expect(log).toEqual([
      'start 500',
      'end 500',
      'start 500',
      'end 500',
      'start 1',
      'end 1',
    ])
    expect(onSent.mock.calls).toEqual([[range(0, 1001)]])
  })

  it('failure_stops_and_reports_sent', async () => {
    const send = vi
      .fn<(chunk: string[]) => Promise<void>>()
      .mockResolvedValueOnce()
      .mockRejectedValueOnce(new Error('실패'))
    const onSent = vi.fn()
    await expect(sendInChunks(range(0, 1001), send, onSent)).rejects.toThrow(
      '실패',
    )
    expect(send).toHaveBeenCalledTimes(2)
    expect(onSent.mock.calls).toEqual([[range(0, 500)]])
  })

  it('first_failure_reports_nothing', async () => {
    const onSent = vi.fn()
    await expect(
      sendInChunks(['a'], () => Promise.reject(new Error('실패')), onSent),
    ).rejects.toThrow('실패')
    expect(onSent).not.toHaveBeenCalled()
  })
})
