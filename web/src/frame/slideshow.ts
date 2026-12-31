import { decode } from 'blurhash'
import type { FramePhoto, FramePhotos, FrameSettings } from '@/api/types'
import {
  Backoff,
  clipUrl,
  field,
  getPhotos,
  imageUrl,
  NotConnected,
  Unavailable,
} from './api'
import { Clip } from './clip'
import { isNight, type ServerClock } from './clock'
import { fitFor } from './fit'
import { toSlides } from './layout'
import type { FrameStore } from './store'
import {
  clockLines,
  frameText,
  infoLines,
  isMemoryToday,
  type Person,
} from './text'

// frame.css 의 전환 시간과 같은 값.
const FADE_MS = 800
// 넘김 타이머의 최소 지연. 전환이 끝난 뒤, 쉼 없는 반복 방지.
const MIN_DELAY_MS = 1000
// 응답이 오다 멈춘 사진이 슬라이드쇼를 세우지 않게.
const IMAGE_TIMEOUT_MS = 30_000
// 이보다 일찍 끝난 영상은 다시 재생.
const MIN_CLIP_MS = 10_000
// 재생이 멈춘 영상이 슬라이드쇼를 세우지 않게. 가장 긴 영상(30초)보다 넉넉히.
const MAX_CLIP_MS = 40_000
const MAX_FAILURES = 5
const MAX_HISTORY = 20
const MAX_QUEUE = 100
// 끊겼을 때 되풀이할 사진 수. 묶음 두 개.
const MAX_SEEN = 60
const REFILL_AT = 3
const EMPTY_RETRY_MS = 60_000
const BATCH = 30
// 5분 간격에서 30장이면 새 사진이 2시간 넘게 안 나옴.
const SLOW_INTERVAL_S = 300
const SLOW_BATCH = 10
// 흐린 여백 캔버스 한 변. CSS 로 칸 전체에 늘림.
const BLUR_SIZE = 32

type Timer = ReturnType<typeof setTimeout> | undefined

type Options = {
  clock: ServerClock
  store: FrameStore
  settings: FrameSettings
  locale: string
  // 이 시각(performance.now() 기준)까지는 밤에도 사진 표시.
  previewUntil: number
  // 사진 요청이 연결 없음으로 거절됨. 상태 조회를 앞당길 신호.
  onNotConnected: () => void
}

function scopeKey(s: FrameSettings): string {
  return JSON.stringify([s.scope, s.album_id, s.baby_ids, s.show_videos])
}

function without(photos: FramePhoto[], gone: FramePhoto[]): FramePhoto[] {
  const ids = new Set(gone.map((p) => p.id))
  return photos.filter((p) => !ids.has(p.id))
}

// 화면에 그릴 때 없으면 멈추는 값만 확인.
function isPhoto(item: unknown): item is FramePhoto {
  const babies = field(item, 'babies')
  return (
    typeof field(item, 'id') === 'string' &&
    typeof field(item, 'local_date') === 'string' &&
    Array.isArray(babies) &&
    babies.every((b) => typeof field(b, 'birth_date') === 'string')
  )
}

// 저장해 둔 안 나온 사진. 범위가 다르거나 깨진 값은 빈 목록.
function parseUnseen(saved: string | null, scope: string): FramePhoto[] {
  if (saved === null) return []
  try {
    const body: unknown = JSON.parse(saved)
    const items = field(body, 'items')
    if (field(body, 'scope') !== scope || !Array.isArray(items)) return []
    return items.filter(isPhoto)
  } catch {
    return []
  }
}

