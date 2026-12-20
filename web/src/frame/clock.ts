const MINUTE_MS = 60_000

// 서버 시각 + performance.now() 경과. 기기 시각 변경에 영향 없음.
export class ServerClock {
  private base = Date.now()
  private at = performance.now()
  private offsetMs = 0

  sync(serverNow: string, offsetMinutes: number): void {
    this.base = Date.parse(serverNow)
    this.at = performance.now()
    this.offsetMs = offsetMinutes * MINUTE_MS
  }

  now(): number {
    return this.base + (performance.now() - this.at)
  }

  // 인스턴스 시간대 달력 날짜 YYYY-MM-DD.
  localDate(): string {
    return new Date(this.now() + this.offsetMs).toISOString().slice(0, 10)
  }

  // 인스턴스 시간대 자정 이후 분.
  localMinutes(): number {
    const d = new Date(this.now() + this.offsetMs)
    return d.getUTCHours() * 60 + d.getUTCMinutes()
  }

  // 시간대 차이는 분 단위라 무관.
  msToNextMinute(): number {
    return MINUTE_MS - (this.now() % MINUTE_MS)
  }
}

function toMinutes(hhmm: string): number {
  const [h = 0, m = 0] = hhmm.split(':').map(Number)
  return h * 60 + m
}

// 시작 포함, 끝 제외, 자정 넘김 지원. 시작과 끝이 같으면 항상 false.
export function isNight(minutes: number, start: string, end: string): boolean {
  const s = toMinutes(start)
  const e = toMinutes(end)
  if (s === e) return false
  return s < e ? minutes >= s && minutes < e : minutes >= s || minutes < e
}
