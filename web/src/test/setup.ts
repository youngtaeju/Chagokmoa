import '@testing-library/jest-dom/vitest'
import { afterAll, afterEach } from 'vitest'
import { setNetworkDown } from '@/api/client'
import { forgetKnownOff } from '@/push/device'
import { takeUnmatchedRequests } from './fetch'
import { installIntersectionObserver } from './intersection'

afterEach(() => {
  // 오프라인 배너의 모듈 상태. 테스트 간 누수 방지.
  setNetworkDown(false)
  // 홈 카드가 쓰는 모듈 상태.
  forgetKnownOff()
  const unmatched = takeUnmatchedRequests()
  if (unmatched.length > 0) {
    throw new Error(`mockFetch 미등록 요청:\n${unmatched.join('\n')}`)
  }
})

// sonner 는 닫힌 토스트를 200ms(TIME_BEFORE_UNMOUNT) 뒤 setState 로 제거. 언마운트 뒤에도 타이머 잔존.
// jsdom 해제 뒤 실행되면 window 오류라 해제 전 소진. 가짜 타이머를 켠 파일도 있어 원래 setTimeout 사용.
const realSetTimeout = globalThis.setTimeout
afterAll(async () => {
  await new Promise((resolve) => realSetTimeout(resolve, 250))
})

// jsdom 은 matchMedia 미구현.
window.matchMedia = (query: string): MediaQueryList =>
  ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }) as unknown as MediaQueryList

// jsdom 은 createObjectURL 미구현. 업로드 확인 미리보기가 사용.
URL.createObjectURL = () => 'blob:test'
URL.revokeObjectURL = () => undefined

// jsdom 은 scrollTo 미구현. 라우터가 이동마다 호출(맨 위 이동 또는 저장 위치 복원). 테스트는 spy 로 확인.
window.scrollTo = () => undefined
// 요소 scrollTo 도 미구현. 그날 화면 날짜 띠가 사용.
Element.prototype.scrollTo = () => undefined
// scrollIntoView 도 미구현. 띠 화살표 포커스 이동이 사용.
Element.prototype.scrollIntoView = () => undefined

installIntersectionObserver()

// jsdom 은 ResizeObserver 미구현. Radix Checkbox 가 크기 측정에 사용.
window.ResizeObserver = class {
  observe = () => undefined
  unobserve = () => undefined
  disconnect = () => undefined
}

// jsdom 은 미디어 재생 미구현(호출 시 경고). 영상 뷰어가 언마운트에서 pause, load 호출.
// 테스트 파일의 spy 는 RTL 자동 cleanup(언마운트)보다 먼저 복원되어 여기서 대체.
HTMLMediaElement.prototype.pause = () => undefined
HTMLMediaElement.prototype.play = () => Promise.resolve()
HTMLMediaElement.prototype.load = () => undefined
