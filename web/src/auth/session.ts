import {
  MutationCache,
  onlineManager,
  QueryCache,
  QueryClient,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { api, call } from '@/api/client'
import { ApiError, isLogoutError } from '@/api/errors'
import type { Role, User } from '@/api/types'
import { applyUserLocale } from '@/i18n'
import { forgetKnownOff, unsubscribeBrowserOnly } from '@/push/device'
// Uppy 없는 store 모듈만. 업로더 지연 청크 경계 유지.
import { clearUploads } from '@/upload/useUploadStore'

export const meQueryKey = ['me'] as const

export const meQuery = queryOptions({
  queryKey: meQueryKey,
  queryFn: async (): Promise<User | null> => {
    try {
      return (await call(api.GET('/api/auth/me'))).user
    } catch (e) {
      // 비로그인 상태는 에러가 아님. 세션 만료 포함이라 이전 사용자 오프라인 캐시, 업로드 목록 삭제.
      if (e instanceof ApiError && e.status === 401) {
        clearUploads()
        clearOfflineCaches()
        return null
      }
      throw e
    }
  },
  // 세션 상실은 다른 요청의 401 로 감지. 가드와 셸의 중복 조회 방지.
  staleTime: 5 * 60_000,
})

export const authStatusQuery = queryOptions({
  queryKey: ['auth', 'status'],
  queryFn: () => call(api.GET('/api/auth/status')),
})

export function useMe(): { user: User | null; isLoading: boolean } {
  const { data, isLoading } = useQuery(meQuery)
  return { user: data ?? null, isLoading }
}

// 라우트 가드용. null = 비로그인, undefined = 확인 불가(네트워크 실패 등).
export async function loadMe(
  qc: QueryClient,
): Promise<User | null | undefined> {
  try {
    // 화면의 관찰자(networkMode offlineFirst)가 오프라인에서 시작한 조회는 한 번 실패하면 일시정지.
    // qc.query 가 그대로 이어받아 온라인 복귀까지 대기. 먼저 취소.
    if (
      !onlineManager.isOnline() ||
      qc.getQueryState(meQueryKey)?.fetchStatus === 'paused'
    ) {
      await qc.cancelQueries({ queryKey: meQueryKey })
    }
    // 재시도 없이 바로 실패. 오프라인에서 이동마다 대기 방지.
    return await qc.query({ ...meQuery, retry: false, networkMode: 'always' })
  } catch {
    return undefined
  }
}

// me 를 모르고(네트워크 실패) 캐시도 없음. 오프라인 전체 화면 조건.
export function isMeUnreachable(qc: QueryClient): boolean {
  const state = qc.getQueryState(meQueryKey)
  return (
    state?.data === undefined &&
    state?.error instanceof ApiError &&
    state.error.key === 'network.offline'
  )
}

const roleRank: Record<Role, number> = { family: 0, guardian: 1, owner: 2 }

export function hasRole(user: User | null | undefined, min: Role): boolean {
  return user != null && roleRank[user.role] >= roleRank[min]
}

// 로그인, 가입, 초대 수락 성공 공용.
export function setSignedIn(qc: QueryClient, user: User): void {
  qc.setQueryData(meQueryKey, user)
  applyUserLocale(user.locale)
}

// 서비스 워커 런타임 캐시(vite.config.ts). 남기면 세션 없이도 이전 사용자 응답 제공.
function clearOfflineCaches(): void {
  if (!('caches' in window)) return
  for (const name of ['cgm-api', 'cgm-derivatives']) {
    caches.delete(name).catch(() => undefined)
  }
}

// 다른 계정으로 바뀌는 로그인(비밀번호 재설정) 직전 정리. keepKey: 유지할 쿼리 키 첫 요소.
export function clearPreviousUserData(qc: QueryClient, keepKey: string): void {
  clearUploads()
  clearOfflineCaches()
  forgetKnownOff()
  qc.removeQueries({ predicate: (q) => q.queryKey[0] !== keepKey })
}

// 강제, 직접 로그아웃 공용. 이전 사용자 데이터와 업로드 큐 제거 후 비로그인 확정.
function setSignedOut(qc: QueryClient): void {
  clearUploads()
  clearOfflineCaches()
  forgetKnownOff()
  qc.clear()
  qc.setQueryData(meQueryKey, null)
  applyUserLocale(null)
}

export function createQueryClient(onLogout: () => void): QueryClient {
  const qc: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (e) => {
        handle(e)
      },
    }),
    mutationCache: new MutationCache({
      onError: (e) => {
        handle(e)
      },
    }),
    defaultOptions: {
      queries: {
        // 브라우저 오프라인이어도 한 번은 요청. 서비스 워커가 저장된 응답으로 답함.
        // 없으면 멈췄다가 재연결 때 이어감.
        networkMode: 'offlineFirst',
        // 4xx 는 재시도해도 같은 결과.
        retry: (count, e) =>
          count < 2 &&
          !(e instanceof ApiError && e.status >= 400 && e.status < 500),
      },
    },
  })
  function handle(e: unknown) {
    if (!isLogoutError(e)) return
    // 이미 로그아웃(me null). 로그아웃 뒤 늦게 도착한 401 로 로그인 화면의 조회까지 지우지 않게.
    if (qc.getQueryData(meQueryKey) === null) return
    setSignedOut(qc)
    onLogout()
  }
  return qc
}

export function useLogout(): () => Promise<void> {
  const qc = useQueryClient()
  const { mutateAsync } = useMutation({
    mutationFn: async () => {
      // 세션이 있는 동안 해지. 실패하거나 늦어도 로그아웃 진행.
      await unsubscribeBrowserOnly()
      return call(api.POST('/api/auth/logout'))
    },
    onSuccess: () => {
      setSignedOut(qc)
    },
  })
  return async () => {
    await mutateAsync()
  }
}
