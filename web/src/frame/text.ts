import type { FramePhoto } from '@/api/types'
import { type Age, ageAt } from '@/lib/age'

type FrameStrings = {
  date: (year: number, month: number, day: number) => string
  age: (age: Age) => string
  memory: (kind: 'years' | 'months', n: number) => string
}

const MONTHS_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

const ko: FrameStrings = {
  date: (y, m, d) => `${String(y)}년 ${String(m)}월 ${String(d)}일`,
  age: (age) => {
    switch (age.kind) {
      case 'days':
        return `D+${String(age.days)}`
      case 'monthsDays':
        return `${String(age.months)}개월`
      case 'yearsMonths':
        return age.months === 0
          ? `${String(age.years)}살`
          : `${String(age.years)}살 ${String(age.months)}개월`
    }
  },
  memory: (kind, n) =>
    `${String(n)}${kind === 'years' ? '년' : '개월'} 전 오늘`,
}

function plural(n: number, unit: string): string {
  return `${String(n)} ${unit}${n === 1 ? '' : 's'}`
}

const en: FrameStrings = {
  date: (y, m, d) => `${MONTHS_EN[m - 1] ?? ''} ${String(d)}, ${String(y)}`,
  age: (age) => {
    switch (age.kind) {
      case 'days':
        return `day ${String(age.days)}`
      case 'monthsDays':
        return plural(age.months, 'month')
      case 'yearsMonths':
        return age.months === 0
          ? plural(age.years, 'yr')
          : `${plural(age.years, 'yr')} ${String(age.months)} mo`
    }
  },
  memory: (kind, n) =>
    `${plural(n, kind === 'years' ? 'year' : 'month')} ago today`,
}

export function frameText(locale: string): FrameStrings {
  return locale.startsWith('ko') ? ko : en
}

export type InfoLines = {
  date: string
  people: string
  caption: string
  memory: string
}

// 없는 값은 빈 문자열. 날짜는 local_date 문자열만으로 계산(기기 시간대 무관).
export function infoLines(photo: FramePhoto, locale: string): InfoLines {
  const t = frameText(locale)
  const [y = 0, m = 0, d = 0] = photo.local_date.split('-').map(Number)
  const people = photo.babies
    .map((b) => {
      const age = ageAt(b.birth_date, photo.local_date)
      return age ? `${b.name} ${t.age(age)}` : b.name
    })
    .join(', ')
  return {
    date: t.date(y, m, d),
    people,
    caption: photo.caption ?? '',
    memory: photo.memory ? t.memory(photo.memory.kind, photo.memory.n) : '',
  }
}
