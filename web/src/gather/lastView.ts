// 모아보기에서 마지막으로 본 화면. 기기별 저장.
const KEY = 'cgm.gather.last'

export const GATHER_PATHS = [
  '/dates',
  '/calendar',
  '/albums',
  '/albums/favorites',
  '/albums/videos',
] as const

export type GatherPath = (typeof GATHER_PATHS)[number]

function toGatherPath(path: string | null): GatherPath | undefined {
  return GATHER_PATHS.find((p) => p === path || `${p}/` === path)
}

// 저장한 적 없거나 모르는 값이면 날짜.
export function loadLastView(): GatherPath {
  try {
    return toGatherPath(localStorage.getItem(KEY)) ?? '/dates'
  } catch {
    return '/dates'
  }
}

// 주소가 모아보기 화면이면 그 화면, 밖이면 마지막으로 본 화면.
export function gatherView(pathname: string): GatherPath {
  return toGatherPath(pathname) ?? loadLastView()
}

export function saveLastView(path: GatherPath): void {
  try {
    localStorage.setItem(KEY, path)
  } catch {
    // 저장 불가(사생활 보호 모드 등)면 날짜로.
  }
}
