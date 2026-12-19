import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const source = readFileSync(
  path.resolve(import.meta.dirname, '../../public/frame-sw.js'),
  'utf8',
)
const ORIGIN = 'http://localhost'
const SHELL = 'cgm-frame-shell'

const page = (...assets: string[]) =>
  `<head>${assets.map((a) => `<script src="/assets/${a}"></script>`).join('')}</head><div id="frame"></div>`
const html = (body: string, init?: ResponseInit) =>
  new Response(body, {
    headers: { 'Content-Type': 'text/html', 'X-Policy': 'kept' },
    ...init,
  })

// Cache API 최소 구현. 이름과 주소 경로로만 구분.
class FakeCache {
  entries = new Map<string, Response>()
  private key(req: Request | string) {
    return new URL(typeof req === 'string' ? req : req.url, ORIGIN).pathname
  }
  match(req: Request | string) {
    return Promise.resolve(this.entries.get(this.key(req))?.clone())
  }
  put(req: Request | string, res: Response) {
    this.entries.set(this.key(req), res)
    return Promise.resolve()
  }
  keys() {
    return Promise.resolve(
      [...this.entries.keys()].map((k) => new Request(ORIGIN + k)),
    )
  }
  delete(req: Request | string) {
    return Promise.resolve(this.entries.delete(this.key(req)))
  }
}

type Reply = () => Response | Promise<Response>
type Handler = (event: unknown) => void

