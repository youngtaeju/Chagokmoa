import type { FrameSettings, FrameState } from '@/api/types'
import {
  Backoff,
  getState,
  NotConnected,
  startPairing,
  Unavailable,
} from './api'
import { ServerClock } from './clock'
import { codeScreen, connectingScreen, waitingScreen } from './pairing'
import { Slideshow } from './slideshow'
import { FrameStore } from './store'

const CODE_POLL_MS = 3000
const ACTIVE_POLL_MS = 60_000
const TOO_MANY_PENDING_MS = 30_000
// 밤에 연결해도 잘 됐는지 보이게.
const PREVIEW_MS = 5 * 60_000
const RELOAD_WITHOUT_NIGHT = '04:00'

const DAY_MINUTES = 24 * 60

// 상태 조회 한 줄기가 화면 전체를 결정. 조회와 대기가 번갈아라 타이머는 항상 하나.
class FrameApp {
  private readonly root: HTMLElement
  private readonly reload: () => void
  private readonly abort = new AbortController()
  private readonly clock = new ServerClock()
  private readonly store = new FrameStore()
  private readonly retry = new Backoff(5000, 60_000)
  // 쿠키를 못 남기는 브라우저가 대기 한도를 다 쓰지 않게, 방금 받은 코드가 끊기면 잠시 뒤에 다시 받음.
  private readonly pairRetry = new Backoff(5000, 60_000)
  private pairAt = 0
  private locale = navigator.language
  private show: Slideshow | null = null
  private screen: 'connecting' | 'waiting' | 'code' | 'photos' | null = null
  private code = ''
  // 코드 화면에서 막 연결됐을 때만 미래 시각(performance.now() 기준).
  private previewUntil = 0
  // 마지막으로 서버에 닿은 시점(인스턴스 시간대, 분).
  private seenAt: number | null = null
  private wake: () => void = () => undefined

  constructor(root: HTMLElement, reload: () => void) {
    this.root = root
    this.reload = reload
  }

  async run(): Promise<void> {
    this.showConnecting()
    while (!this.abort.signal.aborted) {
      let wait: number
      try {
        wait = await this.check()
      } catch (e) {
        // 예상 못 한 오류에도 조회는 계속. 고칠 사람이 없는 기기.
        console.error(e)
        wait = this.retry.next()
      }
      await this.sleep(wait)
    }
  }

  stop(): void {
    this.abort.abort()
    this.wake()
    this.leaveShow()
  }

