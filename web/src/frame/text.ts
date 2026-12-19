import type { FramePhoto } from '@/api/types'
import { type Age, ageAt } from '@/lib/age'

type FrameStrings = {
  date: (year: number, month: number, day: number) => string
  age: (age: Age) => string
  memory: (kind: 'years' | 'months', n: number) => string
  connecting: string
  waitingLine: string
  pairingTitle: string
  pairingGuide: string
  noPhotos: string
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
  connecting: '연결 중',
  waitingLine: '연결을 기다리는 액자가 많아요\n잠시 뒤 다시 시도할게요',
  pairingTitle: '액자 연결',
  pairingGuide:
    '휴대폰에서 차곡모아를 열고\n설정 → 디지털 액자에서\n이 번호를 입력하세요',
  noPhotos: '아직 보여 드릴 사진이 없어요',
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
  connecting: 'Connecting',
  waitingLine: 'Too many frames are waiting to connect\nTrying again soon',
  pairingTitle: 'Connect this frame',
  pairingGuide:
    'Open Chagokmoa on your phone,\ngo to Settings → Digital frame\nand enter this code',
  noPhotos: 'No photos to show yet',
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

// 추억 사진의 "N년 전 오늘" 이 today(YYYY-MM-DD)에도 맞는지.
export function isMemoryToday(photo: FramePhoto, today: string): boolean {
  if (!photo.memory) return false
  const [y = 0, m = 0, d = 0] = photo.local_date.split('-').map(Number)
  const [ty = 0, tm = 0, td = 0] = today.split('-').map(Number)
  const months = photo.memory.n * (photo.memory.kind === 'years' ? 12 : 1)
  return d === td && (ty - y) * 12 + (tm - m) === months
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