// 사진 대표 색을 어둡게. #rrggbb 가 아니면 빈 값(CSS 기본 검정).
function backdrop(color: string | null): string {
  if (color === null || !/^#[0-9a-f]{6}$/i.test(color)) return ''
  const channel = (at: number) =>
    String(Math.round(parseInt(color.slice(at, at + 2), 16) / 4))
  return `rgb(${channel(1)}, ${channel(3)}, ${channel(5)})`
}

function child(parent: HTMLElement, className: string): HTMLElement {
  const el = document.createElement('div')
  el.className = className
  parent.append(el)
  return el
}

// 이름이 길면 이름만 말줄임. 나이는 별도 요소.
function personLine({ name, age }: Person): HTMLElement {
  const line = document.createElement('div')
  line.className = 'person'
  child(line, 'name').textContent = name
  if (age !== '') {
    line.append(' ')
    child(line, 'age').textContent = age
  }
  return line
}

// 사진 한 칸. 사진이 바뀌어도 칸은 그대로. 영상은 포스터 사진 위에 겹쳐 재생.
class Cell {
  private readonly el: HTMLElement
  private readonly backdrop = document.createElement('canvas')
  private readonly shade: HTMLElement
  private readonly img = document.createElement('img')
  private photo: FramePhoto | null = null
  // 캔버스에 그려 둔 blurhash. 크기만 바뀔 때 다시 풀지 않게.
  private drawn: string | null = null
  private readonly memory: HTMLElement
  private readonly people: HTMLElement
  private readonly onEnd: (cell: Cell, failed: boolean) => void
  private clip: Clip | null = null

  constructor(
    layer: HTMLElement,
    onEnd: (cell: Cell, failed: boolean) => void,
  ) {
    this.onEnd = onEnd
    this.el = child(layer, 'cell')
    this.backdrop.className = 'backdrop'
    this.backdrop.width = BLUR_SIZE
    this.backdrop.height = BLUR_SIZE
    this.backdrop.hidden = true
    this.el.append(this.backdrop)
    this.shade = child(this.el, 'shade')
    this.shade.hidden = true
    this.img.alt = ''
    this.el.append(this.img)
    const info = child(this.el, 'info')
    this.memory = child(info, 'memory')
    this.people = child(info, 'people')
  }

  // 디코드까지 끝나면 true. 영상은 재생 준비까지 기다리고, 안 되면 포스터만.
  load(photo: FramePhoto, locale: string, today: string): Promise<boolean> {
    this.closeClip()
    this.photo = photo
    this.el.hidden = false
    this.el.style.backgroundColor = backdrop(photo.dominant_color)
    const text = infoLines(photo, locale)
    this.memory.textContent = text.memory
    this.people.replaceChildren(...text.people.map(personLine))
    this.dropOldMemory(today)
    this.img.src = imageUrl(photo.id)
    const image = this.img.decode().then(
      () => true,
      () => false,
    )
    return photo.clip
      ? this.loadClip(clipUrl(photo.id, photo.clip), image)
      : image
  }

  private async loadClip(
    url: string,
    image: Promise<boolean>,
  ): Promise<boolean> {
    const clip = new Clip(url, (failed) => {
      this.onEnd(this, failed)
    })
    this.clip = clip
    this.img.after(clip.el)
    const [shown, ready] = await Promise.all([image, clip.ready])
    // 그 사이 다른 사진이 들어왔으면 이미 닫힌 영상.
    if (this.clip === clip) {
      if (ready) this.img.hidden = true
      else this.closeClip()
    }
    return shown
  }

  get hasClip(): boolean {
    return this.clip !== null
  }

  play(): void {
    this.clip?.play()
  }

  pause(): void {
    this.clip?.pause()
  }

  // 영상 자리에 포스터가 다시 보임.
  closeClip(): void {
    this.clip?.close()
    this.clip = null
    this.img.hidden = false
  }

  // 칸의 실제 크기로 채움 방식 결정. 보이는 칸이 정해진 뒤 호출.
  // 전체 표시면 여백에 흐린 사진, 못 쓰면 칸 배경(대표 색).
  fit(blurFill: boolean): void {
    const photo = this.photo
    if (!photo || this.el.hidden) return
    const { width, height } = this.el.getBoundingClientRect()
    // 밤에 숨긴 무대는 크기 0. 다시 보일 때까지 그대로.
    if (width === 0 || height === 0) return
    const fit = fitFor(width, height, photo)
    for (const { style } of this.clip ? [this.img, this.clip.el] : [this.img]) {
      style.setProperty('object-fit', fit.mode)
      if (fit.mode === 'cover')
        style.setProperty('object-position', fit.position)
      else style.removeProperty('object-position')
    }
    const hash = fit.mode === 'contain' && blurFill ? photo.blurhash : null
    const blurred = hash ? this.draw(hash) : false
    this.backdrop.hidden = !blurred
    this.shade.hidden = !blurred
  }

  // 잘못된 해시나 캔버스 없음은 false.
  private draw(hash: string): boolean {
    if (this.drawn === hash) return true
    this.drawn = null
    const ctx = this.backdrop.getContext('2d')
    if (!ctx) return false
    try {
      const image = ctx.createImageData(BLUR_SIZE, BLUR_SIZE)
      image.data.set(decode(hash, BLUR_SIZE, BLUR_SIZE))
      ctx.putImageData(image, 0, 0)
    } catch {
      return false
    }
    this.drawn = hash
    return true
  }

  // 날짜가 바뀐 뒤에는 "N년 전 오늘" 이 아님.
  dropOldMemory(today: string): void {
    if (!this.photo || isMemoryToday(this.photo, today)) return
    this.memory.textContent = ''
  }

  // 받던 사진도 중단.
  clear(): void {
    this.closeClip()
    this.el.hidden = true
    this.img.removeAttribute('src')
  }
}

class Layer {
  readonly el: HTMLElement
  readonly cells: readonly [Cell, Cell]

  constructor(
    parent: HTMLElement,
    onEnd: (cell: Cell, failed: boolean) => void,
  ) {
    this.el = child(parent, 'layer')
    this.cells = [new Cell(this.el, onEnd), new Cell(this.el, onEnd)]
  }

  get hasClip(): boolean {
    return this.cells.some((c) => c.hasClip)
  }

  closeClips(): void {
    for (const cell of this.cells) cell.closeClip()
  }
}

export class Slideshow {
  readonly el = document.createElement('div')
  private readonly opts: Options
  private settings: FrameSettings
  private locale: string

  // 밤에 통째로 숨기는 부분. 시계는 바깥.
  private readonly stage: HTMLElement
  private top: Layer
  private back: Layer
  private readonly notice: HTMLElement
  private readonly clock: HTMLElement
  private readonly clockDate: HTMLElement
  private readonly clockTime: HTMLElement
  private clockTimer: Timer

  // 앞으로 보일 사진. 짝짓기는 꺼낼 때 계산해 화면 방향이 바뀌어도 맞음.
  // 바꿀 때는 setQueue 로.
  private queue: FramePhoto[] = []
  private restored = false
  // 보여 준 사진, 오래된 것부터. 다음 사진을 못 받는 동안 브라우저 캐시로 되풀이.
  private seen: FramePhoto[] = []
  private history: FramePhoto[][] = []
  private current: FramePhoto[] | null = null

  // 진행 중인 전환의 표식. 값이 바뀌었으면 취소된 전환.
  private turn: object | null = null
  private slideTimer: Timer
  private imageTimer: Timer
  // 전환이 끝나 가려진 층의 영상 정리.
  private clipTimer: Timer
  private shownAt = 0
  // 큐의 사진이 안 열리는 상태. probeAt 까지는 보여 준 사진만 되풀이.
  private failing = false
  private probeAt = 0
  private readonly slideRetry = new Backoff(5000, 60_000)
  // 사진 요청의 순번과 마지막으로 성공한 순번(그 뒤 실패하면 0), 사진이 처음 실패했을 때의 순번.
  // 실패한 뒤에 보낸 요청이 성공했는데 또 실패하면 지워진 사진.
  private requested = 0
  private answered = 0
  private readonly failedAt = new WeakMap<FramePhoto, number>()
  // 상태 조회가 실패한 뒤 아직 성공 전.
  private offline = false

  private request: AbortController | null = null
  private batchTimer: Timer
  private readonly batchRetry = new Backoff(5000, 300_000)

  private night = false
  private stopped = false

  // 화면 크기(칸 크기)나 흐린 여백 설정이 바뀌면 보이는 사진 다시 맞춤.
  private readonly refit = (): void => {
    this.fit(this.top)
    this.fit(this.back)
  }

  constructor(opts: Options) {
    this.opts = opts
    this.settings = opts.settings
    this.locale = opts.locale
    this.el.className = 'slideshow'
    this.stage = child(this.el, 'stage')
    const onEnd = (cell: Cell, failed: boolean) => {
      this.onClipEnd(cell, failed)
    }
    this.back = new Layer(this.stage, onEnd)
    this.top = new Layer(this.stage, onEnd)
    this.notice = child(this.stage, 'notice message late')
    this.notice.textContent = frameText(this.locale).connecting
    this.clock = child(this.el, 'clock')
    this.clockDate = child(this.clock, 'clock-date')
    this.clockTime = child(this.clock, 'clock-time')
    this.showInfo()
    this.el.addEventListener('click', (e) => {
      this.onTap(e.clientX >= window.innerWidth / 2)
    })
    window.addEventListener('resize', this.refit)
  }

  start(): void {
    this.tick()
    if (!this.night) void this.advance()
  }

  // 남은 타이머, 요청, 전환 모두 취소. 다시 쓰지 않음.
  stop(): void {
    this.stopped = true
    window.removeEventListener('resize', this.refit)
    clearTimeout(this.clockTimer)
    this.pause()
    this.top.closeClips()
  }

  update(settings: FrameSettings, locale: string): void {
    const before = this.settings
    this.settings = settings
    this.locale = locale
    this.showInfo()
    if (before.blur_fill !== settings.blur_fill) this.refit()
    if (scopeKey(before) !== scopeKey(settings)) {
      this.pause()
      this.forget()
      if (!this.night) void this.advance()
    } else if (
      before.interval_seconds !== settings.interval_seconds &&
      this.current &&
      !this.turn &&
      !this.night
    ) {
      this.schedule()
    }
    this.tick()
    if (this.offline) {
      this.offline = false
      this.resume()
    }
  }

  // 상태 조회가 서버에 닿지 않음.
  unreachable(): void {
    this.offline = true
    this.checkNight()
    this.showClock()
  }

  // 분이 바뀔 때마다 시계와 밤낮 갱신. 서버 시각을 새로 받으면 다시 맞춤.
  private tick(): void {
    this.checkNight()
    this.showClock()
    clearTimeout(this.clockTimer)
    this.clockTimer = setTimeout(
      () => {
        this.tick()
      },
      Math.max(MIN_DELAY_MS, this.opts.clock.msToNextMinute()),
    )
  }

  // 낮에는 안내 문구와 겹치지 않게 사진이 보일 때만.
  private showClock(): void {
    const { clock } = this.opts
    const { date, time } = clockLines(
      clock.localDate(),
      clock.localMinutes(),
      this.locale,
    )
    this.clockDate.textContent = date
    this.clockTime.textContent = time
    this.clock.classList.toggle('night', this.night)
    this.clock.hidden =
      !this.settings.show_info || (!this.night && !this.notice.hidden)
  }

  // 시각에 따라 바뀌는 화면.
  // 밤이면 사진 숨김, 사진 요청과 전환 중지.
  private checkNight(): void {
    const today = this.opts.clock.localDate()
    for (const cell of [...this.top.cells, ...this.back.cells]) {
      cell.dropOldMemory(today)
    }
    const s = this.settings
    const night =
      s.night_enabled &&
      performance.now() >= this.opts.previewUntil &&
      isNight(this.opts.clock.localMinutes(), s.night_start, s.night_end)
    if (night === this.night) return
    this.night = night
    this.stage.hidden = night
    if (night) {
      this.pause()
      this.top.closeClips()
      return
    }
    // 밤 동안 크기 0 이라 건너뛴 회전, 설정 변경 반영.
    this.refit()
    void this.advance()
  }

  // 서버에 다시 닿음. 미뤄 둔 묶음 요청과 사진 확인을 기다리지 않고 진행.
  private resume(): void {
    if (this.night) return
    this.batchRetry.reset()
    this.refillNow()
    if (!this.failing) return
    this.probeAt = 0
    this.slideRetry.reset()
    if (!this.turn) this.arm(MIN_DELAY_MS)
  }

  private pause(): void {
    this.turn = null
    clearTimeout(this.slideTimer)
    clearTimeout(this.imageTimer)
    clearTimeout(this.clipTimer)
    this.back.cells.forEach((c) => {
      c.clear()
    })
    this.request?.abort()
    this.request = null
    clearTimeout(this.batchTimer)
    this.batchTimer = undefined
    this.batchRetry.reset()
    this.slideRetry.reset()
    this.probeAt = 0
  }

  // 아직 안 나온 새 사진이나 추억. 되돌아가기로 큐에 다시 들어온 사진은 제외.
  // 예전에 바퀴 사진으로 나온 것이 추억으로 다시 올 수 있어 ID 가 아니라 항목으로 비교.
  private isUnseen(photo: FramePhoto): boolean {
    return (photo.fresh || photo.memory !== null) && !this.seen.includes(photo)
  }

  // 서버가 다시 주지 않는 사진(새 사진, 추억)은 새로 고침이나 정전 뒤에도 이어지게 저장.
  // 기기 저장소가 닳지 않게 달라졌을 때만.
  private setQueue(queue: FramePhoto[]): void {
    this.queue = queue
    const { store } = this.opts
    const items = queue.filter((p) => this.isUnseen(p))
    const saved = store.get('cgm-frame-unseen')
    if (items.length === 0) {
      if (saved !== null) store.remove('cgm-frame-unseen')
      return
    }
    const value = JSON.stringify({ scope: scopeKey(this.settings), items })
    if (value !== saved) store.set('cgm-frame-unseen', value)
  }

  // 첫 사진을 띄울 때 한 번. 밤에 켜지면 아침이라 추억도 그날 기준.
  private restore(): void {
    if (this.restored) return
    this.restored = true
    const { clock, store } = this.opts
    const today = clock.localDate()
    this.setQueue(
      parseUnseen(
        store.get('cgm-frame-unseen'),
        scopeKey(this.settings),
      ).filter((p) => p.fresh || isMemoryToday(p, today)),
    )
  }

  private forget(): void {
    this.setQueue([])
    this.seen = []
    this.history = []
    this.current = null
    this.failing = false
  }

  private showInfo(): void {
    this.el.classList.toggle('no-info', !this.settings.show_info)
  }

  private onTap(next: boolean): void {
    if (this.stopped || this.night || this.turn || !this.current) return
    if (performance.now() - this.shownAt < FADE_MS) return
    void (next ? this.advance() : this.goBack())
  }

  // 보이는 영상이 끝남. 도중에 실패하면 포스터를 사진처럼 원래 간격까지.
  private onClipEnd(cell: Cell, failed: boolean): void {
    if (!this.top.cells.includes(cell)) return
    if (failed) {
      cell.closeClip()
      if (this.current && !this.turn) this.schedule()
    } else if (performance.now() - this.shownAt < MIN_CLIP_MS) cell.play()
    else void this.advance()
  }

  private slides(photos: FramePhoto[]): FramePhoto[][] {
    return toSlides(photos, window.innerWidth > window.innerHeight)
  }

  // 다음 슬라이드로. 큐의 사진이 안 열리면 보여 준 사진으로, 그것도 안 되면 현재 화면 유지.
  private async advance(): Promise<void> {
    if (this.turn) return
    this.restore()
    clearTimeout(this.slideTimer)
    const turn = (this.turn = {})
    let shown: FramePhoto[] = []
    let delay: number | null = null
    if (!this.failing || performance.now() >= this.probeAt) {
      const limit = this.failing ? 1 : MAX_FAILURES
      const tried = await this.pick(() => this.queue, limit, turn)
      if (this.turn !== turn) return
      shown = tried.shown
      if (shown.length > 0) this.dequeue(shown, tried.failed)
      else if (tried.failed.length > 0) {
        this.requeue(tried.failed)
        delay = this.backOff()
      }
    }
    if (shown.length === 0) {
      const others = () => without(this.seen, this.current ?? [])
      const tried = await this.pick(others, MAX_FAILURES, turn)
      if (this.turn !== turn) return
      shown = tried.shown
      this.seen = without(this.seen, tried.failed)
    }

    if (shown.length > 0) {
      if (this.current) {
        this.history.push(this.current)
        if (this.history.length > MAX_HISTORY) this.history.shift()
      }
      this.reveal(shown)
      if (this.slides(this.queue).length <= REFILL_AT) void this.refill()
      return
    }
    this.turn = null
    if (this.current || this.failing) this.arm(delay ?? this.backOff())
    void this.refill()
  }

  // 열리는 첫 슬라이드. limit 장 이상 연속 실패하면 shown 은 빈 목록.
  // 받는 동안 묶음이 도착할 수 있어 목록은 매번 다시 읽음.
  private async pick(
    photos: () => FramePhoto[],
    limit: number,
    turn: object,
  ): Promise<{ shown: FramePhoto[]; failed: FramePhoto[] }> {
    const failed: FramePhoto[] = []
    while (failed.length < limit) {
      const slide = this.slides(without(photos(), failed))[0]
      if (!slide) break
      const shown = await this.load(slide, turn)
      if (this.turn !== turn) break
      failed.push(...without(slide, shown))
      if (shown.length > 0) return { shown, failed }
    }
    return { shown: [], failed }
  }

  // 큐의 사진이 열림. 끊겼다 돌아온 것이면 미뤄 둔 묶음 요청도 바로.
  // 안 열린 사진은 제외. 서버가 다시 주지 않는 사진만 제자리에서 다음 차례에 한 번 더.
  private dequeue(shown: FramePhoto[], failed: FramePhoto[]): void {
    const ids = new Set(failed.map((p) => p.id))
    const retry = this.queue.filter(
      (p) => ids.has(p.id) && this.isUnseen(p) && !this.failedAt.has(p),
    )
    for (const p of retry) this.failedAt.set(p, this.requested)
    this.setQueue(without(this.queue, [...shown, ...without(failed, retry)]))
    this.slideRetry.reset()
    if (!this.failing) return
    this.failing = false
    this.refillNow()
  }

  // 새 사진이 사라지지 않게 맨 뒤로. 지워진 사진만 제외.
  // 여는 사이 묶음이 도착해 추억으로 바뀌었으면 큐의 것으로.
  private requeue(failed: FramePhoto[]): void {
    const keep = failed
      .map((p) => this.queue.find((q) => q.id === p.id) ?? p)
      .filter((p) => {
        const at = this.failedAt.get(p)
        if (at === undefined) this.failedAt.set(p, this.requested)
        return at === undefined || this.answered <= at
      })
    this.setQueue([...without(this.queue, failed), ...keep])
    this.failing = true
    void this.refill()
  }

  // 다음 재시도까지의 지연. 부를 때마다 늘어남.
  private backOff(): number {
    const ms = this.slideRetry.next()
    this.probeAt = performance.now() + ms
    return ms
  }

  private async goBack(): Promise<void> {
    const target = this.history.at(-1)
    if (!target) return
    clearTimeout(this.slideTimer)
    const turn = (this.turn = {})
    const shown = await this.load(target, turn)
    if (this.turn !== turn) return
    if (shown.length === 0) {
      this.turn = null
      this.schedule()
      return
    }
    this.history.pop()
    const current = this.current ?? []
    this.setQueue([...current, ...without(this.queue, current)])
    this.reveal(shown)
  }

  // 뒤층에 사진을 올림. 디코드까지 끝난 사진만 반환.
  private async load(slide: FramePhoto[], turn: object): Promise<FramePhoto[]> {
    // 곧 새 사진으로 바뀌는 층이라 따로 정리할 필요 없음.
    clearTimeout(this.clipTimer)
    const { cells } = this.back
    const today = this.opts.clock.localDate()
    const limit = new Promise<false>((resolve) => {
      this.imageTimer = setTimeout(resolve, IMAGE_TIMEOUT_MS, false)
    })
    const done = await Promise.all(
      cells.map(async (cell, i) => {
        const photo = slide[i]
        if (photo)
          return Promise.race([cell.load(photo, this.locale, today), limit])
        cell.clear()
        return false
      }),
    )
    if (this.turn !== turn) return []
    clearTimeout(this.imageTimer)
    const shown = slide.filter((_, i) => {
      if (!done[i]) cells[i]?.clear()
      return done[i]
    })
    // 실패한 칸이 빠진 뒤의 크기로.
    this.fit(this.back)
    return shown
  }

  private fit(layer: Layer): void {
    for (const cell of layer.cells) cell.fit(this.settings.blur_fill)
  }

  // 뒤층을 투명하게 위로 올린 뒤 서서히 표시. 앞층은 그대로 비쳐 중간에 어두워지지 않음.
  private reveal(shown: FramePhoto[]): void {
    const next = this.back
    this.back = this.top
    this.top = next
    this.back.el.className = 'layer'
    next.el.className = 'layer enter'
    next.el.getBoundingClientRect()
    next.el.className = 'layer top'
    for (const cell of this.back.cells) cell.pause()
    for (const cell of next.cells) cell.play()
    if (this.back.hasClip) {
      this.clipTimer = setTimeout(() => {
        this.back.closeClips()
      }, MIN_DELAY_MS)
    }
    this.notice.hidden = true
    this.showClock()

    this.turn = null
    this.current = shown
    this.seen = [...without(this.seen, shown), ...shown].slice(-MAX_SEEN)
    this.shownAt = performance.now()
    this.schedule()
  }

  // 사진이 보이기 시작한 시점부터 간격 계산. 영상은 끝나면 넘어가므로 멈췄을 때 대비만.
  private schedule(): void {
    const elapsed = performance.now() - this.shownAt
    const length = this.top.hasClip
      ? MAX_CLIP_MS
      : this.settings.interval_seconds * 1000
    this.arm(length - elapsed)
  }

  // 넘김 타이머는 여기서만 설정.
  private arm(ms: number): void {
    clearTimeout(this.slideTimer)
    this.slideTimer = setTimeout(
      () => {
        void this.advance()
      },
      Math.max(MIN_DELAY_MS, ms),
    )
  }

  // 다음 묶음 요청. 요청 중이거나 재시도 대기 중이면 그대로 둠.
  private async refill(): Promise<void> {
    if (this.request || this.batchTimer !== undefined) return
    const { clock, store } = this.opts
    const request = (this.request = new AbortController())
    const order = ++this.requested
    const today = clock.localDate()
    const memory = store.get('cgm-frame-memory-date') !== today
    const since = store.get('cgm-frame-since')
    const slow = this.settings.interval_seconds >= SLOW_INTERVAL_S
    const limit = slow && !memory ? SLOW_BATCH : BATCH
    let batch: FramePhotos
    try {
      batch = await getPhotos({ limit, since, memory }, request.signal)
    } catch (e) {
      if (this.request !== request) return
      this.request = null
      this.answered = 0
      if (e instanceof Unavailable && e.key === 'request.invalidQuery') {
        store.remove('cgm-frame-since')
      }
      this.refillAfter(this.batchRetry.next())
      if (e instanceof NotConnected) this.opts.onNotConnected()
      return
    }
    if (this.request !== request) return
    this.request = null
    this.batchRetry.reset()
    this.answered = order
    // 안 나온 사진 저장이 먼저. 중간에 꺼지면 잃는 대신 다시 나오게.
    this.accept(batch, since !== null && batch.newest_at !== since)
    store.set('cgm-frame-since', batch.newest_at)
    if (memory) store.set('cgm-frame-memory-date', today)
  }

  // 재시도 대기 중이던 요청을 지금 보냄.
  private refillNow(): void {
    if (this.batchTimer === undefined) return
    clearTimeout(this.batchTimer)
    this.batchTimer = undefined
    void this.refill()
  }

  private refillAfter(ms: number): void {
    this.batchTimer = setTimeout(() => {
      this.batchTimer = undefined
      void this.refill()
    }, ms)
  }

  private accept({ items }: FramePhotos, hasNew: boolean): void {
    if (items.length === 0) {
      this.pause()
      this.top.closeClips()
      this.forget()
      this.notice.className = 'notice message'
      this.notice.textContent = frameText(this.locale).noPhotos
      this.notice.hidden = false
      this.showClock()
      this.refillAfter(EMPTY_RETRY_MS)
      return
    }
    this.setQueue(this.trim(this.merge(items, hasNew)))
    // 실패 뒤에는 재시도 타이머가 이어받음. 여기서 바로 부르면 이미지만 실패할 때 쉼 없이 반복.
    if (!this.current && !this.failing) void this.advance()
  }

  // 새 사진이 있는 묶음은 안 나온 것 바로 뒤, 없으면 맨 뒤.
  // 맨 뒤로 갈 때 큐에 이미 있는 사진은 제자리. 추억으로 왔으면 추억 쪽으로 교체.
  // 사진이 안 열리는 동안에는 새 묶음이 먼저.
  private merge(items: FramePhoto[], hasNew: boolean): FramePhoto[] {
    if (!hasNew && !this.failing) {
      const memories = items
        .filter((p) => p.memory !== null)
        .map((p) => this.keepMarks(p))
      return [
        ...this.queue.map((p) => memories.find((m) => m.id === p.id) ?? p),
        ...without(items, this.queue),
      ]
    }
    const batch = items.map((p) => this.keepMarks(p))
    const first = this.failing ? [] : this.queue.filter((p) => this.isUnseen(p))
    return [
      ...first,
      ...without(batch, first),
      ...without(this.queue, [...first, ...batch]),
    ]
  }

  // 큐에 있던 새 사진이나 추억이 바퀴 사진으로 또 오면 큐의 것 그대로.
  private keepMarks(photo: FramePhoto): FramePhoto {
    const held = this.queue.find((p) => p.id === photo.id)
    if (!held || (!held.fresh && !held.memory)) return photo
    if (photo.fresh || photo.memory) {
      return {
        ...photo,
        fresh: photo.fresh || held.fresh,
        memory: photo.memory ?? held.memory,
      }
    }
    // 모두 안 열리는 동안 서버가 다시 준 사진은 지워진 사진이 아님.
    // 그 사진만 안 열릴 때는 두 번째 실패에 빠지게 기록 유지.
    if (this.failing) this.failedAt.delete(held)
    return held
  }

  // 바퀴 사진부터 뒤에서 버리고, 그래도 넘치면 뒤에서 자름.
  private trim(queue: FramePhoto[]): FramePhoto[] {
    let extra = queue.length - MAX_QUEUE
    return queue
      .reverse()
      .filter((p) => this.isUnseen(p) || extra-- <= 0)
      .reverse()
      .slice(0, MAX_QUEUE)
  }
}
