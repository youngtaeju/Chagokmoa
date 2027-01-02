import { decode } from 'blurhash'
import { useEffect, useRef } from 'react'

const SIZE = 32

// 32x32 로 디코드 후 CSS 로 늘림. 잘못된 해시는 빈 canvas.
// 화면 1000px 안에 들어올 때 그림. 긴 목록을 다시 열 때 한꺼번에 그리는 멈춤 방지.
export function Blurhash({
  hash,
  className,
}: {
  hash: string
  className?: string
}) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const draw = () => {
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, SIZE, SIZE)
      try {
        const image = ctx.createImageData(SIZE, SIZE)
        image.data.set(decode(hash, SIZE, SIZE))
        ctx.putImageData(image, 0, 0)
      } catch {
        // 디코드 실패 시 배경색만.
      }
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        io.disconnect()
        draw()
      },
      { rootMargin: '1000px 0px' },
    )
    io.observe(canvas)
    return () => {
      io.disconnect()
    }
  }, [hash])

  return (
    <canvas
      ref={ref}
      width={SIZE}
      height={SIZE}
      aria-hidden
      className={className}
    />
  )
}
