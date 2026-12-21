export type Fit = { mode: 'cover'; position: string } | { mode: 'contain' }

// 이 비율까지 잘리면 칸을 채움.
export const MAX_CROP = 0.3
// 경계값(0.3)이 부동소수 오차로 넘치지 않게.
const EPSILON = 1e-9

// 칸을 채울 때 잘려 나가는 사진의 비율.
export function cropLoss(
  cellW: number,
  cellH: number,
  photoW: number,
  photoH: number,
): number {
  const cell = cellW / cellH
  const photo = photoW / photoH
  return 1 - Math.min(cell / photo, photo / cell)
}

// 크기를 모르거나 칸이 안 보이면 전체 표시. 위아래가 잘리면 위쪽을 더 남김.
export function fitFor(
  cellW: number,
  cellH: number,
  photo: { width: number | null; height: number | null },
): Fit {
  const { width, height } = photo
  if (
    width === null ||
    height === null ||
    !(width > 0 && height > 0 && cellW > 0 && cellH > 0)
  ) {
    return { mode: 'contain' }
  }
  if (cropLoss(cellW, cellH, width, height) > MAX_CROP + EPSILON) {
    return { mode: 'contain' }
  }
  const tall = width / height < cellW / cellH
  return { mode: 'cover', position: tall ? '50% 35%' : '50% 50%' }
}
