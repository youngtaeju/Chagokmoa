import type { FramePhoto } from '@/api/types'
import { type Age, ageAt } from '@/lib/age'

type FrameStrings = {
  date: (month: number, day: number, weekday: number) => string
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

const WEEKDAYS_EN = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
]

const WEEKDAYS_KO = '일월화수목금토'

const ko: FrameStrings = {
  date: (m, d, weekday) =>
    `${String(m)}월 ${String(d)}일 ${WEEKDAYS_KO.charAt(weekday)}요일`,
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
  date: (m, d, weekday) =>
    `${WEEKDAYS_EN[weekday] ?? ''}, ${MONTHS_EN[m - 1] ?? ''} ${String(d)}`,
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

// 생일 전에 찍은 사진이면 age 는 빈 문자열.
export type Person = { name: string; age: string }

export type InfoLines = { memory: string; people: Person[] }

// 추억 사진의 "N년 전 오늘" 이 today(YYYY-MM-DD)에도 맞는지.
export function isMemoryToday(photo: FramePhoto, today: string): boolean {
  if (!photo.memory) return false
  const [y = 0, m = 0, d = 0] = photo.local_date.split('-').map(Number)
  const [ty = 0, tm = 0, td = 0] = today.split('-').map(Number)
  const months = photo.memory.n * (photo.memory.kind === 'years' ? 12 : 1)
  return d === td && (ty - y) * 12 + (tm - m) === months
}

// 나이는 촬영일 기준.
export function infoLines(photo: FramePhoto, locale: string): InfoLines {
  const t = frameText(locale)
  return {
    memory: photo.memory ? t.memory(photo.memory.kind, photo.memory.n) : '',
    people: photo.babies.map((b) => {
      const age = ageAt(b.birth_date, photo.local_date)
      return { name: b.name, age: age ? t.age(age) : '' }
    }),
  }
}

// localDate 는 YYYY-MM-DD, minutes 는 자정 이후 분.
export function clockLines(
  localDate: string,
  minutes: number,
  locale: string,
): { date: string; time: string } {
  const day = new Date(localDate)
  const pad = (n: number) => String(n).padStart(2, '0')
  return {
    date: frameText(locale).date(
      day.getUTCMonth() + 1,
      day.getUTCDate(),
      day.getUTCDay(),
    ),
    time: `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`,
  }
}
