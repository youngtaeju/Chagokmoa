import type { FramePhoto } from '@/api/types'

export type Slide = [FramePhoto] | [FramePhoto, FramePhoto]

type Orientation = 'landscape' | 'portrait' | null

// 정사각형과 크기 모름은 null(짝 대상 아님).
function orientation(p: FramePhoto): Orientation {
  if (p.width === null || p.height === null) return null
  if (p.width > p.height) return 'landscape'
  if (p.height > p.width) return 'portrait'
  return null
}

// 화면과 다른 방향 사진을 같은 방향의 다음 사진과 짝. 추억은 추억끼리만. 입력 불변.
export function toSlides(photos: FramePhoto[], landscape: boolean): Slide[] {
  const pairable: Orientation = landscape ? 'portrait' : 'landscape'
  const used = new Set<number>()
  const slides: Slide[] = []
  photos.forEach((photo, i) => {
    if (used.has(i)) return
    if (orientation(photo) === pairable) {
      for (let j = i + 1; j < photos.length; j++) {
        const other = photos[j]
        if (
          other &&
          !used.has(j) &&
          orientation(other) === pairable &&
          (other.memory !== null) === (photo.memory !== null)
        ) {
          used.add(j)
          slides.push([photo, other])
          return
        }
      }
    }
    slides.push([photo])
  })
  return slides
}
