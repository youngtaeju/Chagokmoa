import { describe, expect, it } from 'vitest'
import type { FramePhoto } from '@/api/types'
import { frameText, infoLines } from './text'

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
    ...over,
  }
}
const people = (birth: string, date: string, locale: string, name = '하온') =>
  infoLines(
    photo({ babies: [{ name, birth_date: birth }], local_date: date }),
    locale,
  ).people

describe('infoLines people', () => {
  it('ko_formats', () => {
    expect(people('2026-05-19', '2026-12-19', 'ko')).toBe('하온 7개월')
    expect(people('2026-05-10', '2026-12-19', 'ko')).toBe('하온 7개월')
    expect(people('2025-09-19', '2026-12-19', 'ko')).toBe('하온 1살 3개월')
    expect(people('2025-12-19', '2026-12-19', 'ko')).toBe('하온 1살')
    expect(people('2024-12-19', '2026-12-19', 'ko')).toBe('하온 2살')
    expect(people('2026-11-05', '2026-12-19', 'ko')).toBe('하온 D+45')
  })

  it('en_formats', () => {
    expect(people('2026-05-19', '2026-12-19', 'en', 'Haon')).toBe(
      'Haon 7 months',
    )
    expect(people('2025-09-19', '2026-12-19', 'en', 'Haon')).toBe(
      'Haon 1 yr 3 mo',
    )
    expect(people('2025-12-19', '2026-12-19', 'en', 'Haon')).toBe('Haon 1 yr')
    expect(people('2024-12-19', '2026-12-19', 'en', 'Haon')).toBe('Haon 2 yrs')
    expect(people('2026-11-05', '2026-12-19', 'en', 'Haon')).toBe('Haon day 45')
  })

  it('name_only_before_birth', () => {
    expect(people('2027-01-01', '2026-12-19', 'ko')).toBe('하온')
  })

  it('joins_several_babies_and_empty_without_any', () => {
    const two = infoLines(
      photo({
        babies: [
          { name: '하온', birth_date: '2026-05-19' },
          { name: '하린', birth_date: '2025-12-19' },
        ],
      }),
      'ko',
    )
    expect(two.people).toBe('하온 7개월, 하린 1살')
    expect(infoLines(photo({ babies: [] }), 'ko').people).toBe('')
  })
})

describe('infoLines date, caption, memory', () => {
  it('date_ignores_device_timezone', () => {
    expect(infoLines(photo(), 'ko').date).toBe('2026년 12월 19일')
    expect(infoLines(photo(), 'en').date).toBe('Dec 19, 2026')
    expect(infoLines(photo({ local_date: '2026-01-05' }), 'en').date).toBe(
      'Jan 5, 2026',
    )
  })

  it('caption_empty_string_when_null', () => {
    expect(infoLines(photo(), 'ko').caption).toBe('')
    expect(infoLines(photo({ caption: '첫 나들이' }), 'ko').caption).toBe(
      '첫 나들이',
    )
  })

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
