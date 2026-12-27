// 홈 알림 켜기 카드의 숨김 기록(기기 저장). 'never' 또는 다시 보일 시각(ms).
const KEY = 'cgm.push.prompt'
const LATER_MS = 7 * 24 * 60 * 60 * 1000

export function isPromptHidden(): boolean {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'never') return true
    const left = Number(v) - Date.now()
    // 7일 초과는 기기 시계가 미래일 때 남긴 기록이라 무효.
    return left > 0 && left <= LATER_MS
  } catch {
    return false
  }
}

export function hidePrompt(until: 'later' | 'never'): void {
  try {
    localStorage.setItem(
      KEY,
      until === 'never' ? until : String(Date.now() + LATER_MS),
    )
  } catch {
    // 저장 불가. 카드는 화면 상태로만 닫힘.
  }
}

export function clearPromptRecord(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // 저장 불가면 지울 기록도 없음.
  }
}
