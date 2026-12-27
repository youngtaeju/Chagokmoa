import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FramePhoto, FrameSettings } from '@/api/types'
import { json, mockFetch } from '@/test/fetch'
import {
  flush,
  framePhoto,
  frameSettings,
  mockDecode,
  mockVideo,
  notConnected,
  photoList,
  shownIds,
  watchTimers,
} from '@/test/frame'
import { ServerClock } from './clock'
import { Slideshow } from './slideshow'
import { FrameStore } from './store'

type Batch = { items: FramePhoto[]; newest_at?: string }

const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000)
const NEWEST = '2026-12-19T02:00:00.123456Z'

describe('Slideshow', () => {
  let clock: ServerClock
  let decode: ReturnType<typeof mockDecode>
  let requests: URLSearchParams[]
  let respond: (q: URLSearchParams) => Response | Promise<Response>
  let show: Slideshow
  let timers: ReturnType<typeof watchTimers>
  let onNotConnected: ReturnType<typeof vi.fn<() => void>>

  const batch = (b: Batch) => json(200, { newest_at: NEWEST, ...b })
  const text = (sel: string) =>
    show.el.querySelector(`.layer.top .cell:not([hidden]) ${sel}`)?.textContent
  const notice = () => show.el.querySelector<HTMLElement>('.notice')
  const stageHidden = () => show.el.querySelector<HTMLElement>('.stage')?.hidden
  const clockEl = () => show.el.querySelector<HTMLElement>('.clock')
  const clockText = () => [
    clockEl()?.querySelector('.clock-date')?.textContent,
    clockEl()?.querySelector('.clock-time')?.textContent,
  ]

  async function start(over: Partial<FrameSettings> = {}) {
    show = new Slideshow({
      clock,
      store: new FrameStore(),
      settings: frameSettings(over),
      locale: 'ko',
      previewUntil: 0,
      onNotConnected,
    })
    document.body.replaceChildren(show.el)
    show.start()
    await flush()
  }

  // 오른쪽, 왼쪽 탭. 전환이 끝난 뒤.
  async function tap(side: 'left' | 'right') {
    await seconds(1)
    show.el.dispatchEvent(
      new MouseEvent('click', {
        clientX: side === 'right' ? window.innerWidth - 10 : 10,
      }),
    )
    await flush()
  }

  beforeEach(() => {
    vi.useFakeTimers()
    timers = watchTimers()
    localStorage.clear()
    window.innerWidth = 1280
    window.innerHeight = 800
    clock = new ServerClock()
    clock.sync('2026-12-19T03:00:00Z', 540)
    decode = mockDecode()
    requests = []
    respond = () => batch({ items: photoList('a', 30) })
    onNotConnected = vi.fn<() => void>()
    mockFetch({
      'GET /api/frame/photos': (req) => {
        const q = new URL(req.url).searchParams
        requests.push(q)
        return respond(q)
      },
    })
  })

  afterEach(() => {
    show.stop()
    timers.restore()
    const left = vi.getTimerCount()
    vi.useRealTimers()
    expect(left).toBe(0)
    // 모든 상황에서 쉼 없는 반복 금지
    expect(timers.delays.filter((ms) => !(ms >= 1000))).toEqual([])
  })

  describe('turning', () => {
    it('interval_counts_from_visible_and_layers_are_reused', async () => {
      await start()
      expect(shownIds(show.el)).toEqual(['a1'])
      await seconds(29)
      expect(shownIds(show.el)).toEqual(['a1'])
      await seconds(1)
      expect(shownIds(show.el)).toEqual(['a2'])
      const nodes = show.el.querySelectorAll('*').length
      await seconds(30 * 50)
      expect(show.el.querySelectorAll('.layer')).toHaveLength(2)
      expect(show.el.querySelectorAll('img')).toHaveLength(4)
      expect(show.el.querySelectorAll('*')).toHaveLength(nodes)
    })

    it('keeps_current_photo_until_next_is_decoded_without_stacking', async () => {
      await start()
      let done: () => void = () => undefined
      decode.set(() => new Promise((r) => (done = r)))
      await seconds(45)
      expect(shownIds(show.el)).toEqual(['a1'])
      expect(decode.calls).toHaveLength(2)
      decode.set(() => Promise.resolve())
      done()
      await flush()
      expect(shownIds(show.el)).toEqual(['a2'])
      await seconds(29)
      expect(shownIds(show.el)).toEqual(['a2'])
      await seconds(1)
      expect(shownIds(show.el)).toEqual(['a3'])
    })

    it('skips_photo_that_fails_to_decode', async () => {
      decode.set((src) =>
        src.includes('/a2/') ? Promise.reject(new Error()) : Promise.resolve(),
      )
      await start()
      await seconds(30)
      expect(shownIds(show.el)).toEqual(['a3'])
    })

    it('gives_up_on_photo_that_never_finishes_loading', async () => {
      decode.set((src) =>
        src.includes('/a2/') ? new Promise(() => undefined) : Promise.resolve(),
      )
      await start()
      await seconds(60)
      expect(shownIds(show.el)).toEqual(['a3'])
    })

    it('pairs_portraits_and_shows_survivor_when_one_fails', async () => {
      const items = ['p1', 'p2', 'p3', 'p4'].map((id) =>
        framePhoto(id, { width: 300, height: 400 }),
      )
      respond = () => batch({ items })
      decode.set((src) =>
        src.includes('/p3/') ? Promise.reject(new Error()) : Promise.resolve(),
      )
      await start()
      expect(shownIds(show.el)).toEqual(['p1', 'p2'])
      await seconds(30)
      expect(shownIds(show.el)).toEqual(['p4'])
    })

    it('keeps_screen_and_queue_when_nothing_else_was_shown', async () => {
      await start()
      decode.set(() => Promise.reject(new Error()))
      respond = () => json(503, {})
      await seconds(30)
      expect(shownIds(show.el)).toEqual(['a1'])
      expect(decode.calls).toHaveLength(6)
      await seconds(4)
      expect(decode.calls).toHaveLength(6)
      // 이후 확인은 간격을 늘리며 한 장씩
      await seconds(1)
      expect(decode.calls).toHaveLength(7)
      await seconds(9)
      expect(decode.calls).toHaveLength(7)
      await seconds(1)
      expect(decode.calls).toHaveLength(8)

      // 실패한 사진은 순서만 맨 뒤로
      decode.set(() => Promise.resolve())
      await seconds(20)
      const seen: string[] = []
      for (let i = 0; i < 29; i++) {
        seen.push(...shownIds(show.el))
        await seconds(30)
      }
      const ids = photoList('a', 30).map((p) => p.id)
      expect(seen).toEqual([...ids.slice(8), ...ids.slice(1, 8)])
    })

    it('dead_photos_give_way_to_a_fresh_batch', async () => {
      await start()
      decode.set((src) =>
        src.includes('/b') ? Promise.resolve() : Promise.reject(new Error()),
      )
      respond = () => batch({ items: photoList('b', 30) })
      await seconds(35)
      expect(shownIds(show.el)).toEqual(['b1'])
    })

    it('photos_deleted_on_server_leave_the_queue', async () => {
      let n = 0
      decode.set((src) =>
        src.includes('/dead') ? Promise.reject(new Error()) : Promise.resolve(),
      )
      respond = () =>
        batch({
          items:
            n++ === 0
              ? [framePhoto('first'), ...photoList('dead', 12)]
              : photoList(`b${String(n)}-`, 6),
        })
      await start()
      await seconds(3600)
      for (const { id } of photoList('dead', 12)) {
        const tries = decode.calls.filter((src) => src.includes(`/${id}/`))
        expect(tries.length).toBeLessThanOrEqual(2)
      }
    })

    it('broken_images_with_working_api_do_not_flood_the_server', async () => {
      decode.set(() => Promise.reject(new Error()))
      await start()
      await seconds(600)
      // 5, 10, 20, 40 뒤 1분마다
      expect(requests.length).toBeLessThan(20)
      expect(decode.calls.length).toBeLessThan(100)
      decode.set(() => Promise.resolve())
      await seconds(60)
      expect(shownIds(show.el)).toHaveLength(1)
    })
  })

  describe('video', () => {
    let video: ReturnType<typeof mockVideo>
    const clip = (id: string, over: Partial<FramePhoto> = {}) =>
      framePhoto(id, { clip: 2, ...over })
    const elements = () => show.el.querySelectorAll('video')

    beforeEach(() => {
      video = mockVideo()
      respond = () =>
        batch({ items: [clip('v1'), ...photoList('a', 5), clip('v2')] })
    })
    afterEach(() => {
      show.stop()
      expect(video.playing.size).toBe(0)
      expect(elements()).toHaveLength(0)
      video.restore()
    })

    it('plays_once_muted_then_moves_on', async () => {
      await start({ interval_seconds: 300 })
      expect(shownIds(show.el)).toEqual(['v1'])
      expect(video.opened).toEqual(['/api/frame/photos/v1/clips/2'])
      expect(video.playing.size).toBe(1)
      const el = elements()[0]
      expect(el?.muted).toBe(true)
      expect(el?.playsInline).toBe(true)
      await seconds(20)
      expect(shownIds(show.el)).toEqual(['v1'])
      video.fire('ended')
      await flush()
      expect(shownIds(show.el)).toEqual(['a1'])
      expect(video.playing.size).toBe(0)
      // 전환이 끝나면 영상 요소 제거. 사진은 원래 간격대로
      await seconds(1)
      expect(elements()).toHaveLength(0)
      await seconds(298)
      expect(shownIds(show.el)).toEqual(['a1'])
      await seconds(1)
      expect(shownIds(show.el)).toEqual(['a2'])
    })

    it('short_clip_repeats_until_ten_seconds', async () => {
      await start()
      await seconds(4)
      video.fire('ended')
      expect(video.playing.size).toBe(1)
      await seconds(4)
      video.fire('ended')
      expect(video.playing.size).toBe(1)
      await seconds(4)
      video.fire('ended')
      await flush()
      expect(shownIds(show.el)).toEqual(['a1'])
    })

    it('interval_shorter_than_clip_does_not_cut_it', async () => {
      await start({ interval_seconds: 10 })
      await seconds(19)
      expect(shownIds(show.el)).toEqual(['v1'])
    })

    it('stuck_playback_moves_on_after_thirty_seconds', async () => {
      await start({ interval_seconds: 300 })
      await seconds(29)
      expect(shownIds(show.el)).toEqual(['v1'])
      await seconds(1)
      expect(shownIds(show.el)).toEqual(['a1'])
    })

    it.each(['error', 'blocked'] as const)(
      '%s_shows_poster_like_a_photo',
      async (result) => {
        video.set(() => result)
        await start()
        expect(shownIds(show.el)).toEqual(['v1'])
        expect(elements()).toHaveLength(0)
        await seconds(29)
        expect(shownIds(show.el)).toEqual(['v1'])
        await seconds(1)
        expect(shownIds(show.el)).toEqual(['a1'])
      },
    )

    it('clip_that_never_loads_falls_back_to_poster', async () => {
      video.set(() => 'stall')
      await start()
      await seconds(19)
      expect(shownIds(show.el)).toEqual([])
      await seconds(1)
      expect(shownIds(show.el)).toEqual(['v1'])
      expect(elements()).toHaveLength(0)
    })

    it('failure_during_playback_leaves_poster_for_the_interval', async () => {
      await start()
      await seconds(5)
      video.fire('error')
      await flush()
      expect(shownIds(show.el)).toEqual(['v1'])
      expect(elements()).toHaveLength(0)
      await seconds(24)
      expect(shownIds(show.el)).toEqual(['v1'])
      await seconds(1)
      expect(shownIds(show.el)).toEqual(['a1'])
    })

    it('missing_poster_is_skipped', async () => {
      decode.set((src) =>
        src.includes('/v1/') ? Promise.reject(new Error()) : Promise.resolve(),
      )
      await start()
      expect(shownIds(show.el)).toEqual(['a1'])
      expect(elements()).toHaveLength(0)
    })

    it('tap_during_playback_and_back_replays', async () => {
      await start()
      await tap('right')
      expect(shownIds(show.el)).toEqual(['a1'])
      expect(video.playing.size).toBe(0)
      // 이전 영상을 치우기 전에 되돌아가도 새로 연 영상은 그대로
      await seconds(0.9)
      show.el.dispatchEvent(new MouseEvent('click', { clientX: 10 }))
      await flush()
      expect(shownIds(show.el)).toEqual(['v1'])
      expect(video.playing.size).toBe(1)
      await seconds(2)
      expect(video.playing.size).toBe(1)
      expect(elements()).toHaveLength(1)
    })

    it('night_stops_playback', async () => {
      await start({ night_enabled: true })
      expect(video.playing.size).toBe(1)
      clock.sync('2026-12-19T13:00:00Z', 540)
      show.unreachable()
      expect(stageHidden()).toBe(true)
      expect(video.playing.size).toBe(0)
      expect(elements()).toHaveLength(0)
      clock.sync('2026-12-19T22:00:00Z', 540)
      show.unreachable()
      await flush()
      expect(shownIds(show.el)).toEqual(['a1'])
    })

    it('turning_videos_off_starts_over', async () => {
      await start({ show_videos: true })
      expect(shownIds(show.el)).toEqual(['v1'])
      respond = () => batch({ items: photoList('b', 5) })
      show.update(frameSettings({ show_videos: false }), 'ko')
      await flush()
      expect(shownIds(show.el)).toEqual(['b1'])
    })

    it('empty_answer_stops_playback', async () => {
      await start({ show_videos: true })
      respond = () => batch({ items: [] })
      show.update(frameSettings({ show_videos: false }), 'ko')
      await flush()
      expect(notice()?.hidden).toBe(false)
      expect(video.playing.size).toBe(0)
    })

    it('video_beside_photo_ends_the_slide', async () => {
      const tall = { width: 300, height: 400 }
      respond = () =>
        batch({
          items: [
            clip('v1', tall),
            framePhoto('p1', tall),
            ...photoList('a', 5),
          ],
        })
      await start()
      expect(shownIds(show.el)).toEqual(['v1', 'p1'])
      await seconds(20)
      video.fire('ended')
      await flush()
      expect(shownIds(show.el)).toEqual(['a1'])
    })
  })

  describe('outage', () => {
    // 끊기기 전에 받은 사진만 브라우저 캐시에서 열림.
    function cut() {
      const cached = new Set(decode.calls)
      decode.calls.length = 0
      requests.length = 0
      decode.set((src) =>
        cached.has(src) ? Promise.resolve() : Promise.reject(new Error()),
      )
      respond = () => Promise.reject(new TypeError('offline'))
    }
    async function watch(slides: number) {
      const seen: string[] = []
      for (let i = 0; i < slides; i++) {
        await seconds(30)
        seen.push(...shownIds(show.el))
      }
      return seen
    }

    it.each([9, 20, 27, 40])(
      'after_%i_photos_keeps_cycling_and_recovers',
      async (count) => {
        let n = 0
        respond = () =>
          batch({ items: photoList(n++ === 0 ? 'a' : `b${String(n)}-`, 30) })
        await start()
        await watch(count - 1)
        const shown = decode.calls.length
        cut()
        await watch(60)
        const late = await watch(12 * 120)
        expect(new Set(late).size).toBe(shown)
        // 같은 사진이 이어지지 않음
        expect(late.filter((id, i) => id === late[i - 1])).toEqual([])
        expect(notice()?.hidden).toBe(true)
        // 5분마다
        expect(requests.length).toBeLessThan(12.5 * 12 + 10)
        // 새 사진 확인은 1분마다 한 장
        const probes = decode.calls.filter(
          (src) => !late.some((id) => src.includes(`/${id}/`)),
        )
        expect(probes.length).toBeLessThan(12.5 * 60 + 10)

        // 묶음 재시도(5분)가 막 실패한 직후에 복구
        const asked = requests.length
        while (requests.length === asked) await seconds(1)
        decode.set(() => Promise.resolve())
        respond = () =>
          batch({
            items: photoList('new', 5),
            newest_at: '2026-12-19T09:00:00Z',
          })
        expect(await watch(6)).toContain('new1')
      },
    )

    it('loop_of_shown_photos_is_bounded_but_varied', async () => {
      let n = 0
      respond = () => batch({ items: photoList(`x${String(n++)}-`, 30) })
      await start()
      await watch(200)
      cut()
      const seen = new Set(await watch(300))
      expect(seen.size).toBeGreaterThanOrEqual(30)
      expect(seen.size).toBeLessThanOrEqual(60)
    })

    it.each<[string, () => Response | Promise<Response>]>([
      ['state_only', () => Promise.reject(new TypeError('offline'))],
      ['photos_api_too', () => batch({ items: photoList('b', 5) })],
    ])('brief_answer_of_%s_keeps_queued_photos', async (_name, blip) => {
      await start()
      cut()
      await watch(3)
      const offline = respond
      let answered = false
      respond = () => {
        if (answered) return Promise.reject(new TypeError('offline'))
        answered = true
        return blip()
      }
      show.update(frameSettings(), 'ko')
      await watch(20)
      respond = offline
      await watch(120)
      // 이미지만 돌아옴. 큐에 남은 사진이 모두 나오는지
      decode.set(() => Promise.resolve())
      const seen = await watch(40)
      for (const { id } of photoList('a', 30).slice(1)) {
        expect(seen).toContain(id)
      }
    })

    it('queue_emptied_by_deletion_then_outage_backs_off', async () => {
      const x = framePhoto('x')
      let n = 0
      respond = () => {
        n++
        if (n > 3) return json(503, {})
        return batch({ items: n < 3 ? [x, framePhoto('dead')] : [x] })
      }
      decode.set((src) =>
        src.includes('/dead/')
          ? Promise.reject(new Error())
          : Promise.resolve(),
      )
      await start()
      while (n <= 3) await seconds(1)
      // 이제 캐시도 없음. 큐는 비고 보여 줄 다른 사진도 없음
      decode.set(() => Promise.reject(new Error()))
      await seconds(120)
      const armed = timers.delays.length
      await seconds(600)
      expect(timers.delays.length - armed).toBeLessThan(40)
      expect(shownIds(show.el)).toEqual(['x'])
    })

    it('hanging_photo_request_is_no_proof_of_deletion', async () => {
      respond = () => batch({ items: photoList('a', 2) })
      await start({ interval_seconds: 10 })
      decode.set(() => Promise.reject(new Error()))
      respond = () => new Promise(() => undefined)
      await seconds(20)
      decode.set(() => Promise.resolve())
      await seconds(20)
      expect(shownIds(show.el)).toEqual(['a2'])
    })

    it('scope_change_never_goes_back_to_old_photos', async () => {
      await start()
      await watch(10)
      cut()
      await watch(5)
      show.update(frameSettings({ scope: 'album', album_id: 'x' }), 'ko')
      decode.calls.length = 0
      await watch(60)
      expect(decode.calls).toEqual([])
      decode.set(() => Promise.resolve())
      respond = () => batch({ items: photoList('c', 30) })
      await watch(12)
      expect(decode.calls.length).toBeGreaterThan(0)
      expect(decode.calls.every((src) => src.includes('/c'))).toBe(true)
    })
  })

  describe('tap', () => {
    it('failed_previous_photo_stays_in_history', async () => {
      await start()
      await tap('right')
      decode.set(() => Promise.reject(new Error()))
      await tap('left')
      expect(shownIds(show.el)).toEqual(['a2'])
      decode.set(() => Promise.resolve())
      await tap('left')
      expect(shownIds(show.el)).toEqual(['a1'])
    })

    it('right_is_next_and_left_is_previous', async () => {
      await start()
      await tap('right')
      await tap('right')
      expect(shownIds(show.el)).toEqual(['a3'])
      await tap('left')
      expect(shownIds(show.el)).toEqual(['a2'])
      await tap('left')
      expect(shownIds(show.el)).toEqual(['a1'])
      await tap('left')
      expect(shownIds(show.el)).toEqual(['a1'])
      await tap('right')
      await tap('right')
      expect(shownIds(show.el)).toEqual(['a3'])
      // 탭한 시점부터 다시 간격 계산
      await seconds(29)
      expect(shownIds(show.el)).toEqual(['a3'])
      await seconds(1)
      expect(shownIds(show.el)).toEqual(['a4'])
    })

    it('remembers_twenty_previous_slides', async () => {
      await start()
      for (let i = 0; i < 25; i++) await tap('right')
      for (let i = 0; i < 25; i++) await tap('left')
      expect(shownIds(show.el)).toEqual(['a6'])
    })
  })

  describe('batches', () => {
    it('requests_next_batch_when_three_slides_remain', async () => {
      await start()
      await seconds(30 * 25)
      expect(requests).toHaveLength(1)
      await seconds(30)
      expect(requests).toHaveLength(2)
    })

    it('sends_exact_since_and_memory_once_a_day', async () => {
      let n = 0
      respond = () => batch({ items: photoList(`x${String(n++)}-`, 4) })
      await start()
      expect(requests[0]?.has('since')).toBe(false)
      expect(requests[0]?.get('memory')).toBe('true')
      expect(requests[0]?.get('limit')).toBe('30')
      await seconds(60)
      expect(requests.length).toBeGreaterThan(1)
      expect(requests[1]?.get('since')).toBe(NEWEST)
      expect(requests[1]?.has('memory')).toBe(false)
      // 인스턴스 시간대 자정
      clock.sync('2026-12-19T15:00:00Z', 540)
      const before = requests.length
      await seconds(120)
      expect(requests[before]?.get('memory')).toBe('true')
    })

    it('five_minute_interval_uses_small_batches_except_memory', async () => {
      respond = () => batch({ items: photoList('a', 4) })
      await start({ interval_seconds: 300 })
      expect(requests.map((q) => q.get('limit'))).toEqual(['30', '10'])
    })

    it('new_photos_go_before_remaining_shuffle', async () => {
      respond = (q) =>
        q.has('since')
          ? batch({
              items: photoList('new', 4),
              newest_at: '2026-12-19T03:30:00Z',
            })
          : batch({ items: photoList('a', 5) })
      await start()
      await seconds(30)
      expect(shownIds(show.el)).toEqual(['a2'])
      await seconds(30)
      expect(shownIds(show.el)).toEqual(['new1'])
      expect(localStorage.getItem('cgm-frame-since')).toBe(
        '2026-12-19T03:30:00Z',
      )
    })

    it('batch_without_new_photos_goes_after_remaining', async () => {
      respond = (q) =>
        batch({ items: photoList(q.has('since') ? 'b' : 'a', 4) })
      await start()
      await seconds(60)
      expect(shownIds(show.el)).toEqual(['a3'])
      await seconds(60)
      expect(shownIds(show.el)).toEqual(['b1'])
    })

    it('failure_repeats_held_photos_silently_with_growing_delay', async () => {
      await start({ interval_seconds: 10 })
      const at: number[] = []
      respond = () => {
        at.push(performance.now())
        return json(503, {})
      }
      await seconds(10 * 30)
      expect(shownIds(show.el)).toEqual(['a1'])
      await seconds(30 * 60)
      const gaps = at
        .slice(1)
        .map((t, i) => Math.round((t - (at[i] ?? 0)) / 1000))
      expect(gaps.slice(0, 8)).toEqual([5, 10, 20, 40, 80, 160, 300, 300])
      expect(notice()?.hidden).toBe(true)
      expect(shownIds(show.el)).toHaveLength(1)
      expect(show.el.querySelector('.layer.top .info')?.textContent).toBe('')
    })

    it('rejected_since_is_dropped', async () => {
      localStorage.setItem('cgm-frame-since', 'garbage')
      respond = (q) =>
        q.has('since')
          ? json(400, { error: 'request.invalidQuery' })
          : batch({ items: photoList('a', 4) })
      await start()
      await seconds(5)
      expect(shownIds(show.el)).toEqual(['a1'])
    })

    it('works_when_storage_is_blocked', async () => {
      const blocked = () => {
        throw new DOMException('denied', 'SecurityError')
      }
      const get = vi
        .spyOn(Storage.prototype, 'getItem')
        .mockImplementation(blocked)
      const set = vi
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementation(blocked)
      respond = () =>
        batch({ items: photoList('a', 4).map((p) => ({ ...p, fresh: true })) })
      await start()
      await seconds(30)
      expect(requests[1]?.get('since')).toBe(NEWEST)
      expect(requests[1]?.has('memory')).toBe(false)
      expect(shownIds(show.el)).toEqual(['a2'])
      get.mockRestore()
      set.mockRestore()
    })

    it('empty_album_shows_notice_and_asks_every_minute', async () => {
      respond = () => batch({ items: [] })
      await start()
      expect(notice()?.hidden).toBe(false)
      expect(notice()?.textContent).toBe('아직 보여 드릴 사진이 없어요')
      await seconds(59)
      expect(requests).toHaveLength(1)
      respond = () => batch({ items: photoList('a', 30) })
      await seconds(1)
      expect(requests).toHaveLength(2)
      expect(shownIds(show.el)).toEqual(['a1'])
      expect(notice()?.hidden).toBe(true)
    })

    it('not_connected_asks_for_state_check', async () => {
      respond = notConnected
      await start()
      expect(onNotConnected).toHaveBeenCalledTimes(1)
    })
  })

  describe('unseen photos after restart', () => {
    const UNSEEN = 'cgm-frame-unseen'
    const memory = { kind: 'years', n: 1 } as const
    const fresh = (count: number) =>
      photoList('new', count).map((p) => ({ ...p, fresh: true }))
    const memories = (count: number) =>
      photoList('mem', count).map((p) => ({
        ...p,
        memory,
        local_date: '2025-12-19',
      }))
    const savedIds = () => {
      const saved = localStorage.getItem(UNSEEN)
      if (saved === null) return null
      return (JSON.parse(saved) as { items: FramePhoto[] }).items.map(
        (p) => p.id,
      )
    }
    // 새로 고침이나 정전 뒤. 서버는 이미 준 새 사진과 추억을 다시 주지 않음.
    async function restart(over: Partial<FrameSettings> = {}) {
      show.stop()
      respond = () => batch({ items: photoList('b', 30) })
      await start(over)
    }
    async function shownFor(slides: number) {
      const shown: string[] = []
      for (let i = 0; i < slides; i++) {
        shown.push(...shownIds(show.el))
        await seconds(30)
      }
      return shown
    }

    it('continues_with_the_rest_and_never_repeats_shown_ones', async () => {
      respond = () => batch({ items: [...fresh(6), ...photoList('a', 20)] })
      await start()
      await seconds(30)
      expect(shownIds(show.el)).toEqual(['new2'])
      await restart()
      expect(await shownFor(6)).toEqual([
        'new3',
        'new4',
        'new5',
        'new6',
        'b1',
        'b2',
      ])
      expect(savedIds()).toBeNull()
    })

    it('restored_photos_do_not_ask_early', async () => {
      respond = () => batch({ items: fresh(10) })
      await start()
      const asked = requests.length
      await restart()
      expect(requests).toHaveLength(asked)
      await seconds(30 * 4)
      expect(requests).toHaveLength(asked)
      await seconds(30)
      expect(requests).toHaveLength(asked + 1)
    })

    it('is_saved_before_the_server_stops_sending_them', async () => {
      const set = vi.spyOn(Storage.prototype, 'setItem')
      respond = () => batch({ items: [...fresh(2), ...photoList('a', 20)] })
      await start()
      const keys = set.mock.calls.map(([key]) => key)
      set.mockRestore()
      expect(keys[0]).toBe(UNSEEN)
      expect(keys).toContain('cgm-frame-since')
      expect(keys).toContain('cgm-frame-memory-date')
    })

    it('is_written_only_when_the_list_changes', async () => {
      respond = () => batch({ items: [...fresh(2), ...photoList('a', 20)] })
      await start()
      await seconds(30)
      expect(savedIds()).toBeNull()
      const set = vi.spyOn(Storage.prototype, 'setItem')
      const remove = vi.spyOn(Storage.prototype, 'removeItem')
      await seconds(30 * 10)
      expect(shownIds(show.el)).toEqual(['a10'])
      expect(set).not.toHaveBeenCalled()
      expect(remove).not.toHaveBeenCalled()
      set.mockRestore()
      remove.mockRestore()
    })

    it('memories_stay_for_the_same_day', async () => {
      respond = () => batch({ items: [...memories(6), ...photoList('a', 9)] })
      await start()
      await restart()
      expect(shownIds(show.el)).toEqual(['mem2'])
      expect(text('.memory')).toBe('1년 전 오늘')
    })

    it('memories_are_dropped_the_next_day_but_fresh_ones_stay', async () => {
      respond = () =>
        batch({
          items: [
            ...memories(5),
            framePhoto('both', {
              memory,
              local_date: '2025-12-19',
              fresh: true,
            }),
            ...photoList('a', 9),
          ],
        })
      await start()
      clock.sync('2026-12-19T22:00:00Z', 540)
      await restart()
      expect(shownIds(show.el)).toEqual(['both'])
      expect(text('.memory')).toBe('')
      await seconds(30)
      expect(shownIds(show.el)).toEqual(['b1'])
    })

    it('starting_at_night_judges_memories_in_the_morning', async () => {
      respond = () =>
        batch({ items: [...memories(5), ...fresh(5), ...photoList('a', 9)] })
      await start()
      clock.sync('2026-12-19T14:00:00Z', 540)
      await restart({ night_enabled: true })
      expect(stageHidden()).toBe(true)
      expect(savedIds()).toHaveLength(9)
      clock.sync('2026-12-19T22:00:00Z', 540)
      show.unreachable()
      await flush()
      expect(shownIds(show.el)).toEqual(['new1'])
    })

    it('other_scope_drops_them', async () => {
      respond = () => batch({ items: [...fresh(6), ...photoList('a', 9)] })
      await start()
      await restart({ scope: 'album', album_id: 'x' })
      expect(shownIds(show.el)).toEqual(['b1'])
      expect(savedIds()).toBeNull()
    })

    it('scope_change_while_running_clears_them', async () => {
      respond = () => batch({ items: [...fresh(6), ...photoList('a', 9)] })
      await start()
      expect(savedIds()).toHaveLength(5)
      respond = () => json(503, {})
      show.update(frameSettings({ scope: 'album', album_id: 'x' }), 'ko')
      expect(savedIds()).toBeNull()
    })

    const scope = JSON.stringify(['all', null, [], false])
    it.each([
      ['not_json', '{"scope":'],
      ['null', 'null'],
      ['no_items', JSON.stringify({ scope })],
      ['broken_items', JSON.stringify({ scope, items: [null, 1, {}] })],
      [
        'old_shape',
        JSON.stringify({ scope, items: [{ id: 'x', fresh: true }] }),
      ],
      [
        'broken_babies',
        JSON.stringify({
          scope,
          items: [{ ...framePhoto('x'), fresh: true, babies: [{}] }],
        }),
      ],
    ])('broken_value_is_ignored_%s', async (_name, value) => {
      localStorage.setItem(UNSEEN, value)
      await start()
      expect(shownIds(show.el)).toEqual(['a1'])
      expect(savedIds()).toBeNull()
    })

    it('rest_goes_before_a_batch_with_newer_photos', async () => {
      respond = () =>
        batch({ items: [...fresh(2), ...memories(1), ...photoList('a', 2)] })
      await start()
      // 남은 새 사진이 바퀴 사진으로 또 옴
      respond = (q) =>
        q.get('since') === NEWEST
          ? batch({
              items: [
                framePhoto('late', { fresh: true }),
                framePhoto('b1'),
                framePhoto('mem1'),
                framePhoto('a2'),
                ...photoList('c', 9),
              ],
              newest_at: '2026-12-19T03:30:00Z',
            })
          : batch({ items: photoList('d', 30) })
      await seconds(30)
      expect(shownIds(show.el)).toEqual(['new2'])
      expect(savedIds()).toEqual(['mem1', 'late'])
      await seconds(30)
      expect(text('.memory')).toBe('1년 전 오늘')
      expect(await shownFor(5)).toEqual(['mem1', 'late', 'b1', 'a2', 'c1'])
    })

    it('repeated_as_ordinary_while_images_fail_stays_saved', async () => {
      respond = () => batch({ items: [...fresh(6), ...photoList('a', 9)] })
      await start()
      decode.set(() => Promise.reject(new Error()))
      respond = () =>
        batch({ items: [...photoList('b', 5), ...photoList('new', 6)] })
      await seconds(30)
      // 안 열리는 사진보다 새 묶음이 먼저
      expect(savedIds()?.sort()).toEqual([
        'new2',
        'new3',
        'new4',
        'new5',
        'new6',
      ])
      decode.set(() => Promise.resolve())
      await seconds(5)
      expect(shownIds(show.el)).toEqual(['b1'])
      await seconds(600)
      expect(savedIds()).toBeNull()
    })

    it('going_back_does_not_save_shown_photos_again', async () => {
      respond = () => batch({ items: [...fresh(6), ...photoList('a', 9)] })
      await start()
      await tap('right')
      await tap('right')
      await tap('left')
      await tap('left')
      expect(shownIds(show.el)).toEqual(['new1'])
      expect(savedIds()).toEqual(['new4', 'new5', 'new6'])
      await tap('right')
      expect(shownIds(show.el)).toEqual(['new2'])
      await tap('right')
      expect(shownIds(show.el)).toEqual(['new3'])
      expect(savedIds()).toEqual(['new4', 'new5', 'new6'])
    })

    it('memory_shown_earlier_as_ordinary_is_still_saved', async () => {
      respond = () =>
        batch({ items: [...photoList('mem', 2), ...photoList('a', 9)] })
      await start()
      respond = () => batch({ items: [...memories(2), ...photoList('b', 9)] })
      await seconds(30 * 7)
      expect(requests).toHaveLength(2)
      expect(savedIds()).toEqual(['mem1', 'mem2'])
    })

    it('queued_photo_that_returns_as_a_memory_keeps_its_place_and_label', async () => {
      respond = () =>
        batch({
          items: [
            ...photoList('a', 2),
            framePhoto('mem1'),
            framePhoto('mem2', { fresh: true }),
            framePhoto('a3'),
          ],
        })
      localStorage.setItem('cgm-frame-memory-date', '2026-12-19')
      await start()
      expect(requests[0]?.has('memory')).toBe(false)
      // 자정이 지나 추억 요청. 새 사진은 없음
      clock.sync('2026-12-19T15:00:00Z', 540)
      respond = (q) =>
        batch({
          items: q.has('memory')
            ? [
                ...memories(3).map((p) => ({ ...p, local_date: '2025-12-20' })),
                ...photoList('b', 9),
              ]
            : photoList('c', 30),
        })
      await seconds(30)
      expect(shownIds(show.el)).toEqual(['a2'])
      expect(savedIds()).toEqual(['mem1', 'mem2', 'mem3'])
      const saved = JSON.parse(localStorage.getItem(UNSEEN) ?? '') as {
        items: FramePhoto[]
      }
      expect(saved.items.map((p) => p.fresh)).toEqual([false, true, false])
      await seconds(30)
      expect(shownIds(show.el)).toEqual(['mem1'])
      expect(text('.memory')).toBe('1년 전 오늘')
      expect(await shownFor(4)).toEqual(['mem1', 'mem2', 'a3', 'mem3'])
    })

    it('photo_that_becomes_a_memory_while_failing_to_open_stays_saved', async () => {
      let late: (r: Response) => void = () => undefined
      respond = (q) =>
        q.has('since')
          ? new Promise((r) => (late = r))
          : batch({ items: [framePhoto('a1'), framePhoto('mem1')] })
      await start()
      let fail: (e: Error) => void = () => undefined
      decode.set(() => new Promise((_, reject) => (fail = reject)))
      await seconds(30)
      respond = () => json(503, {})
      late(batch({ items: memories(1) }))
      await flush()
      expect(savedIds()).toEqual(['mem1'])
      fail(new Error())
      await flush()
      expect(savedIds()).toEqual(['mem1'])
      decode.set(() => Promise.resolve())
      await seconds(5)
      expect(shownIds(show.el)).toEqual(['mem1'])
      expect(text('.memory')).toBe('1년 전 오늘')
    })

    it('ordinary_photos_are_cut_first_when_the_queue_is_full', async () => {
      respond = () => batch({ items: [...fresh(20), ...photoList('a', 10)] })
      await start()
      decode.set(() => Promise.reject(new Error()))
      let n = 0
      respond = () => batch({ items: photoList(`b${String(n++)}-`, 30) })
      await seconds(600)
      expect(n).toBeGreaterThan(5)
      expect(savedIds()).toHaveLength(19)
    })

    it('saved_photos_are_bounded', async () => {
      await start()
      decode.set(() => Promise.reject(new Error()))
      let n = 0
      respond = () =>
        batch({
          items: photoList(`n${String(n++)}-`, 30).map((p) => ({
            ...p,
            fresh: true,
          })),
        })
      await seconds(600)
      expect(n).toBeGreaterThan(5)
      expect(savedIds()?.length).toBeGreaterThan(90)
      expect(savedIds()?.length).toBeLessThanOrEqual(100)
    })

    it('photos_deleted_meanwhile_give_way', async () => {
      respond = () => batch({ items: [...fresh(8), ...photoList('a', 9)] })
      await start()
      decode.set((src) =>
        src.includes('/new') ? Promise.reject(new Error()) : Promise.resolve(),
      )
      await restart()
      await seconds(60)
      expect(shownIds(show.el)[0]).toMatch(/^b/)
      await seconds(3600)
      expect(savedIds()).toBeNull()
    })

    describe('that fail to open', () => {
      const tall = { width: 300, height: 400 }
      const tries = (id: string) =>
        decode.calls.filter((src) => src.includes(`/${id}/`)).length
      // 새 사진과 추억은 첫 응답에만.
      function first(items: FramePhoto[]) {
        let n = 0
        respond = () =>
          batch({
            items: n++ === 0 ? items : photoList(`c${String(n)}-`, 20),
          })
      }
      // 처음 몇 번만 안 열리는 사진.
      function failing(times: Record<string, number>) {
        decode.set((src) => {
          const id = Object.keys(times).find((k) => src.includes(`/${k}/`))
          return id !== undefined && tries(id) <= (times[id] ?? 0)
            ? Promise.reject(new Error())
            : Promise.resolve()
        })
      }

      it.each([
        ['new2', () => fresh(3)],
        ['mem2', () => memories(3)],
      ])('%s_opens_at_the_next_turn', async (id, unseen) => {
        const [before, , after] = unseen()
        first([...unseen(), ...photoList('a', 20)])
        failing({ [id]: 1 })
        await start()
        await seconds(30)
        expect(shownIds(show.el)).toEqual([after?.id])
        expect(savedIds()).toEqual([id])
        await seconds(30)
        expect(await shownFor(2)).toEqual([id, 'a1'])
        expect(before && tries(before.id)).toBe(1)
        expect(tries(id)).toBe(2)
        expect(savedIds()).toBeNull()
      })

      it('are_dropped_after_the_second_failure', async () => {
        first([...fresh(3), ...photoList('a', 20)])
        failing({ new2: Infinity })
        await start()
        expect(await shownFor(4)).toEqual(['new1', 'new3', 'a1', 'a2'])
        expect(savedIds()).toBeNull()
        await seconds(3600)
        expect(tries('new2')).toBe(2)
      })

      it('are_dropped_even_if_every_batch_repeats_them_as_ordinary', async () => {
        let n = 0
        respond = () => {
          n++
          return batch({
            items: [
              framePhoto(`n${String(n)}`, { fresh: true }),
              framePhoto('new1', { fresh: n === 1 }),
              framePhoto('a1'),
            ],
            newest_at: `2026-12-19T03:00:00.${String(n).padStart(6, '0')}Z`,
          })
        }
        failing({ new1: Infinity })
        await start()
        await seconds(3600)
        expect(n).toBeGreaterThan(100)
        expect(tries('new1')).toBe(2)
      })

      it('ordinary_photos_are_dropped_after_one_failure', async () => {
        failing({ a2: 1 })
        await start()
        expect(await shownFor(4)).toEqual(['a1', 'a3', 'a4', 'a5'])
        expect(tries('a2')).toBe(1)
      })

      it('shown_photos_put_back_by_going_back_are_dropped_at_once', async () => {
        first([...fresh(3), ...photoList('a', 20)])
        await start()
        await tap('right')
        await tap('left')
        failing({ new2: Infinity })
        await tap('right')
        expect(shownIds(show.el)).toEqual(['new3'])
        await tap('right')
        expect(shownIds(show.el)).toEqual(['a1'])
        expect(tries('new2')).toBe(2)
      })

      it('one_of_a_pair_joins_the_next_one', async () => {
        first([
          ...fresh(4).map((p) => ({ ...p, ...tall })),
          ...photoList('a', 20),
        ])
        failing({ new1: 1 })
        await start()
        expect(shownIds(show.el)).toEqual(['new2'])
        expect(savedIds()).toEqual(['new1', 'new3', 'new4'])
        await seconds(30)
        expect(shownIds(show.el)).toEqual(['new1', 'new3'])
        await seconds(30)
        expect(shownIds(show.el)).toEqual(['new4'])
      })

      it('one_of_a_pair_is_dropped_after_the_second_failure', async () => {
        first([
          ...fresh(4).map((p) => ({ ...p, ...tall })),
          ...photoList('a', 20),
        ])
        failing({ new1: Infinity })
        await start()
        expect(await shownFor(4)).toEqual(['new2', 'new3', 'new4', 'a1'])
        expect(tries('new1')).toBe(2)
      })

      it('continue_after_restart', async () => {
        first([...fresh(4), ...photoList('a', 20)])
        failing({ new2: 1 })
        await start()
        await seconds(30)
        expect(shownIds(show.el)).toEqual(['new3'])
        await restart()
        expect(await shownFor(3)).toEqual(['new2', 'new4', 'b1'])
      })

      it('five_in_a_row_all_come_back', async () => {
        first([...fresh(8), ...photoList('a', 20)])
        failing({ new2: 1, new3: 1, new4: 1, new5: 1, new6: 1 })
        await start()
        await seconds(30)
        // 하나뿐인 지난 사진이 지금 화면이라 그대로
        expect(shownIds(show.el)).toEqual(['new1'])
        expect(savedIds()).toHaveLength(7)
        await seconds(5)
        const shown = await shownFor(60)
        for (const { id } of fresh(8).slice(1)) {
          expect(shown.filter((s) => s === id)).toHaveLength(1)
        }
        expect(savedIds()).toBeNull()
      })

      it('stay_while_nothing_opens_if_the_server_still_has_them', async () => {
        respond = () => batch({ items: fresh(6) })
        await start()
        decode.set(() => Promise.reject(new Error()))
        // 묶음마다 순서가 달라 맨 앞 사진도 바뀜
        let n = 0
        respond = () => {
          const at = 1 + (n++ % 5)
          const items = photoList('new', 6)
          return batch({ items: [...items.slice(at), ...items.slice(0, at)] })
        }
        await seconds(1200)
        expect(tries('new2')).toBeGreaterThan(2)
        expect(savedIds()).toHaveLength(5)
      })

      it('several_deleted_ones_never_ask_forever', async () => {
        const dead = (id: string) => framePhoto(id, { fresh: true })
        first([
          framePhoto('first'),
          ...['d1', 'd2', 'd3', 'd4'].map(dead),
          framePhoto('a1'),
          dead('d5'),
          ...photoList('b', 20),
        ])
        const ids = ['d1', 'd2', 'd3', 'd4', 'd5']
        failing(Object.fromEntries(ids.map((id) => [id, Infinity])))
        await start()
        await seconds(3600)
        for (const id of ids) expect(tries(id)).toBeLessThanOrEqual(3)
        expect(savedIds()).toBeNull()
      })

      it('one_that_never_loads_delays_two_turns_only', async () => {
        first([...fresh(2), ...photoList('a', 20)])
        decode.set((src) =>
          src.includes('/new2/')
            ? new Promise(() => undefined)
            : Promise.resolve(),
        )
        await start()
        await seconds(59)
        expect(shownIds(show.el)).toEqual(['new1'])
        await seconds(1)
        expect(shownIds(show.el)).toEqual(['a1'])
        await seconds(59)
        expect(shownIds(show.el)).toEqual(['a1'])
        await seconds(1)
        expect(await shownFor(3)).toEqual(['a2', 'a3', 'a4'])
        expect(tries('new2')).toBe(2)
      })
    })
  })

  describe('settings', () => {
    it('interval_and_info_apply_to_current_photo', async () => {
      await start()
      await seconds(8)
      show.update(
        frameSettings({ interval_seconds: 10, show_info: false }),
        'ko',
      )
      expect(show.el.classList.contains('no-info')).toBe(true)
      await seconds(1)
      expect(shownIds(show.el)).toEqual(['a1'])
      await seconds(1)
      expect(shownIds(show.el)).toEqual(['a2'])
      // 이미 지난 간격이면 곧 다음
      show.update(frameSettings({ interval_seconds: 60 }), 'ko')
      await seconds(20)
      show.update(frameSettings({ interval_seconds: 10 }), 'ko')
      await seconds(1)
      expect(shownIds(show.el)).toEqual(['a3'])
    })

    it('same_settings_do_not_restart_interval', async () => {
      await start()
      await seconds(20)
      show.update(frameSettings(), 'ko')
      await seconds(10)
      expect(shownIds(show.el)).toEqual(['a2'])
    })

    it('scope_change_discards_queue_and_stale_batch', async () => {
      await start()
      let late: (r: Response) => void = () => undefined
      respond = () => new Promise((r) => (late = r))
      show.update(frameSettings({ scope: 'album', album_id: 'x' }), 'ko')
      await flush()
      const stale = late
      respond = () => batch({ items: photoList('c', 4) })
      show.update(frameSettings({ scope: 'album', album_id: 'y' }), 'ko')
      await flush()
      stale(batch({ items: photoList('b', 4) }))
      await flush()
      expect(shownIds(show.el)).toEqual(['c1'])
      await tap('left')
      expect(shownIds(show.el)).toEqual(['c1'])
      await seconds(30 * 6)
      expect(decode.calls.filter((src) => src.includes('/b'))).toEqual([])
    })
  })

  describe('night', () => {
    it('goes_black_and_stops_requests_then_resumes', async () => {
      await start({ night_enabled: true })
      expect(stageHidden()).toBe(false)
      clock.sync('2026-12-19T13:00:00Z', 540)
      show.unreachable()
      expect(stageHidden()).toBe(true)
      const asked = requests.length
      const decoded = decode.calls.length
      await seconds(3600)
      await tap('right')
      expect(requests).toHaveLength(asked)
      expect(decode.calls).toHaveLength(decoded)
      clock.sync('2026-12-19T22:00:00Z', 540)
      show.unreachable()
      await flush()
      expect(stageHidden()).toBe(false)
      expect(shownIds(show.el)).toEqual(['a2'])
    })

    it('starting_at_night_asks_for_nothing', async () => {
      clock.sync('2026-12-19T14:00:00Z', 540)
      await start({ night_enabled: true })
      await seconds(60)
      expect(stageHidden()).toBe(true)
      expect(requests).toHaveLength(0)
    })
  })

  describe('info', () => {
    it('names_are_plain_text', async () => {
      const name = '<img src=x onerror=alert(1)>'
      const babies = [{ name, birth_date: '2026-05-19' }]
      respond = () => batch({ items: [framePhoto('a1', { babies })] })
      await start()
      expect(text('.people')).toBe(`${name} 7개월`)
      expect(show.el.querySelectorAll('img')).toHaveLength(4)
    })

    it('each_photo_of_a_pair_has_its_own_names', async () => {
      const portrait = { width: 300, height: 400 }
      const harin = { name: '하린', birth_date: '2025-10-19' }
      const haon = { name: '하온', birth_date: '2023-01-19' }
      respond = () =>
        batch({
          items: [
            framePhoto('p1', { ...portrait, babies: [harin, haon] }),
            framePhoto('p2', {
              ...portrait,
              babies: [harin],
              local_date: '2026-05-19',
            }),
          ],
        })
      await start()
      const names = [...show.el.querySelectorAll('.layer.top .cell')].map(
        (cell) =>
          [...cell.querySelectorAll('.person')].map((p) => p.textContent),
      )
      expect(names).toEqual([
        ['하린 1살 2개월', '하온 3살 11개월'],
        ['하린 7개월'],
      ])
    })

    it('photo_date_and_caption_are_not_shown', async () => {
      respond = () => batch({ items: [framePhoto('a1', { caption: '설명' })] })
      await start()
      expect(text('.info')).toBe('')
    })

    it('background_accepts_only_hex_colors', async () => {
      respond = () =>
        batch({
          items: [
            framePhoto('a1', { dominant_color: '#ff8040' }),
            framePhoto('a2', { dominant_color: 'url(/x)' }),
          ],
        })
      await start()
      const background = () =>
        show.el.querySelector<HTMLElement>('.layer.top .cell')?.style
          .backgroundColor
      expect(background()).toBe('rgb(64, 32, 16)')
      await seconds(30)
      expect(background()).toBe('')
    })

    it('memory_label_is_gone_once_the_day_changes', async () => {
      const memory = { kind: 'years', n: 1 } as const
      const items = ['a1', 'a2'].map((id) =>
        framePhoto(id, { memory, local_date: '2025-12-19' }),
      )
      respond = (q) => (q.has('since') ? json(503, {}) : batch({ items }))
      await start()
      expect(text('.memory')).toBe('1년 전 오늘')
      clock.sync('2026-12-19T15:00:00Z', 540)
      // 1분마다의 상태 조회
      show.unreachable()
      expect(shownIds(show.el)).toEqual(['a1'])
      expect(text('.memory')).toBe('')
      await seconds(30)
      expect(shownIds(show.el)).toEqual(['a2'])
      expect(text('.memory')).toBe('')
    })
  })

  describe('clock', () => {
    it('appears_with_the_first_photo', async () => {
      let late: (r: Response) => void = () => undefined
      respond = () => new Promise((r) => (late = r))
      await start()
      expect(clockEl()?.hidden).toBe(true)
      late(batch({ items: photoList('a', 5) }))
      await flush()
      expect(clockEl()?.hidden).toBe(false)
      expect(clockText()).toEqual(['12월 19일 토요일', '12:00'])
    })

    it('turns_at_the_minute_and_rolls_over_midnight', async () => {
      clock.sync('2026-12-19T14:58:40Z', 540)
      await start()
      await seconds(19)
      expect(clockText()).toEqual(['12월 19일 토요일', '23:58'])
      await seconds(1)
      expect(clockText()).toEqual(['12월 19일 토요일', '23:59'])
      await seconds(60)
      expect(clockText()).toEqual(['12월 20일 일요일', '00:00'])
    })

    it('follows_server_time_and_language_at_the_next_state', async () => {
      await start()
      clock.sync('2026-12-19T04:30:58Z', 540)
      show.update(frameSettings(), 'en')
      expect(clockText()).toEqual(['Saturday, Dec 19', '13:30'])
      await seconds(2)
      expect(clockText()).toEqual(['Saturday, Dec 19', '13:31'])
    })

    it('stands_alone_at_night', async () => {
      clock.sync('2026-12-19T14:00:00Z', 540)
      await start({ night_enabled: true })
      expect(stageHidden()).toBe(true)
      expect(clockEl()?.hidden).toBe(false)
      expect(clockEl()?.classList.contains('night')).toBe(true)
      await seconds(60)
      expect(clockText()).toEqual(['12월 19일 토요일', '23:01'])
      clock.sync('2026-12-19T22:00:00Z', 540)
      show.unreachable()
      await flush()
      expect(clockEl()?.classList.contains('night')).toBe(false)
      expect(clockEl()?.hidden).toBe(false)
    })

    it('night_begins_and_ends_with_the_clock_without_a_state_check', async () => {
      clock.sync('2026-12-19T12:59:30Z', 540)
      await start({ night_enabled: true })
      await seconds(29)
      expect(stageHidden()).toBe(false)
      await seconds(1)
      expect(clockText()[1]).toBe('22:00')
      expect(stageHidden()).toBe(true)
      await seconds(9 * 3600)
      expect(clockText()[1]).toBe('07:00')
      expect(stageHidden()).toBe(false)
    })

    it('memory_label_leaves_when_the_date_turns', async () => {
      const memory = { kind: 'years', n: 1 } as const
      const a1 = framePhoto('a1', { memory, local_date: '2025-12-19' })
      respond = () => batch({ items: [a1] })
      clock.sync('2026-12-19T14:59:40Z', 540)
      await start()
      expect(text('.memory')).toBe('1년 전 오늘')
      await seconds(20)
      expect(clockText()[0]).toBe('12월 20일 일요일')
      expect(text('.memory')).toBe('')
    })

    it('hidden_with_info_turned_off_day_and_night', async () => {
      await start({ show_info: false, night_enabled: true })
      expect(clockEl()?.hidden).toBe(true)
      clock.sync('2026-12-19T14:00:00Z', 540)
      show.unreachable()
      expect(stageHidden()).toBe(true)
      expect(clockEl()?.hidden).toBe(true)
      show.update(frameSettings({ night_enabled: true }), 'ko')
      expect(clockEl()?.hidden).toBe(false)
    })

    it('gives_way_to_the_no_photos_notice', async () => {
      respond = () => batch({ items: [] })
      await start()
      expect(notice()?.hidden).toBe(false)
      expect(clockEl()?.hidden).toBe(true)
    })
  })

  describe('fit', () => {
    const HASH = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj'
    const wide = { width: 4000, height: 3000 }
    const tall = { width: 3000, height: 4000 }
    let drawn: number
    let spies: { mockRestore: () => void }[]

    const cells = () => [
      ...show.el.querySelectorAll<HTMLElement>(
        '.layer.top .cell:not([hidden])',
      ),
    ]
    const fitOf = (cell: HTMLElement | undefined) => {
      const style = cell?.querySelector('img')?.style
      return [
        style?.getPropertyValue('object-fit'),
        style?.getPropertyValue('object-position'),
      ]
    }
    const blurred = (cell: HTMLElement | undefined) => {
      const canvas = cell?.querySelector<HTMLCanvasElement>('canvas.backdrop')
      const shade = cell?.querySelector<HTMLElement>('.shade')
      expect(canvas?.hidden).toBe(shade?.hidden)
      return canvas?.hidden === false
    }

    beforeEach(() => {
      drawn = 0
      // jsdom 은 배치 계산 없음. 칸 크기는 frame.css 대로 화면을 보이는 칸 수로 나눔.
      const rect = vi
        .spyOn(Element.prototype, 'getBoundingClientRect')
        .mockImplementation(function (this: Element) {
          const W = window.innerWidth
          const H = window.innerHeight
          // 숨긴 요소 안(밤의 무대)은 크기 0.
          if (this.closest('[hidden]'))
            return { width: 0, height: 0 } as DOMRect
          if (!this.classList.contains('cell'))
            return { width: W, height: H } as DOMRect
          const n = [...(this.parentElement?.children ?? [])].filter((el) =>
            el.matches('.cell:not([hidden])'),
          ).length
          return (
            W > H ? { width: W / n, height: H } : { width: W, height: H / n }
          ) as DOMRect
        })
      // jsdom 은 canvas 미구현.
      const ctx = {
        createImageData: (w: number, h: number) => ({
          data: new Uint8ClampedArray(w * h * 4),
        }),
        putImageData: () => {
          drawn++
        },
      }
      const canvas = vi
        .spyOn(HTMLCanvasElement.prototype, 'getContext')
        .mockReturnValue(ctx as unknown as RenderingContext)
      spies = [rect, canvas]
    })

    afterEach(() => {
      spies.forEach((spy) => {
        spy.mockRestore()
      })
    })

    it('small_crop_fills_the_cell', async () => {
      respond = () =>
        batch({ items: [framePhoto('a1', { ...wide, blurhash: HASH })] })
      await start()
      expect(fitOf(cells()[0])).toEqual(['cover', '50% 35%'])
      expect(blurred(cells()[0])).toBe(false)
    })

    it('large_crop_shows_blurred_backdrop', async () => {
      respond = () =>
        batch({ items: [framePhoto('a1', { ...tall, blurhash: HASH })] })
      await start()
      expect(fitOf(cells()[0])).toEqual(['contain', ''])
      expect(blurred(cells()[0])).toBe(true)
      expect(drawn).toBe(1)
    })

    it('blur_fill_off_uses_color', async () => {
      const photo = framePhoto('a1', {
        ...tall,
        blurhash: HASH,
        dominant_color: '#ff8040',
      })
      respond = () => batch({ items: [photo] })
      await start({ blur_fill: false })
      expect(fitOf(cells()[0])).toEqual(['contain', ''])
      expect(blurred(cells()[0])).toBe(false)
      expect(cells()[0]?.style.backgroundColor).toBe('rgb(64, 32, 16)')
      // 다음 상태 조회 때 지금 사진에도 반영
      show.update(frameSettings({ blur_fill: true }), 'ko')
      expect(blurred(cells()[0])).toBe(true)
      show.update(frameSettings({ blur_fill: false }), 'ko')
      expect(blurred(cells()[0])).toBe(false)
    })

    it('bad_blurhash_falls_back_to_color', async () => {
      // 정사각형이라 짝 없이 contain
      const square = { width: 1000, height: 1000 }
      const old = { ...framePhoto('a2', square), blurhash: undefined }
      respond = () =>
        batch({
          items: [
            framePhoto('a1', {
              ...tall,
              blurhash: 'x',
              dominant_color: '#ff8040',
            }),
            old as unknown as FramePhoto,
          ],
        })
      await start()
      expect(shownIds(show.el)).toEqual(['a1'])
      expect(fitOf(cells()[0])).toEqual(['contain', ''])
      expect(blurred(cells()[0])).toBe(false)
      expect(cells()[0]?.style.backgroundColor).toBe('rgb(64, 32, 16)')
      // 옛 서버 응답(blurhash 없음)
      await seconds(30)
      expect(shownIds(show.el)).toEqual(['a2'])
      expect(blurred(cells()[0])).toBe(false)
    })

    it('fit_follows_resize', async () => {
      respond = () =>
        batch({ items: [framePhoto('a1', { ...wide, blurhash: HASH })] })
      await start()
      expect(fitOf(cells()[0])).toEqual(['cover', '50% 35%'])
      window.innerWidth = 800
      window.innerHeight = 1280
      window.dispatchEvent(new Event('resize'))
      expect(fitOf(cells()[0])).toEqual(['contain', ''])
      expect(blurred(cells()[0])).toBe(true)
    })

    it('night_change_applies_when_the_night_ends', async () => {
      respond = () =>
        batch({ items: [framePhoto('a1', { ...tall, blurhash: HASH })] })
      await start({ night_enabled: true, blur_fill: false })
      expect(blurred(cells()[0])).toBe(false)
      clock.sync('2026-12-19T13:00:00Z', 540)
      show.unreachable()
      expect(stageHidden()).toBe(true)
      // 밤에는 칸 크기 0 이라 그대로
      show.update(frameSettings({ night_enabled: true, blur_fill: true }), 'ko')
      clock.sync('2026-12-19T22:00:00Z', 540)
      show.unreachable()
      // 다음 사진을 기다리지 않고
      expect(stageHidden()).toBe(false)
      expect(shownIds(show.el)).toEqual(['a1'])
      expect(blurred(cells()[0])).toBe(true)
    })

    it('paired_photos_fit_their_half', async () => {
      respond = () =>
        batch({
          items: [framePhoto('p1', tall), framePhoto('p2', tall)],
        })
      await start()
      expect(shownIds(show.el)).toEqual(['p1', 'p2'])
      expect(cells().map(fitOf)).toEqual([
        ['cover', '50% 35%'],
        ['cover', '50% 35%'],
      ])
    })
  })

  it('stop_ignores_late_decode_and_batch', async () => {
    await start()
    let done: () => void = () => undefined
    decode.set(() => new Promise((r) => (done = r)))
    await seconds(30)
    show.stop()
    const html = show.el.innerHTML
    done()
    await flush()
    await seconds(600)
    expect(show.el.innerHTML).toBe(html)
    expect(requests).toHaveLength(1)
  })
})
