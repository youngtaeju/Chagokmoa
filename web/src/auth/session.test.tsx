import {
  onlineManager,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { api, call } from '@/api/client'
import { json, mockFetch } from '@/test/fetch'
import { babyFixture, userFixture } from '@/test/fixtures'
import { fakeSub, installPush } from '@/test/push'
import {
  createQueryClient,
  loadMe,
  meQueryKey,
  useLogout,
  useMe,
} from './session'
import { uploadStore } from '@/upload/useUploadStore'

function setup() {
  const onLogout = vi.fn()
  const qc = createQueryClient(onLogout)
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  )
  return { onLogout, qc, wrapper }
}

describe('session', () => {
  it('me_401_is_logged_out_not_error', async () => {
    mockFetch({
      'GET /api/auth/me': () =>
        json(401, { error: 'auth.required', params: {} }),
    })
    const { onLogout, wrapper } = setup()
    const { result } = renderHook(() => useMe(), { wrapper })
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false)
    })
    expect(result.current.user).toBeNull()
    expect(onLogout).not.toHaveBeenCalled()
  })

  // 공용 기기: 세션 만료 후 다음 사용자에게 이전 사용자의 이어올리기 목록(파일 이름) 노출 금지.
  it('me_401_clears_pending_uploads', async () => {
    uploadStore.put({
      id: 'f1',
      name: 'private.jpg',
      status: 'resumable',
      progress: 0,
      resume: { size: 1, lastModified: 1, babyIds: [] },
    })
    expect(localStorage.getItem('cgm.upload.pending')).not.toBeNull()
    mockFetch({
      'GET /api/auth/me': () =>
        json(401, { error: 'auth.required', params: {} }),
    })
    const { qc } = setup()
    expect(await loadMe(qc)).toBeNull()
    expect(uploadStore.getSnapshot()).toEqual([])
    expect(localStorage.getItem('cgm.upload.pending')).toBeNull()
  })

  it('apiErrorLogout', async () => {
    let key = 'auth.disabled'
    mockFetch({
      'GET /api/babies': () => json(401, { error: key, params: {} }),
    })
    const { onLogout, qc } = setup()
    qc.setQueryData(meQueryKey, { id: 'u' })
    qc.setQueryData(['other'], 1)
    const fail = () => call(api.GET('/api/babies'))

    // 마운트된 관찰자는 캐시 비움 후 쿼리를 다시 만들므로 qc.query 로 검사.
    await expect(qc.query({ queryKey: ['a'], queryFn: fail })).rejects.toThrow()
    expect(onLogout).toHaveBeenCalledTimes(1)
    expect(qc.getQueryData(meQueryKey)).toBeNull()
    // 이전 사용자 데이터 제거.
    expect(qc.getQueryData(['other'])).toBeUndefined()

    key = 'auth.invalidCredentials'
    await expect(qc.query({ queryKey: ['b'], queryFn: fail })).rejects.toThrow()
    expect(onLogout).toHaveBeenCalledTimes(1)
  })

  // 로그아웃 뒤 늦게 도착한 401 은 다시 정리하지 않음. 로그인 화면의 조회(외부 로그인 버튼) 유지.
  it('late_401_after_sign_out_keeps_cache', async () => {
    mockFetch({
      'GET /api/notifications/unread-count': () =>
        json(401, { error: 'auth.required', params: {} }),
    })
    const { onLogout, qc } = setup()
    qc.setQueryData(meQueryKey, null)
    qc.setQueryData(['auth', 'status'], { oidc: { label: 'Google' } })
    const late = () => call(api.GET('/api/notifications/unread-count'))

    await expect(qc.query({ queryKey: ['c'], queryFn: late })).rejects.toThrow()
    expect(onLogout).not.toHaveBeenCalled()
    expect(qc.getQueryData(['auth', 'status'])).toEqual({
      oidc: { label: 'Google' },
    })
  })

  // 가드 경로는 재시도 없이 즉시 '모름'. 오프라인 이동 지연 방지.
  it('load_me_does_not_retry', async () => {
    let calls = 0
    mockFetch({
      'GET /api/auth/me': () => {
        calls += 1
        throw new TypeError('Failed to fetch')
      },
    })
    const { qc } = setup()
    expect(await loadMe(qc)).toBeUndefined()
    expect(calls).toBe(1)
  })

  // 브라우저 오프라인 상태에서도 대기 없이 실패. 화면 이동 멈춤 방지.
  it('load_me_fails_fast_when_offline', async () => {
    mockFetch({
      'GET /api/auth/me': () => {
        throw new TypeError('Failed to fetch')
      },
    })
    const { qc } = setup()
    onlineManager.setOnline(false)
    try {
      expect(await loadMe(qc)).toBeUndefined()
    } finally {
      onlineManager.setOnline(true)
    }
  })

  // 화면의 useMe 가 오프라인에서 실패한 조회(재시도 대기, 일시정지)를 가드가 이어받아 기다리지 않음.
  it.each(['fetching', 'paused'])('load_me_skips_%s_refetch', async (state) => {
    let calls = 0
    mockFetch({
      'GET /api/auth/me': () => {
        calls += 1
        throw new TypeError('Failed to fetch')
      },
    })
    const { qc, wrapper } = setup()
    qc.setQueryData(meQueryKey, userFixture('guardian'), { updatedAt: 0 })
    onlineManager.setOnline(false)
    try {
      renderHook(() => useMe(), { wrapper })
      await waitFor(
        () => {
          expect(calls).toBe(1)
          expect(qc.getQueryState(meQueryKey)?.fetchStatus).toBe(state)
        },
        { timeout: 3000 },
      )
      const pending = Symbol('pending')
      const result = await Promise.race([
        loadMe(qc),
        new Promise<symbol>((r) => {
          setTimeout(() => {
            r(pending)
          }, 2000)
        }),
      ])
      expect(result).toBeUndefined()
    } finally {
      onlineManager.setOnline(true)
    }
  })

  // 켜 둔 채 오프라인이 되어도 서비스 워커가 저장된 응답으로 답함.
  it('offline_query_uses_stored_response', async () => {
    mockFetch({
      'GET /api/babies': () => json(200, [babyFixture({ name: '저장본' })]),
    })
    const { wrapper } = setup()
    onlineManager.setOnline(false)
    try {
      const { result } = renderHook(
        () =>
          useQuery({
            queryKey: ['babies'],
            queryFn: () => call(api.GET('/api/babies')),
          }),
        { wrapper },
      )
      await waitFor(() => {
        expect(result.current.data?.[0]?.name).toBe('저장본')
      })
    } finally {
      onlineManager.setOnline(true)
    }
  })

  // 끊긴 동안 세션 만료. me 가 먼저 null 이 되면 뒤이은 401 이 로그아웃으로 처리되지 않음.
  it('reconnect_after_session_expiry_logs_out', async () => {
    let expired = false
    mockFetch({
      'GET /api/auth/me': () =>
        expired
          ? json(401, { error: 'auth.required', params: {} })
          : json(200, { user: userFixture('guardian') }),
      'GET /api/babies': () =>
        expired
          ? json(401, { error: 'auth.required', params: {} })
          : json(200, []),
    })
    const { onLogout, wrapper } = setup()
    const { result } = renderHook(
      () => ({
        me: useMe(),
        babies: useQuery({
          queryKey: ['babies'],
          queryFn: () => call(api.GET('/api/babies')),
        }),
      }),
      { wrapper },
    )
    await waitFor(() => {
      expect(result.current.babies.data).toEqual([])
      expect(result.current.me.user).not.toBeNull()
    })
    expired = true
    onlineManager.setOnline(false)
    onlineManager.setOnline(true)
    await waitFor(() => {
      expect(onLogout).toHaveBeenCalledTimes(1)
    })
  })

  // 저장된 응답이 없으면 한 번 시도 뒤 멈춤. 주기 조회도 요청 반복과 오류 없이 로딩 유지.
  it('offline_query_without_stored_response_waits', async () => {
    let calls = 0
    let online = false
    mockFetch({
      'GET /api/babies': () => {
        calls += 1
        if (!online) throw new TypeError('Failed to fetch')
        return json(200, [])
      },
    })
    const { wrapper } = setup()
    onlineManager.setOnline(false)
    try {
      const { result } = renderHook(
        () =>
          useQuery({
            queryKey: ['babies'],
            queryFn: () => call(api.GET('/api/babies')),
            refetchInterval: 100,
          }),
        { wrapper },
      )
      await waitFor(
        () => {
          expect(result.current.fetchStatus).toBe('paused')
          expect(calls).toBe(1)
        },
        { timeout: 3000 },
      )
      await new Promise((r) => setTimeout(r, 500))
      expect(calls).toBe(1)
      expect(result.current.isPending).toBe(true)
      expect(result.current.isError).toBe(false)

      online = true
      onlineManager.setOnline(true)
      await waitFor(() => {
        expect(result.current.data).toEqual([])
      })
    } finally {
      onlineManager.setOnline(true)
    }
  })

  // 로그아웃(직접, 강제) 시 파생물 캐시 삭제. 세션 없이 캐시 응답 방지.
  it('sign_out_clears_derivative_cache', async () => {
    const del = vi.fn<(name: string) => Promise<boolean>>()
    del.mockResolvedValue(true)
    vi.stubGlobal('caches', { delete: del })
    mockFetch({
      'GET /api/babies': () =>
        json(401, { error: 'auth.required', params: {} }),
    })
    const { qc } = setup()
    await expect(
      qc.query({
        queryKey: ['a'],
        queryFn: () => call(api.GET('/api/babies')),
      }),
    ).rejects.toThrow()
    expect(del).toHaveBeenCalledWith('cgm-derivatives')
  })

  // 오프라인 API 캐시도 삭제. 같은 기기에서 이전 사용자 화면 노출 방지.
  it('sign_out_clears_api_cache', async () => {
    const del = vi.fn<(name: string) => Promise<boolean>>()
    del.mockResolvedValue(true)
    vi.stubGlobal('caches', { delete: del })
    mockFetch({
      'POST /api/auth/logout': () => new Response(null, { status: 204 }),
    })
    const { wrapper } = setup()
    const { result } = renderHook(() => useLogout(), { wrapper })
    await result.current()
    expect(del).toHaveBeenCalledWith('cgm-api')
    expect(del).toHaveBeenCalledWith('cgm-derivatives')
  })

  // 세션 만료(me 401)도 로그아웃과 동일. 캐시된 이전 me 로 오프라인 진입 방지.
  it('me_401_clears_offline_caches', async () => {
    const del = vi.fn<(name: string) => Promise<boolean>>()
    del.mockResolvedValue(true)
    vi.stubGlobal('caches', { delete: del })
    mockFetch({
      'GET /api/auth/me': () =>
        json(401, { error: 'auth.required', params: {} }),
    })
    const { qc } = setup()
    expect(await loadMe(qc)).toBeNull()
    expect(del).toHaveBeenCalledWith('cgm-api')
    expect(del).toHaveBeenCalledWith('cgm-derivatives')
  })

  it('logout_unsubscribes_browser_push_before_server_call', async () => {
    const order: string[] = []
    const sub = fakeSub('https://fcm.googleapis.com/a')
    sub.unsubscribe.mockImplementation(() => {
      order.push('unsubscribe')
      return true
    })
    installPush({ current: sub })
    mockFetch({
      'POST /api/auth/logout': () => {
        order.push('logout')
        return new Response(null, { status: 204 })
      },
    })
    const { wrapper } = setup()
    const { result } = renderHook(() => useLogout(), { wrapper })
    await result.current()
    expect(order).toEqual(['unsubscribe', 'logout'])
  })
})
