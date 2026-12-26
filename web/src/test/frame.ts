import { vi } from 'vitest'
import type { FramePhoto, FrameSettings, FrameState } from '@/api/types'
import { json } from './fetch'

export function framePhoto(
  id: string,
  over: Partial<FramePhoto> = {},
): FramePhoto {
  return {
    id,
    width: 400,
    height: 300,
    babies: [],
    caption: null,
    dominant_color: null,
    local_date: '2026-12-19',
    memory: null,
    scene: id,
    blurhash: null,
    clip: null,
    fresh: false,
    ...over,
  }
}

export function photoList(prefix: string, count: number): FramePhoto[] {
  return Array.from({ length: count }, (_, i) =>
    framePhoto(`${prefix}${String(i + 1)}`),
  )
}

export function frameSettings(
  over: Partial<FrameSettings> = {},
): FrameSettings {
  return {
    album_id: null,
    baby_ids: [],
    interval_seconds: 30,
    night_enabled: false,
    night_end: '07:00',
    night_start: '22:00',
    scope: 'all',
    show_info: true,
    blur_fill: true,
    show_videos: false,
    ...over,
  }
}

// 한국 시간 2026-12-19 12:00 이 기본.
export function activeState(
  settings: Partial<FrameSettings> = {},
  serverNow = '2026-12-19T03:00:00Z',
): FrameState {
  return {
    status: 'active',
    name: '할머니 댁',
    locale: 'ko',
    server_now: serverNow,
    utc_offset_minutes: 540,
    settings: frameSettings(settings),
    version: __APP_VERSION__,
  }
}

export const notConnected = () => json(401, { error: 'frame.notConnected' })

type Decode = (src: string) => Promise<void>

// jsdom 은 decode 미구현. 사진별 성공, 실패, 지연 지정.
export function mockDecode(): { set: (fn: Decode) => void; calls: string[] } {
  let decode: Decode = () => Promise.resolve()
  const calls: string[] = []
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    value(this: HTMLImageElement) {
      const src = this.getAttribute('src') ?? ''
      calls.push(src)
      return decode(src)
    },
  })
  return { set: (fn) => (decode = fn), calls }
}

type VideoPlan = 'ready' | 'error' | 'stall' | 'blocked'

// jsdom 은 영상 미구현. 주소별 결과 지정, 재생과 멈춤 기록.
// blocked 는 받기는 되지만 재생 거절.
export function mockVideo() {
  let plan: (src: string) => VideoPlan = () => 'ready'
  const opened: string[] = []
  const playing = new Set<HTMLMediaElement>()
  const proto = HTMLMediaElement.prototype
  const src = (el: HTMLMediaElement) => el.getAttribute('src') ?? ''
  const load = vi.spyOn(proto, 'load').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    playing.delete(this)
    const url = src(this)
    if (url === '') return
    opened.push(url)
    const result = plan(url)
    if (result === 'stall') return
    void Promise.resolve().then(() => {
      if (src(this) !== url) return
      this.dispatchEvent(
        new Event(result === 'error' ? 'error' : 'canplaythrough'),
      )
    })
  })
  const play = vi.spyOn(proto, 'play').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    if (plan(src(this)) === 'blocked') return Promise.reject(new Error())
    playing.add(this)
    return Promise.resolve()
  })
  const pause = vi.spyOn(proto, 'pause').mockImplementation(function (
    this: HTMLMediaElement,
  ) {
    playing.delete(this)
  })
  return {
    set: (fn: typeof plan) => (plan = fn),
    opened,
    playing,
    fire: (type: 'ended' | 'error') => {
      for (const el of [...playing]) {
        playing.delete(el)
        el.dispatchEvent(new Event(type))
      }
    },
    restore: () => {
      for (const spy of [load, play, pause]) spy.mockRestore()
    },
  }
}

// 걸린 타이머의 지연 기록. 가짜 타이머를 켠 뒤 호출, 끄기 전에 restore.
// 0 이나 음수 지연은 브라우저처럼 4ms 로 걸어, 쉼 없는 반복이 요청 수로도 드러남.
export function watchTimers(): { delays: number[]; restore: () => void } {
  const delays: number[] = []
  const fake = globalThis.setTimeout
  const spy = vi
    .spyOn(globalThis, 'setTimeout')
    .mockImplementation((fn, ms, ...args) => {
      delays.push(ms ?? 0)
      return fake(fn, Math.max(4, ms ?? 0), ...args)
    })
  return {
    delays,
    restore: () => {
      spy.mockRestore()
    },
  }
}

// 화면에 보이는 층의 사진 id. 칸 순서대로.
export function shownIds(root: ParentNode): string[] {
  return [
    ...root.querySelectorAll<HTMLImageElement>(
      '.layer.top .cell:not([hidden]) img',
    ),
  ].map((img) => img.getAttribute('src')?.split('/').at(-2) ?? '')
}

export const flush = () => vi.advanceTimersByTimeAsync(0)