describe('frame-sw', () => {
  let shell: FakeCache
  let server: Record<string, Reply>
  let fetched: string[]
  let handlers: Map<string, Handler>
  let background: Promise<unknown>[]
  const skipWaiting = vi.fn(() => Promise.resolve())
  const claim = vi.fn(() => Promise.resolve())

  // 새 워커 전역. 저장소는 이전 워커와 공유.
  function boot() {
    handlers = new Map()
    let lock: Promise<unknown> = Promise.resolve()
    const self = {
      addEventListener: (type: string, h: Handler) => handlers.set(type, h),
      location: new URL(`${ORIGIN}/frame-sw.js`),
      clients: { claim },
      skipWaiting,
    }
    runInNewContext(source, {
      self,
      URL,
      Response,
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
      clearTimeout: (id: number) => {
        clearTimeout(id)
      },
      navigator: {
        locks: {
          request: (_name: string, fn: () => Promise<unknown>) =>
            (lock = lock.then(fn, fn)),
        },
      },
      caches: {
        open: (name: string) => {
          expect(name).toBe(SHELL)
          return Promise.resolve(shell)
        },
      },
      fetch: async (input: Request | string) => {
        const { pathname } = new URL(
          typeof input === 'string' ? input : input.url,
          ORIGIN,
        )
        fetched.push(pathname)
        const reply = server[pathname]
        if (!reply) throw new TypeError('offline')
        return reply()
      },
    })
  }

  async function fire(type: string) {
    let done: Promise<unknown> = Promise.resolve()
    handlers.get(type)?.({ waitUntil: (p: Promise<unknown>) => (done = p) })
    await done
  }

  // 관여하지 않으면 undefined.
  function request(
    url: string,
    init: { mode?: string; method?: string } = {},
  ): Promise<Response> | undefined {
    let answer: Promise<Response> | undefined
    background = []
    handlers.get('fetch')?.({
      request: {
        url: new URL(url, ORIGIN).href,
        mode: init.mode ?? 'cors',
        method: init.method ?? 'GET',
      },
      respondWith: (r: Promise<Response>) => (answer = r),
      waitUntil: (p: Promise<unknown>) => background.push(p),
    })
    return answer
  }
  const open = async () => {
    const res = await request('/frame', { mode: 'navigate' })
    return res?.text()
  }
  const settle = () => Promise.all(background)
  const saved = () => [...shell.entries.keys()].sort()

  async function installV1() {
    server = {
      '/frame': () => html(page('frame-1.js', 'age-1.js')),
      '/assets/frame-1.js': () => new Response('f1'),
      '/assets/age-1.js': () => new Response('a1'),
    }
    boot()
    await fire('install')
  }

  beforeEach(() => {
    shell = new FakeCache()
    fetched = []
    server = {}
    vi.clearAllMocks()
  })
  afterEach(() => vi.useRealTimers())

  it('install_saves_page_with_assets_and_takes_over', async () => {
    await installV1()
    expect(saved()).toEqual([
      '/assets/age-1.js',
      '/assets/frame-1.js',
      '/frame',
    ])
    expect(skipWaiting).toHaveBeenCalled()
    await fire('activate')
    expect(claim).toHaveBeenCalled()
  })

  it('offline_start_uses_saved_page_and_assets', async () => {
    await installV1()
    server = {}
    const res = await request('/frame', { mode: 'navigate' })
    expect(await res?.text()).toBe(page('frame-1.js', 'age-1.js'))
    // 보안 헤더 보존
    expect(res?.headers.get('X-Policy')).toBe('kept')
    const js = await request('/assets/age-1.js')
    expect(await js?.text()).toBe('a1')
    await settle()
    expect(saved()).toHaveLength(3)
  })

  it('new_page_keeps_only_previous_files', async () => {
    await installV1()
    server = {
      '/frame': () => html(page('frame-2.js', 'age-1.js')),
      '/assets/frame-2.js': () => new Response('f2'),
    }
    fetched = []
    expect(await open()).toBe(page('frame-2.js', 'age-1.js'))
    await settle()
    // 이미 저장한 해시 파일은 다시 받지 않음
    expect(fetched).toEqual(['/frame', '/assets/frame-2.js'])
    // 5초 지연으로 옛 페이지를 막 연 경우 옛 파일 필요. 같은 페이지를 다시 저장해도 유지
    const both = [
      '/assets/age-1.js',
      '/assets/frame-1.js',
      '/assets/frame-2.js',
      '/frame',
    ]
    expect(saved()).toEqual(both)
    await open()
    await settle()
    expect(saved()).toEqual(both)

    server = {
      '/frame': () => html(page('frame-3.js')),
      '/assets/frame-3.js': () => new Response('f3'),
    }
    await open()
    await settle()
    expect(saved()).toEqual([
      '/assets/age-1.js',
      '/assets/frame-2.js',
      '/assets/frame-3.js',
      '/frame',
    ])
    server = {}
    expect(await open()).toBe(page('frame-3.js'))
  })

  it.each<[string, Reply | undefined]>([
    ['missing', undefined],
    ['not_found', () => new Response('', { status: 404 })],
    ['html_instead_of_file', () => html('<html>login</html>')],
  ])('asset_%s_keeps_previous_copy', async (_name, reply) => {
    await installV1()
    server = {
      '/frame': () => html(page('frame-2.js', 'b-2.js')),
      '/assets/frame-2.js': () => new Response('f2'),
      ...(reply && { '/assets/b-2.js': reply }),
    }
    await open()
    await settle()
    expect(saved()).toEqual([
      '/assets/age-1.js',
      '/assets/frame-1.js',
      '/frame',
    ])
    server = {}
    expect(await open()).toBe(page('frame-1.js', 'age-1.js'))
  })

  it.each<[string, Reply]>([
    ['server_error', () => html(page('x.js'), { status: 502 })],
    ['login_page', () => html('<html>login</html>')],
    ['page_without_assets', () => html('<div id="frame"></div>')],
    [
      'redirected_page',
      () => {
        const res = html(page('x.js'))
        Object.defineProperty(res, 'redirected', { value: true })
        return res
      },
    ],
  ])('%s_is_neither_shown_nor_saved', async (_name, reply) => {
    await installV1()
    server = { '/frame': reply, '/assets/x.js': () => new Response('x') }
    expect(await open()).toBe(page('frame-1.js', 'age-1.js'))
    await settle()
    expect(saved()).toEqual([
      '/assets/age-1.js',
      '/assets/frame-1.js',
      '/frame',
    ])
  })

  it('slow_network_shows_saved_page_but_still_refreshes_it', async () => {
    await installV1()
    vi.useFakeTimers()
    let answer: (r: Response) => void = () => undefined
    server = {
      '/frame': () => new Promise<Response>((r) => (answer = r)),
      '/assets/frame-2.js': () => new Response('f2'),
    }
    const opened = open()
    const early = vi.fn()
    void opened.then(early)
    await vi.advanceTimersByTimeAsync(4900)
    expect(early).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(200)
    expect(await opened).toBe(page('frame-1.js', 'age-1.js'))
    answer(html(page('frame-2.js')))
    await settle()
    expect(saved()).toContain('/assets/frame-2.js')
    // 방금 보여 준 옛 페이지의 파일은 아직 남음
    const js = await request('/assets/frame-1.js')
    expect(await js?.text()).toBe('f1')
  })

  it('without_saved_page_network_answer_passes_through', async () => {
    boot()
    server = { '/frame': () => html('<html>login</html>') }
    expect(await open()).toBe('<html>login</html>')
    server = {}
    await expect(open()).rejects.toThrow('offline')
    await settle()
    expect(saved()).toEqual([])
  })

  it('other_requests_are_not_touched', async () => {
    await installV1()
    expect(request('/api/frame/state')).toBeUndefined()
    expect(request('/api/frame/photos/x/image')).toBeUndefined()
    expect(request('/frames', { mode: 'navigate' })).toBeUndefined()
    expect(request('/frame', { method: 'POST' })).toBeUndefined()
    expect(request('https://example.com/assets/a.js')).toBeUndefined()
  })

  it('unsaved_asset_comes_from_network', async () => {
    boot()
    server = { '/assets/n.js': () => new Response('n') }
    const res = await request('/assets/n.js')
    expect(await res?.text()).toBe('n')
    expect(saved()).toEqual([])
  })
})
