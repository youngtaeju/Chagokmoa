import type { FramePhotos, FrameState } from '@/api/types'

const TIMEOUT_MS = 15_000

// 서버가 연결 없음이라고 확실히 답한 경우만(401 frame.notConnected).
export class NotConnected extends Error {}

// 그 밖의 모든 실패. key 는 서버가 준 에러 키, 없으면 빈 문자열.
export class Unavailable extends Error {
  readonly key: string
  constructor(key = '') {
    super(key)
    this.key = key
  }
}

// 재시도 간격. first 부터 두 배씩, 최대 max.
export class Backoff {
  private readonly first: number
  private readonly max: number
  private current: number

  constructor(first: number, max: number) {
    this.first = first
    this.max = max
    this.current = first
  }

  next(): number {
    const ms = this.current
    this.current = Math.min(ms * 2, this.max)
    return ms
  }

  reset(): void {
    this.current = this.first
  }
}

export function field(body: unknown, key: string): unknown {
  return typeof body === 'object' && body !== null
    ? (body as Record<string, unknown>)[key]
    : undefined
}

// 본문까지 시간 제한 안에 받음. AbortSignal.any 는 Chrome 116 부터라 직접 연결.
async function request(
  method: 'GET' | 'POST',
  path: string,
  signal: AbortSignal,
): Promise<unknown> {
  const abort = new AbortController()
  const cancel = () => {
    abort.abort()
  }
  const timer = setTimeout(cancel, TIMEOUT_MS)
  signal.addEventListener('abort', cancel)
  try {
    const res = await fetch(path, {
      method,
      headers: { 'X-Requested-With': 'Chagokmoa' },
      cache: 'no-store',
      signal: abort.signal,
    })
    const body: unknown = await res.json()
    if (res.ok) return body
    const key = field(body, 'error')
    if (res.status === 401 && key === 'frame.notConnected') {
      throw new NotConnected()
    }
    throw new Unavailable(typeof key === 'string' ? key : '')
  } catch (e) {
    if (e instanceof NotConnected || e instanceof Unavailable) throw e
    throw new Unavailable()
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  }
}

function isState(body: unknown): body is FrameState {
  switch (field(body, 'status')) {
    case 'pending':
      return typeof field(body, 'code') === 'string'
    case 'active':
      return (
        !Number.isNaN(Date.parse(String(field(body, 'server_now')))) &&
        Number.isFinite(field(body, 'utc_offset_minutes')) &&
        typeof field(body, 'settings') === 'object'
      )
    default:
      return false
  }
}

export async function getState(signal: AbortSignal): Promise<FrameState> {
  const body = await request('GET', '/api/frame/state', signal)
  if (!isState(body)) throw new Unavailable()
  return body
}

export async function startPairing(signal: AbortSignal): Promise<string> {
  const code = field(
    await request('POST', '/api/frame/pairing', signal),
    'code',
  )
  if (typeof code !== 'string') throw new Unavailable()
  return code
}

export async function getPhotos(
  query: { limit: number; since: string | null; memory: boolean },
  signal: AbortSignal,
): Promise<FramePhotos> {
  const q = new URLSearchParams({ limit: String(query.limit) })
  if (query.since !== null) q.set('since', query.since)
  if (query.memory) q.set('memory', 'true')
  const body = await request('GET', `/api/frame/photos?${q.toString()}`, signal)
  if (
    !Array.isArray(field(body, 'items')) ||
    typeof field(body, 'newest_at') !== 'string'
  ) {
    throw new Unavailable()
  }
  return body as FramePhotos
}

export function clipUrl(id: string, clip: number): string {
  return `/api/frame/photos/${encodeURIComponent(id)}/clips/${String(clip)}`
}

export function imageUrl(id: string): string {
  return `/api/frame/photos/${encodeURIComponent(id)}/image`
}
