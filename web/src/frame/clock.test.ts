import { afterEach, describe, expect, it, vi } from 'vitest'
import { isNight, ServerClock } from './clock'

describe('isNight', () => {
  it('wraps_midnight', () => {
    const at = (h: number, m: number) => isNight(h * 60 + m, '22:00', '07:00')
    expect(at(21, 59)).toBe(false)
    expect(at(22, 0)).toBe(true)
    expect(at(0, 0)).toBe(true)
    expect(at(6, 59)).toBe(true)
    expect(at(7, 0)).toBe(false)
  })

  it('same_day_range', () => {
    expect(isNight(12 * 60 + 59, '13:00', '15:00')).toBe(false)
    expect(isNight(13 * 60, '13:00', '15:00')).toBe(true)
    expect(isNight(14 * 60 + 59, '13:00', '15:00')).toBe(true)
    expect(isNight(15 * 60, '13:00', '15:00')).toBe(false)
  })

  it('equal_start_and_end_is_never_night', () => {
    expect(isNight(0, '08:00', '08:00')).toBe(false)
    expect(isNight(8 * 60, '08:00', '08:00')).toBe(false)
  })
})

describe('ServerClock', () => {
  afterEach(() => vi.restoreAllMocks())

  it('applies_offset_to_local_date_and_minutes', () => {
    const clock = new ServerClock()
    clock.sync('2026-12-19T15:30:00Z', 540)
    expect(clock.localDate()).toBe('2026-12-20')
    expect(clock.localMinutes()).toBe(30)
  })

  it('advances_by_performance_now_not_device_clock', () => {
    let perf = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => perf)
    const clock = new ServerClock()
    clock.sync('2026-12-19T14:59:00Z', 540)
    expect(clock.localDate()).toBe('2026-12-19')
    // 기기 시각을 크게 바꿔도 무영향
    vi.spyOn(Date, 'now').mockReturnValue(0)
    perf += 61_000
    expect(clock.localDate()).toBe('2026-12-20')
    expect(clock.localMinutes()).toBe(0)
    expect(clock.now()).toBe(Date.parse('2026-12-19T15:00:01Z'))
  })

  it('knows_when_the_minute_turns', () => {
    vi.spyOn(performance, 'now').mockReturnValue(1000)
    const clock = new ServerClock()
    clock.sync('2026-12-19T14:59:48.500Z', 330)
    expect(clock.msToNextMinute()).toBe(11_500)
    clock.sync('2026-12-19T15:00:00Z', 330)
    expect(clock.msToNextMinute()).toBe(60_000)
  })
})
