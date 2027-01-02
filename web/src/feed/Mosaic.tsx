import { Link } from '@tanstack/react-router'
import IconChevron from '~icons/material-symbols/chevron-right-rounded'
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react'
import { useTranslation } from 'react-i18next'
import type { AssetSummary, DaySummary } from '@/api/types'
import { cn } from '@/lib/utils'
import { Blurhash } from '@/timeline/Blurhash'
import { thumbUrl, TILE_FOCUS } from '@/timeline/media'
import { Tile } from '@/timeline/Tile'
import { useProcessingPoll } from '@/timeline/useTimeline'

const MIN_ASPECT = 4 / 5
const MAX_ASPECT = 16 / 9

// 1장 칸 가로/세로 비율. 원본 비율을 세로 4:5 ~ 가로 16:9 로 제한, 크기 모르면 4:3.
export function singleAspect(
  width: number | null,
  height: number | null,
): number {
  if (!width || !height) return 4 / 3
  return Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, width / height))
}

// 처리 중 항목 폴링만 담당. 칸과 형제라 처리 완료 시 링크가 다시 마운트되지 않음(포커스 유지).
function ProcessingPoll({
  item,
  target,
}: {
  item: AssetSummary
  target: RefObject<HTMLElement | null>
}) {
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const el = target.current
    if (!el) return
    const io = new IntersectionObserver(
      (entries) => {
        const last = entries.at(-1)
        if (last) setVisible(last.isIntersecting)
      },
      { rootMargin: '200px 0px' },
    )
    io.observe(el)
    return () => {
      io.disconnect()
    }
  }, [target])
  useProcessingPoll(item, visible)
  return null
}

export function Cell({
  item,
  className,
  style,
  children,
}: {
  item: AssetSummary
  className?: string
  style?: CSSProperties
  children: ReactNode
}) {
  const ref = useRef<HTMLLIElement>(null)
  return (
    <li ref={ref} className={className} style={style}>
      {children}
      {item.status === 'processing' && (
        <ProcessingPoll item={item} target={ref} />
      )}
    </li>
  )
}

// 7장 이상일 때 여섯째 칸. 사진 대신 그날 화면으로.
function MoreCell({
  item,
  date,
  label,
  total,
  baby,
}: {
  item: AssetSummary
  date: string
  label: string
  total: number
  baby: string | undefined
}) {
  const { t } = useTranslation()
  return (
    <Link
      to="/days/$date"
      params={{ date }}
      search={{ baby }}
      aria-label={t('feed.viewAll', { date: label, count: total })}
      className={cn(
        'relative block size-full overflow-hidden bg-muted',
        TILE_FOCUS,
      )}
      style={
        item.dominant_color ? { backgroundColor: item.dominant_color } : {}
      }
    >
      {item.blurhash && (
        <Blurhash hash={item.blurhash} className="absolute inset-0 size-full" />
      )}
      {item.status === 'ready' && (
        <img
          src={thumbUrl(item.id)}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
        />
      )}
      <span
        aria-hidden
        className="absolute inset-0 grid place-items-center bg-black/50 text-xl font-extrabold text-white tabular-nums"
      >
        +{total - MAX_CELLS}
      </span>
    </Link>
  )
}

// 칸 오른쪽 아래. 안 보이는 비슷한 사진 수, 그날 화면으로.
// 칸 안에서 사진 링크의 형제. 영상 칸이면 재생 길이 위로 올림.
// 누르는 영역은 44px, 보이는 알약은 안쪽 span. 칸이 176px 보다 좁으면 작은 글자, 그래도 넘치면 말줄임.
function SimilarLink({
  date,
  label,
  count,
  baby,
  raised,
}: {
  date: string
  label: string
  count: number
  baby: string | undefined
  raised: boolean
}) {
  const { t } = useTranslation()
  const text = t('feed.similar', { count })
  return (
    <Link
      to="/days/$date"
      params={{ date }}
      search={{ baby }}
      aria-label={`${label} ${text}`}
      className={cn(
        'absolute right-0 flex min-h-11 max-w-full items-end p-1 focus-visible:-outline-offset-2',
        raised ? 'bottom-5' : 'bottom-0',
      )}
    >
      <span className="flex min-w-0 items-center rounded-full bg-black/65 py-1 pr-1 pl-3 text-xs font-semibold text-white tabular-nums @max-[11rem]:text-2xs">
        <span className="truncate">{text}</span>
        <IconChevron aria-hidden className="size-4 shrink-0" />
      </span>
    </Link>
  )
}

