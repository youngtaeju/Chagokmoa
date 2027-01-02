import { useRouter, type RouterHistory } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'

declare module '@tanstack/react-router' {
  interface HistoryState {
    // 휴대폰에서 시트를 열며 쌓은 방문 기록. 바로 아래는 같은 화면의 시트 없는 기록.
    sheet?: true
  }
}

// 시트를 열며 쌓은 기록이면 되돌리고 true, 아니면 false(호출 측이 replace).
export function useSheetEntry(open: boolean): () => boolean {
  const router = useRouter()
  // 뒤로 이동은 비동기. 그 사이 다시 불려도 한 칸만.
  const undoing = useRef<string | undefined>(undefined)
  useEffect(() => {
    undoing.current = undefined
  }, [open])
  return () => {
    // 렌더된 값은 이동 직후 낡은 값.
    const { sheet, __TSR_key } = router.history.location.state
    if (!sheet) return false
    if (undoing.current !== __TSR_key) {
      undoing.current = __TSR_key
      router.history.back()
    }
    return true
  }
}

// 시트 기록까지 건너뛰어 온 화면으로. 앱 안에 온 화면이 없으면 false.
export function leaveScreen(history: RouterHistory): boolean {
  const { sheet, __TSR_index } = history.location.state
  const steps = sheet ? 2 : 1
  if (__TSR_index < steps) return false
  history.go(-steps)
  return true
}
