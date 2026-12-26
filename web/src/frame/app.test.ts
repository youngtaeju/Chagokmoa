import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FrameState } from '@/api/types'
import { json, mockFetch } from '@/test/fetch'
import {
  activeState,
  flush,
  mockDecode,
  notConnected,
  framePhoto,
  photoList,
  shownIds,
  watchTimers,
} from '@/test/frame'
import { startFrame } from './app'

type Reply = (req: Request) => Response | Promise<Response>

const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000)
const pending = (code: string) =>
  json(200, {
    status: 'pending',
    code,
    expires_at: '2026-12-19T03:10:00Z',
  } satisfies FrameState)

describe('startFrame', () => {
  let root: HTMLElement
  let stop: () => void
  let state: Reply
  let pairing: Reply
  let photos: Reply
  let decode: ReturnType<typeof mockDecode>
  let timers: ReturnType<typeof watchTimers>
  let count: { state: number; pairing: number; photos: number }
  const reload = vi.fn<() => void>()

  const start = async () => {
    stop = startFrame(root, { reload })
    await flush()
  }
  const code = () => root.querySelector('.code')?.textContent
  const connecting = () => root.textContent === '연결 중'

  beforeEach(() => {
    vi.useFakeTimers()
    timers = watchTimers()
    localStorage.clear()
    reload.mockClear()
    window.innerWidth = 1280
    window.innerHeight = 800
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('ko-KR')
    document.documentElement.lang = ''
    root = document.createElement('div')
    document.body.replaceChildren(root)
    decode = mockDecode()
    count = { state: 0, pairing: 0, photos: 0 }
    state = () => json(200, activeState())
    pairing = () => json(201, { code: '123456', expires_at: 'x' })
    photos = () =>
      json(200, {
        items: photoList('a', 30),
        newest_at: '2026-12-19T02:00:00Z',
      })
    const counted = (key: keyof typeof count, reply: () => Reply) => {
      return (req: Request) => {
        count[key]++
        expect(req.headers.get('X-Requested-With')).toBe('Chagokmoa')
        return reply()(req)
      }
    }
    mockFetch({
      'GET /api/frame/state': counted('state', () => state),
      'POST /api/frame/pairing': counted('pairing', () => pairing),
      'GET /api/frame/photos': counted('photos', () => photos),
    })
  })

  afterEach(() => {
    stop()
    timers.restore()
    const left = vi.getTimerCount()
    vi.useRealTimers()
    vi.restoreAllMocks()
    expect(left).toBe(0)
    expect(timers.delays.filter((ms) => !(ms >= 1000))).toEqual([])
  })

  describe('pairing', () => {
    it('shows_code_then_first_photo_once_approved', async () => {
      state = notConnected
      await start()
      expect(code()).toBe('123456')
      expect(root.textContent).toContain('설정 → 디지털 액자')
      state = () => pending('123456')
      await seconds(3)
      expect(count).toMatchObject({ state: 2, pairing: 1 })
      expect(document.documentElement.lang).toBe('')
      state = () => json(200, activeState())
      await seconds(3)
      expect(shownIds(root)).toEqual(['a1'])
      expect(code()).toBeUndefined()
      expect(document.documentElement.lang).toBe('ko')
    })

    it('expired_code_is_replaced', async () => {
      state = notConnected
      await start()
      state = () => pending('123456')
      await seconds(600)
      pairing = () => json(201, { code: '777777', expires_at: 'x' })
      state = notConnected
      await seconds(3)
      expect(code()).toBe('777777')
      expect(count.pairing).toBe(2)
      expect(root.querySelectorAll('.code')).toHaveLength(1)
    })

    it('browser_without_cookie_does_not_use_up_pending_slots', async () => {
      state = notConnected
      await start()
      await seconds(600)
      expect(count.pairing).toBeGreaterThan(5)
      expect(count.pairing).toBeLessThan(20)
      expect(code()).toBe('123456')
      // 쿠키가 살아나면 간격도 처음부터
      state = () => pending('123456')
      await seconds(3)
      state = notConnected
      const before = count.pairing
      await seconds(3)
      expect(count.pairing).toBe(before + 1)
    })

    it('waiting_frame_shows_existing_code_without_new_pairing', async () => {
      state = () => pending('222333')
      await start()
      expect(code()).toBe('222333')
      expect(count.pairing).toBe(0)
    })

    it('code_stays_while_server_is_unreachable', async () => {
      state = () => pending('222333')
      await start()
      state = () => json(502, {})
      await seconds(60)
      expect(code()).toBe('222333')
      expect(count.pairing).toBe(0)
    })

    it('too_many_pending_waits_thirty_seconds', async () => {
      state = notConnected
      pairing = () => json(409, { error: 'frame.tooManyPending' })
      await start()
      expect(code()).toBeUndefined()
      expect(root.textContent).toBe(
        '연결을 기다리는 액자가 많아요\n잠시 뒤 다시 시도할게요',
      )
      pairing = () => json(201, { code: '123456', expires_at: 'x' })
      await seconds(29)
      expect(count.pairing).toBe(1)
      await seconds(1)
      expect(code()).toBe('123456')
    })

    it('already_connected_checks_state_again', async () => {
      state = notConnected
      pairing = () => {
        state = () => json(200, activeState())
        return json(409, { error: 'frame.alreadyConnected' })
      }
      await start()
      expect(code()).toBeUndefined()
      await seconds(3)
      expect(shownIds(root)).toEqual(['a1'])
      expect(count.pairing).toBe(1)
    })
  })

  describe('unreachable server', () => {
    const failures: [string, Reply][] = [
      ['network_error', () => Promise.reject(new TypeError('offline'))],
      ['server_error', () => json(503, { error: 'server.internal' })],
      ['login_page', () => new Response('<html>login</html>')],
      ['other_401', () => json(401, { error: 'auth.unauthenticated' })],
      ['html_401', () => new Response('<html></html>', { status: 401 })],
      ['unknown_json', () => json(200, { ok: true })],
      ['bad_server_now', () => json(200, activeState({}, 'soon'))],
    ]
    it.each(failures)('%s_is_not_a_disconnect', async (_name, reply) => {
      state = reply
      await start()
      expect(connecting()).toBe(true)
      await seconds(4)
      expect(count.state).toBe(1)
      await seconds(1)
      expect(count.state).toBe(2)
      await seconds(10)
      expect(count.state).toBe(3)
      state = () => json(200, activeState())
      await seconds(20)
      expect(shownIds(root)).toEqual(['a1'])
      expect(count.pairing).toBe(0)
    })

    it('hanging_request_times_out', async () => {
      state = (req) =>
        new Promise((_, reject) => {
          req.signal.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'))
          })
        })
      await start()
      await seconds(15)
      expect(connecting()).toBe(true)
      state = () => json(200, activeState())
      await seconds(5)
      expect(shownIds(root)).toEqual(['a1'])
    })

    it('retry_delay_grows_to_one_minute', async () => {
      state = () => json(503, {})
      await start()
      await seconds(5 + 10 + 20 + 40)
      expect(count.state).toBe(5)
      await seconds(59)
      expect(count.state).toBe(5)
      await seconds(1)
      expect(count.state).toBe(6)
      await seconds(60)
      expect(count.state).toBe(7)
    })

    it('running_slideshow_goes_on', async () => {
      await start()
      state = () => json(503, {})
      await seconds(300)
      expect(shownIds(root)).toEqual(['a11'])
      expect(connecting()).toBe(false)
      expect(count.pairing).toBe(0)
    })
  })

  describe('outage with nothing left to show', () => {
    const offline: Reply = () => Promise.reject(new TypeError('offline'))
    const broken = () => Promise.reject(new Error())

    // 1분마다 걸리는 타이머와 시도한 이미지 수의 상한.
    async function staysCalm(minutes: number) {
      for (let i = 0; i < minutes; i++) {
        const armed = timers.delays.length
        const tried = decode.calls.length
        const asked = count.photos
        await seconds(60)
        expect(timers.delays.length - armed).toBeLessThan(60)
        expect(decode.calls.length - tried).toBeLessThan(20)
        expect(count.photos - asked).toBeLessThan(10)
      }
    }

    it('small_album_lost_before_first_photo_recovers_at_next_state_poll', async () => {
      photos = () => {
        photos = offline
        return json(200, {
          items: photoList('c', 3),
          newest_at: '2026-12-19T02:00:00Z',
        })
      }
      decode.set(broken)
      await start()
      // 상태 조회 한 번만 성공한 뒤 다시 끊김
      await seconds(60)
      state = offline
      await staysCalm(180)
      expect(root.querySelector('.notice')).toHaveProperty('hidden', false)
      expect(root.querySelector('.notice')?.textContent).toBe('연결 중')

      // 다음 상태 조회 직전에 복구. 조회 성공이 신호
      await seconds(58)
      state = () => json(200, activeState())
      photos = () =>
        json(200, {
          items: photoList('c', 3),
          newest_at: '2026-12-19T02:00:00Z',
        })
      decode.set(() => Promise.resolve())
      const polled = count.state
      await seconds(2)
      expect(count.state).toBe(polled + 1)
      await seconds(3)
      expect(shownIds(root)).toHaveLength(1)
    })

    it('deleted_photo_with_photo_api_down_stays_calm', async () => {
      photos = () => {
        photos = () => json(503, {})
        return json(200, {
          items: [framePhoto('x'), framePhoto('dead')],
          newest_at: '2026-12-19T02:00:00Z',
        })
      }
      decode.set((src) =>
        src.includes('/dead/') ? broken() : Promise.resolve(),
      )
      await start()
      expect(shownIds(root)).toEqual(['x'])
      await staysCalm(180)
      expect(shownIds(root)).toEqual(['x'])
      expect(count.photos).toBeLessThan(180 / 5 + 10)
    })
  })

  describe('disconnect', () => {
    it('returns_to_code_screen_and_slideshow_stays_silent', async () => {
      await start()
      state = notConnected
      await seconds(60)
      expect(code()).toBe('123456')
      state = () => pending('123456')
      const asked = count.photos
      await seconds(3600)
      expect(count.photos).toBe(asked)
      expect(root.querySelector('.layer')).toBeNull()
      expect(code()).toBe('123456')
    })

    it('photos_401_checks_state_without_waiting_a_minute', async () => {
      photos = () => {
        state = notConnected
        return notConnected()
      }
      await start()
      await flush()
      expect(code()).toBe('123456')
    })

    it('can_connect_and_disconnect_repeatedly', async () => {
      await start()
      for (let i = 0; i < 5; i++) {
        state = notConnected
        await seconds(60)
        expect(code()).toBe('123456')
        state = () => json(200, activeState())
        await seconds(3)
        expect(shownIds(root)).toHaveLength(1)
        expect(root.children).toHaveLength(1)
      }
      // 상태 조회 1 + 넘김 1 + 시계 1 + 받은 사진 없음
      expect(vi.getTimerCount()).toBe(3)
    })
  })

  describe('night and daily reload', () => {
    const at = (iso: string, over = {}) => {
      state = () =>
        json(200, activeState({ night_enabled: true, ...over }, iso))
    }

    it('night_is_black_and_morning_resumes', async () => {
      at('2026-12-19T12:59:30Z')
      await start()
      expect(shownIds(root)).toEqual(['a1'])
      // 서버에 닿지 않아도 액자 시계로 판단
      state = () => json(503, {})
      await seconds(60)
      expect(root.querySelector('.stage')).toHaveProperty('hidden', true)
      const asked = { ...count }
      await seconds(3600)
      expect(count.photos).toBe(asked.photos)
      expect(count.state).toBeGreaterThan(asked.state + 50)
      await seconds(8 * 3600)
      expect(root.querySelector('.stage')).toHaveProperty('hidden', false)
    })

    it('reloads_once_when_crossing_night_start', async () => {
      at('2026-12-19T12:59:30Z')
      await start()
      expect(reload).not.toHaveBeenCalled()
      at('2026-12-19T13:00:30Z')
      await seconds(60)
      expect(reload).toHaveBeenCalledTimes(1)
      at('2026-12-19T12:59:30Z')
      await seconds(60)
      at('2026-12-19T13:00:30Z')
      await seconds(60)
      expect(reload).toHaveBeenCalledTimes(1)
      at('2026-12-20T13:00:30Z')
      await seconds(60)
      expect(reload).toHaveBeenCalledTimes(2)
    })

    it('new_photos_left_at_the_night_reload_come_first_in_the_morning', async () => {
      photos = () =>
        json(200, {
          items: [
            ...photoList('new', 20).map((p) => ({ ...p, fresh: true })),
            ...photoList('a', 10),
          ],
          newest_at: '2026-12-19T02:00:00Z',
        })
      at('2026-12-19T12:58:00Z')
      await start()
      at('2026-12-19T12:59:30Z')
      await seconds(60)
      expect(shownIds(root)).toEqual(['new3'])
      at('2026-12-19T13:00:30Z')
      await seconds(60)
      expect(reload).toHaveBeenCalledTimes(1)

      stop()
      photos = () =>
        json(200, {
          items: photoList('b', 30),
          newest_at: '2026-12-19T02:00:00Z',
        })
      await start()
      expect(root.querySelector('.stage')).toHaveProperty('hidden', true)
      at('2026-12-19T22:00:30Z')
      await seconds(60)
      expect(shownIds(root)).toEqual(['new4'])
    })

    it('opening_after_the_moment_does_not_reload', async () => {
      at('2026-12-19T13:05:00Z')
      await start()
      at('2026-12-19T13:06:00Z')
      await seconds(60)
      expect(reload).not.toHaveBeenCalled()
    })

    it('waits_for_server_before_reloading', async () => {
      at('2026-12-19T12:59:30Z')
      await start()
      state = () => json(503, {})
      await seconds(600)
      expect(reload).not.toHaveBeenCalled()
      at('2026-12-19T13:10:30Z')
      await seconds(60)
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it('uses_four_in_the_morning_without_night', async () => {
      at('2026-12-19T18:59:30Z', { night_enabled: false })
      await start()
      at('2026-12-19T19:00:30Z', { night_enabled: false })
      await seconds(60)
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it('never_reloads_when_storage_is_blocked', async () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('denied', 'SecurityError')
      })
      at('2026-12-19T12:59:30Z')
      await start()
      at('2026-12-19T13:00:30Z')
      await seconds(60)
      expect(reload).not.toHaveBeenCalled()
    })
  })

  describe('new server version', () => {
    const serve = (version: string, iso?: string, over = {}) => {
      state = () => json(200, { ...activeState(over, iso), version })
    }

    it('reloads_once_at_the_next_check', async () => {
      await start()
      await seconds(120)
      expect(reload).not.toHaveBeenCalled()
      serve('99.0.0')
      await seconds(59)
      expect(reload).not.toHaveBeenCalled()
      await seconds(1)
      expect(reload).toHaveBeenCalledTimes(1)
      await seconds(600)
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it('page_that_stays_old_tries_again_only_in_the_next_hour', async () => {
      serve('99.0.0', '2026-12-19T03:10:00Z')
      await start()
      expect(reload).toHaveBeenCalledTimes(1)
      // 새로 고쳤는데 저장된 옛 페이지가 다시 열림
      stop()
      serve('99.0.0', '2026-12-19T03:59:30Z')
      await start()
      await seconds(60)
      expect(reload).toHaveBeenCalledTimes(1)
      serve('99.0.0', '2026-12-19T04:00:30Z')
      await seconds(120)
      expect(reload).toHaveBeenCalledTimes(2)
      // 다음 날 같은 시에 다시 켜짐
      stop()
      serve('99.0.0', '2026-12-20T04:00:30Z')
      await start()
      await seconds(120)
      expect(reload).toHaveBeenCalledTimes(3)
    })

    it('page_about_to_reload_asks_for_no_photos', async () => {
      serve('99.0.0')
      await start()
      expect(reload).toHaveBeenCalledTimes(1)
      expect(count.photos).toBe(0)
      expect(connecting()).toBe(true)
      // 이번 시간에 이미 새로 고친 옛 페이지는 사진 표시
      await seconds(60)
      expect(reload).toHaveBeenCalledTimes(1)
      expect(shownIds(root)).toEqual(['a1'])
    })

    it('another_version_in_the_same_hour_is_followed', async () => {
      serve('99.0.0')
      await start()
      serve('99.0.1')
      await seconds(120)
      expect(reload).toHaveBeenCalledTimes(2)
    })

    it('waits_five_minutes_after_entering_the_code', async () => {
      state = notConnected
      await start()
      serve('99.0.0')
      await seconds(3)
      expect(shownIds(root)).toEqual(['a1'])
      await seconds(290)
      expect(reload).not.toHaveBeenCalled()
      await seconds(70)
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it('never_reloads_when_storage_is_blocked', async () => {
      const set = vi
        .spyOn(Storage.prototype, 'setItem')
        .mockImplementation(() => {
          throw new DOMException('denied', 'SecurityError')
        })
      serve('99.0.0')
      await start()
      await seconds(120)
      expect(set).toHaveBeenCalled()
      expect(reload).not.toHaveBeenCalled()
      expect(shownIds(root)).toHaveLength(1)
    })

    it('works_at_night_without_showing_photos', async () => {
      const night = { night_enabled: true }
      serve(__APP_VERSION__, '2026-12-19T14:00:00Z', night)
      await start()
      serve('99.0.0', '2026-12-19T14:01:00Z', night)
      await seconds(60)
      expect(reload).toHaveBeenCalledTimes(1)
      expect(root.querySelector('.stage')).toHaveProperty('hidden', true)
      expect(count.photos).toBe(0)
    })

    it('does_not_reload_twice_when_night_begins_at_the_same_check', async () => {
      const night = { night_enabled: true }
      serve(__APP_VERSION__, '2026-12-19T12:59:30Z', night)
      await start()
      serve('99.0.0', '2026-12-19T13:00:30Z', night)
      await seconds(60)
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it('daily_reload_goes_on_while_the_version_stays_different', async () => {
      const night = { night_enabled: true, night_start: '22:30' }
      serve('99.0.0', '2026-12-19T13:29:30Z', night)
      await start()
      expect(reload).toHaveBeenCalledTimes(1)
      serve('99.0.0', '2026-12-19T13:29:50Z', night)
      await seconds(60)
      expect(reload).toHaveBeenCalledTimes(1)
      serve('99.0.0', '2026-12-19T13:30:30Z', night)
      await seconds(60)
      expect(reload).toHaveBeenCalledTimes(2)
    })
  })

  describe('first five minutes after entering the code', () => {
    const offline: Reply = () => Promise.reject(new TypeError('offline'))
    const noPhotos: Reply = () =>
      json(200, { items: [], newest_at: '2026-12-19T02:00:00Z' })
    const black = () =>
      root.querySelector<HTMLElement>('.stage')?.hidden === true
    const notice = () => root.querySelector<HTMLElement>('.notice')

    // 실제 서버처럼 흐르는 시각. 기본은 한국 시간 밤 11시, 밤 시간 켬.
    function serve(iso = '2026-12-19T14:00:00Z', over = {}) {
      const base = Date.parse(iso) - performance.now()
      const set = (settings: object): Reply => {
        state = () =>
          json(
            200,
            activeState(
              { night_enabled: true, ...settings },
              new Date(base + performance.now()).toISOString(),
            ),
          )
        return state
      }
      return { set, reply: set(over) }
    }

    // 코드 화면을 거친 연결.
    async function connect(iso?: string, over?: object) {
      state = notConnected
      await start()
      expect(code()).toBe('123456')
      state = () => pending('123456')
      await seconds(3)
      const server = serve(iso, over)
      await seconds(3)
      expect(code()).toBeUndefined()
      return server
    }

    // 밤 화면에서 상태 조회와 시계 말고는 아무것도 하지 않는지.
    async function expectSilent() {
      expect(black()).toBe(true)
      expect(vi.getTimerCount()).toBe(2)
      const asked = { ...count }
      const decoded = decode.calls.length
      await seconds(3600)
      expect(black()).toBe(true)
      expect(vi.getTimerCount()).toBe(2)
      expect(count.photos).toBe(asked.photos)
      expect(count.state).toBeGreaterThan(asked.state + 40)
      expect(decode.calls).toHaveLength(decoded)
    }

    it('shows_photos_at_night_then_goes_black_until_morning', async () => {
      await connect()
      expect(black()).toBe(false)
      expect(shownIds(root)).toEqual(['a1'])
      await seconds(290)
      expect(black()).toBe(false)
      expect(shownIds(root)).toEqual(['a10'])
      await seconds(70)
      await expectSilent()
      // 밤 11시에서 아침 7시 지나서까지
      await seconds(7 * 3600)
      expect(black()).toBe(false)
      expect(shownIds(root)).toHaveLength(1)
    })

    it('boot_or_reload_at_night_stays_black', async () => {
      serve()
      await start()
      await expectSilent()
      expect(count.photos).toBe(0)
      stop()

      await connect()
      expect(black()).toBe(false)
      stop()
      serve()
      await start()
      await expectSilent()
    })

    it('frame_connected_earlier_goes_black_when_night_begins', async () => {
      // 밤 9시 50분
      await connect('2026-12-19T12:50:00Z')
      await seconds(9 * 60)
      expect(black()).toBe(false)
      await seconds(2 * 60)
      await expectSilent()
    })

    it('night_beginning_within_five_minutes_waits_with_the_daily_reload', async () => {
      // 밤 9시 58분
      await connect('2026-12-19T12:58:00Z')
      await seconds(290)
      expect(black()).toBe(false)
      expect(reload).not.toHaveBeenCalled()
      await seconds(70)
      expect(reload).toHaveBeenCalledTimes(1)
      await expectSilent()
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it('night_ending_within_five_minutes_just_goes_on', async () => {
      // 아침 6시 57분
      await connect('2026-12-19T21:57:00Z')
      for (let i = 0; i < 20; i++) {
        await seconds(30)
        expect(black()).toBe(false)
      }
      expect(shownIds(root)).toEqual(['a21'])
    })

    it('night_mode_changes_by_owner_are_followed', async () => {
      const server = await connect()
      await seconds(120)
      server.set({ night_enabled: false })
      await seconds(600)
      expect(black()).toBe(false)
      // 5분이 지난 뒤 다시 켜면 바로 검은 화면
      server.set({ night_enabled: true })
      await seconds(60)
      await expectSilent()
      server.set({ night_start: '01:00' })
      await seconds(60)
      expect(black()).toBe(false)
    })

    it('night_mode_turned_on_within_five_minutes_still_waits', async () => {
      const server = await connect(undefined, { night_enabled: false })
      await seconds(60)
      server.set({ night_enabled: true })
      await seconds(230)
      expect(black()).toBe(false)
      await seconds(70)
      await expectSilent()
    })

    it('scope_change_within_five_minutes_shows_new_photos', async () => {
      const server = await connect()
      photos = () =>
        json(200, {
          items: photoList('c', 30),
          newest_at: '2026-12-19T02:00:00Z',
        })
      server.set({ scope: 'album', album_id: 'x' })
      await seconds(60)
      expect(shownIds(root)[0]).toMatch(/^c/)
      // 끝나는 순간의 대상 변경도 요청을 남기지 않음
      await seconds(230)
      server.set({ scope: 'all' })
      await seconds(70)
      await expectSilent()
    })

    it('without_photos_says_so_then_goes_black', async () => {
      photos = noPhotos
      await connect()
      expect(black()).toBe(false)
      expect(notice()?.hidden).toBe(false)
      expect(notice()?.textContent).toBe('아직 보여 드릴 사진이 없어요')
      await seconds(290)
      expect(black()).toBe(false)
      expect(count.photos).toBe(5)
      await seconds(70)
      expect(root.querySelector('.clock')).toHaveProperty('hidden', false)
      await expectSilent()
    })

    it('first_photo_uploaded_meanwhile_is_shown_until_the_same_end', async () => {
      photos = noPhotos
      await connect()
      await seconds(150)
      photos = () =>
        json(200, {
          items: photoList('a', 30),
          newest_at: '2026-12-19T02:00:00Z',
        })
      await seconds(60)
      expect(shownIds(root)).toHaveLength(1)
      await seconds(150)
      await expectSilent()
    })

    it('network_loss_keeps_photos_and_still_ends', async () => {
      const server = await connect()
      await seconds(60)
      const cached = new Set(decode.calls)
      state = offline
      photos = offline
      decode.set((src) =>
        cached.has(src) ? Promise.resolve() : Promise.reject(new Error()),
      )
      await seconds(230)
      expect(black()).toBe(false)
      expect(shownIds(root)).toHaveLength(1)
      expect(connecting()).toBe(false)
      await seconds(70)
      await expectSilent()
      // 밤중에 다시 닿아도 검은 화면
      state = server.reply
      await seconds(60)
      await expectSilent()
    })

    it('network_lost_before_first_photo_still_ends', async () => {
      photos = offline
      await connect()
      state = offline
      expect(notice()?.textContent).toBe('연결 중')
      await seconds(290)
      expect(black()).toBe(false)
      await seconds(70)
      await expectSilent()
    })

    it('hanging_network_and_photo_do_not_delay_the_end', async () => {
      const hang: Reply = (req) =>
        new Promise((_, reject) => {
          req.signal.addEventListener('abort', () => {
            reject(new DOMException('aborted', 'AbortError'))
          })
        })
      await connect()
      state = hang
      photos = hang
      decode.set(() => new Promise(() => undefined))
      await seconds(290)
      expect(black()).toBe(false)
      await seconds(80)
      expect(black()).toBe(true)
      // 시계, 그리고 상태 조회의 시간 제한 또는 다음 조회까지의 대기만 남음
      expect(vi.getTimerCount()).toBe(2)
      const asked = count.photos
      const decoded = decode.calls.length
      await seconds(3600)
      expect(count.photos).toBe(asked)
      expect(decode.calls).toHaveLength(decoded)
      // 응답을 기다리던 조회의 시간 제한까지 정리되는지
      stop()
      await flush()
    })

    it('connecting_again_in_the_same_page_starts_over', async () => {
      const server = await connect()
      for (const shownFor of [120, 400]) {
        await seconds(shownFor)
        expect(black()).toBe(shownFor > 300)
        state = notConnected
        await seconds(60)
        expect(code()).toBe('123456')
        state = () => pending('123456')
        await seconds(30)
        state = server.reply
        await seconds(3)
        expect(black()).toBe(false)
        await seconds(290)
        expect(black()).toBe(false)
        expect(shownIds(root)).toHaveLength(1)
      }
      await seconds(70)
      await expectSilent()
    })
  })

  it('unknown_locale_before_first_state_uses_browser_language', async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US')
    state = notConnected
    await start()
    expect(root.textContent).toContain('Settings → Digital frame')
  })
})
