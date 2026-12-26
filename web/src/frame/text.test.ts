import { describe, expect, it } from 'vitest'
import type { FramePhoto } from '@/api/types'
import { clockLines, frameText, infoLines } from './text'

function photo(over: Partial<FramePhoto> = {}): FramePhoto {
  return {
    id: 'x',
    width: 400,
    height: 300,
    babies: [{ name: '하온', birth_date: '2026-01-01' }],
    caption: null,
    dominant_color: null,
    local_date: '2026-12-19',
    memory: null,
    scene: 'x',
    blurhash: null,
    clip: null,
    fresh: false,
    ...over,
  }
}
const age = (birth: string, date: string, locale: string) =>
  infoLines(
    photo({
      babies: [{ name: '하온', birth_date: birth }],
      local_date: date,
    }),
    locale,
  ).people[0]?.age

describe('infoLines people', () => {
  it('age_at_photo_date_ko', () => {
    expect(age('2026-05-19', '2026-12-19', 'ko')).toBe('7개월')
    expect(age('2026-05-10', '2026-12-19', 'ko')).toBe('7개월')
    expect(age('2025-09-19', '2026-12-19', 'ko')).toBe('1살 3개월')
    expect(age('2025-12-19', '2026-12-19', 'ko')).toBe('1살')
    expect(age('2024-12-19', '2026-12-19', 'ko')).toBe('2살')
    expect(age('2026-11-05', '2026-12-19', 'ko')).toBe('D+45')
  })

  it('age_at_photo_date_en', () => {
    expect(age('2026-05-19', '2026-12-19', 'en')).toBe('7 months')
    expect(age('2025-09-19', '2026-12-19', 'en')).toBe('1 yr 3 mo')
    expect(age('2025-12-19', '2026-12-19', 'en')).toBe('1 yr')
    expect(age('2024-12-19', '2026-12-19', 'en')).toBe('2 yrs')
    expect(age('2026-11-05', '2026-12-19', 'en')).toBe('day 45')
  })

  it('no_age_before_birth', () => {
    expect(age('2027-01-01', '2026-12-19', 'ko')).toBe('')
  })

  it('one_entry_per_baby', () => {
    const two = photo({
      babies: [
        { name: '하온', birth_date: '2026-05-19' },
        { name: '하린', birth_date: '2025-12-19' },
      ],
    })
    expect(infoLines(two, 'ko').people).toEqual([
      { name: '하온', age: '7개월' },
      { name: '하린', age: '1살' },
    ])
    expect(infoLines(photo({ babies: [] }), 'ko').people).toEqual([])
  })
})

describe('clockLines', () => {
  it('date_with_weekday_and_24_hour_time', () => {
    expect(clockLines('2026-12-20', 14 * 60 + 5, 'ko')).toEqual({
      date: '12월 20일 일요일',
      time: '14:05',
    })
    expect(clockLines('2026-12-20', 14 * 60 + 5, 'en')).toEqual({
      date: 'Sunday, Dec 20',
      time: '14:05',
    })
  })

  it('pads_hours_and_minutes', () => {
    expect(clockLines('2027-01-02', 0, 'ko')).toEqual({
      date: '1월 2일 토요일',
      time: '00:00',
    })
    expect(clockLines('2027-01-02', 7 * 60 + 9, 'en').time).toBe('07:09')
  })
})

describe('infoLines memory', () => {
  it('memory_ko', () => {
    const m = (kind: 'years' | 'months', n: number) =>
      infoLines(photo({ memory: { kind, n } }), 'ko').memory
    expect(m('years', 1)).toBe('1년 전 오늘')
    expect(m('months', 3)).toBe('3개월 전 오늘')
    expect(infoLines(photo(), 'ko').memory).toBe('')
  })

  it('memory_en_plural', () => {
    const m = (kind: 'years' | 'months', n: number) =>
      infoLines(photo({ memory: { kind, n } }), 'en').memory
    expect(m('years', 1)).toBe('1 year ago today')
    expect(m('years', 2)).toBe('2 years ago today')
    expect(m('months', 1)).toBe('1 month ago today')
    expect(m('months', 3)).toBe('3 months ago today')
  })
})

describe('frameText', () => {
  it('unknown_locale_falls_back_to_en', () => {
    expect(frameText('fr')).toBe(frameText('en'))
    expect(frameText('ko-KR')).toBe(frameText('ko'))
    expect(frameText('ko')).not.toBe(frameText('en'))
  })
})