  private sleep(ms: number): Promise<void> {
    if (this.abort.signal.aborted) return Promise.resolve()
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms)
      this.wake = () => {
        clearTimeout(timer)
        resolve()
      }
    })
  }

  // 상태 한 번 조회하고 화면 반영. 다음 조회까지 쉴 시간(ms).
  private async check(): Promise<number> {
    const { signal } = this.abort
    let state: FrameState
    try {
      state = await getState(signal)
    } catch (e) {
      if (signal.aborted) return 0
      if (e instanceof NotConnected) return this.pair()
      if (!(e instanceof Unavailable)) throw e
      if (this.show) {
        this.show.unreachable()
        return ACTIVE_POLL_MS
      }
      return this.screen === 'code' ? CODE_POLL_MS : this.retry.next()
    }
    if (signal.aborted) return 0
    this.retry.reset()
    this.pairRetry.reset()
    this.pairAt = 0
    if (state.status === 'pending') {
      this.showCode(state.code)
      return CODE_POLL_MS
    }
    this.clock.sync(state.server_now, state.utc_offset_minutes)
    this.locale = state.locale
    document.documentElement.lang = state.locale
    // 곧 사라질 페이지가 사진을 받아 가지 않게 먼저. 코드 화면에서 막 연결됐으면 사진부터.
    if (this.screen !== 'code' && this.reloadForVersion(state.version)) {
      return ACTIVE_POLL_MS
    }
    this.showPhotos(state.settings)
    this.reloadDaily(state.settings)
    return ACTIVE_POLL_MS
  }

  // 서버가 연결 없음이라고 답한 뒤에만 호출.
  private async pair(): Promise<number> {
    const { signal } = this.abort
    this.leaveShow()
    if (performance.now() < this.pairAt) return CODE_POLL_MS
    try {
      const code = await startPairing(signal)
      if (signal.aborted) return 0
      this.pairAt = performance.now() + this.pairRetry.next()
      this.showCode(code)
      return CODE_POLL_MS
    } catch (e) {
      if (signal.aborted) return 0
      const key = e instanceof Unavailable ? e.key : ''
      if (key === 'frame.tooManyPending') {
        this.showWaiting()
        return TOO_MANY_PENDING_MS
      }
      this.showConnecting()
      // 그 사이 승인됨. 상태만 다시 조회.
      if (key === 'frame.alreadyConnected') return CODE_POLL_MS
      return this.retry.next()
    }
  }

  private showConnecting(): void {
    if (this.screen === 'connecting') return
    this.screen = 'connecting'
    this.root.replaceChildren(connectingScreen(this.locale))
  }

  private showWaiting(): void {
    if (this.screen === 'waiting') return
    this.screen = 'waiting'
    this.root.replaceChildren(waitingScreen(this.locale))
  }

  private showCode(code: string): void {
    this.leaveShow()
    if (this.screen === 'code' && this.code === code) return
    this.screen = 'code'
    this.code = code
    this.root.replaceChildren(codeScreen(code, this.locale))
  }

  private showPhotos(settings: FrameSettings): void {
    if (this.show) {
      this.show.update(settings, this.locale)
      return
    }
    this.previewUntil =
      this.screen === 'code' ? performance.now() + PREVIEW_MS : 0
    this.show = new Slideshow({
      clock: this.clock,
      store: this.store,
      settings,
      locale: this.locale,
      previewUntil: this.previewUntil,
      onNotConnected: () => {
        this.wake()
      },
    })
    this.screen = 'photos'
    this.root.replaceChildren(this.show.el)
    this.show.start()
  }

  private leaveShow(): void {
    if (!this.show) return
    this.show.stop()
    this.show = null
    this.seenAt = null
    if (!this.abort.signal.aborted) this.showConnecting()
  }

  // 서버가 이 페이지와 다른 버전이면 새로 고침. 연결 직후 5분은 미룸.
  // 옛 페이지가 다시 열려도 반복되지 않게 버전마다 한 시간에 한 번.
  private reloadForVersion(version: string): boolean {
    if (version === __APP_VERSION__) return false
    if (performance.now() < this.previewUntil) return false
    const hour = Math.floor(this.clock.localMinutes() / 60)
    const mark = `${version} ${this.clock.localDate()} ${String(hour)}`
    if (this.store.get('cgm-frame-reload-version') === mark) return false
    // 남기지 못하면 반복될 수 있어 새로 고침 안 함.
    if (!this.store.set('cgm-frame-reload-version', mark)) return false
    this.reload()
    return true
  }

  // 하루 한 번 메모리 정리와 버전이 같은 재배포 반영. 떠 있는 동안 그 시각을 지났고 방금 서버에 닿았을 때만.
  private reloadDaily(settings: FrameSettings): void {
    const now =
      Date.parse(this.clock.localDate()) / 60_000 + this.clock.localMinutes()
    const before = this.seenAt
    // 새로 고치면 밤에는 바로 시계 화면. 연결 직후 5분 뒤로 미룸.
    if (before !== null && performance.now() < this.previewUntil) return
    this.seenAt = now
    if (before === null) return
    const at = settings.night_enabled
      ? settings.night_start
      : RELOAD_WITHOUT_NIGHT
    const [h = 0, m = 0] = at.split(':').map(Number)
    const today = now - this.clock.localMinutes() + h * 60 + m
    const last = today <= now ? today : today - DAY_MINUTES
    if (last <= before) return
    const date = new Date(last * 60_000).toISOString().slice(0, 10)
    if (this.store.get('cgm-frame-reload-date') === date) return
    // 날짜를 남기지 못하면 반복될 수 있어 새로 고침 안 함.
    if (this.store.set('cgm-frame-reload-date', date)) this.reload()
  }
}

// 반환값은 정리 함수.
export function startFrame(
  root: HTMLElement,
  { reload }: { reload: () => void },
): () => void {
  const app = new FrameApp(root, reload)
  void app.run()
  return () => {
    app.stop()
  }
}
