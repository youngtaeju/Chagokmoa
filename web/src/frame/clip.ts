// 응답이 오다 멈춘 영상. 사진 제한(30초)보다 짧아야 포스터라도 표시.
const OPEN_TIMEOUT_MS = 20_000

// 소리 없는 영상 하나. 다 쓰면 close 로 디코더까지 반납.
export class Clip {
  readonly el = document.createElement('video')
  // 끊김 없이 재생할 만큼 받고 자동 재생도 허용되면 true. 첫 장면에서 멈춰 있음.
  readonly ready: Promise<boolean>
  private settle: (ok: boolean) => void = () => undefined

  // onEnd: 재생이 끝났거나(false) 도중에 실패(true).
  constructor(url: string, onEnd: (failed: boolean) => void) {
    const { el } = this
    this.ready = new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.settle(false)
      }, OPEN_TIMEOUT_MS)
      this.settle = (ok) => {
        clearTimeout(timer)
        resolve(ok)
      }
    })
    let opened = false
    el.addEventListener(
      'canplaythrough',
      () => {
        el.play().then(
          () => {
            el.pause()
            opened = true
            this.settle(true)
          },
          () => {
            this.settle(false)
          },
        )
      },
      { once: true },
    )
    el.addEventListener('ended', () => {
      if (opened) onEnd(false)
    })
    el.addEventListener('error', () => {
      if (opened) onEnd(true)
      else this.settle(false)
    })
    el.muted = true
    el.playsInline = true
    el.preload = 'auto'
    el.src = url
    el.load()
  }

  // 끝난 뒤에는 처음부터.
  play(): void {
    // 거절되면 넘김 타이머가 이어받음.
    this.el.play().catch(() => undefined)
  }

  pause(): void {
    this.el.pause()
  }

  close(): void {
    this.settle(false)
    this.el.pause()
    this.el.removeAttribute('src')
    this.el.load()
    this.el.remove()
  }
}
