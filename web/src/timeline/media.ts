import type { Asset, AssetSummary } from '@/api/types'

// 웹은 쿠키 인증. media token 미사용.
function base(id: string): string {
  return `/api/assets/${id}`
}

export function thumbUrl(id: string): string {
  return `${base(id)}/thumb.webp`
}

// WebP 는 항상 생성(AVIF 만 설정 의존).
export function previewUrl(id: string): string {
  return `${base(id)}/preview.webp`
}

// 파생물에 있는 형식만.
export function previewSources(a: AssetSummary | Asset): {
  avif?: string
  webp?: string
} {
  const formats = a.derivatives.preview?.formats ?? []
  return {
    ...(formats.includes('avif') && { avif: `${base(a.id)}/preview.avif` }),
    ...(formats.includes('webp') && { webp: `${base(a.id)}/preview.webp` }),
  }
}

export function largeUrl(id: string): string {
  return `${base(id)}/large.webp`
}

export function videoUrl(id: string): string {
  return `${base(id)}/video`
}

export function originalUrl(id: string): string {
  return `${base(id)}/original`
}

// 사진 칸 포커스 테두리. 칸 안 이미지가 outline 을 덮어 위에 겹쳐 그림. 안쪽 바탕색 줄은 어두운 사진 대비용.
export const TILE_FOCUS =
  'focus-visible:z-10 focus-visible:-outline-offset-2 focus-visible:after:absolute focus-visible:after:inset-0 focus-visible:after:border-[3px] focus-visible:after:border-ring focus-visible:after:inset-ring-2 focus-visible:after:inset-ring-background'