// 서버 대표 사진 상한과 같음.
const MAX_CELLS = 6

// 6열 격자 안 칸 모양. sizes 는 피드 폭(데스크톱 최대 640px) 기준 이미지 후보 크기.
// BIG 높이는 옆 작은 칸 두 줄이 정함.
type Slot = { cell: string; sizes: string }
const SINGLE: Slot = {
  cell: 'col-span-6',
  sizes: '(min-width: 640px) 640px, 100vw',
}
const WIDE: Slot = { ...SINGLE, cell: 'col-span-6 aspect-[3/2]' }
const HALF: Slot = {
  cell: 'col-span-3 aspect-square',
  sizes: '(min-width: 640px) 320px, 50vw',
}
const BIG: Slot = {
  cell: 'col-span-4 row-span-2',
  sizes: '(min-width: 640px) 427px, 67vw',
}
const SMALL: Slot = {
  cell: 'col-span-2 aspect-square',
  sizes: '(min-width: 640px) 213px, 33vw',
}

function slotOf(count: number, index: number): Slot {
  if (count === 1) return SINGLE
  if (count === 2 || (count === 5 && index < 2)) return HALF
  if (index > 0) return SMALL
  return count === 4 ? WIDE : BIG
}

// "비슷한 사진 N장" 자리. 칸 수별 윗줄 마지막 칸(작은 칸에는 글자가 안 들어감).
const SIMILAR_AT: Record<number, number> = { 1: 0, 2: 1, 3: 0, 4: 0, 5: 1 }

// 서로 다른 장면 최대 6칸. 1칸 원본 비율, 2칸 반반, 3칸 큰 1 + 작은 2, 4칸 전체 폭 + 아래 3, 5칸 위 2 + 아래 3, 6칸 큰 1 + 작은 5.
// 6칸 미만에서 안 보이는 사진은 모두 보이는 사진과 비슷한 사진. 6칸이면 더 있는 장면이 섞여 +N.
// 화면 끝까지, 모서리 0, 간격 3px.
export function Mosaic({
  day,
  label,
  baby,
  timezone,
}: {
  day: DaySummary
  label: string
  baby: string | undefined
  timezone: string | undefined
}) {
  const items = day.preview
  const total = day.photo_count + day.video_count
  const count = items.length
  const hidden = total - count
  if (count === 0) return null

  return (
    <ul className="grid grid-cols-6 gap-[3px]">
      {items.map((item, i) => {
        const { cell, sizes } = slotOf(count, i)
        return (
          <Cell
            key={item.id}
            item={item}
            className={`@container relative ${cell}`}
            style={
              count === 1
                ? { aspectRatio: singleAspect(item.width, item.height) }
                : undefined
            }
          >
            {i === MAX_CELLS - 1 && hidden > 0 ? (
              <MoreCell
                item={item}
                date={day.date}
                label={label}
                total={total}
                baby={baby}
              />
            ) : (
              <Tile
                item={item}
                baby={baby}
                timezone={timezone}
                sizes={sizes}
                className="aspect-auto size-full"
              />
            )}
            {hidden > 0 && i === SIMILAR_AT[count] && (
              <SimilarLink
                date={day.date}
                label={label}
                count={hidden}
                baby={baby}
                raised={item.kind === 'video'}
              />
            )}
          </Cell>
        )
      })}
    </ul>
  )
}
