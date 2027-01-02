import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import type { Baby } from '@/api/types'
import { cn } from '@/lib/utils'

// 아기 필터(?baby=). 선택 = 글자색 테두리, 나머지 = 옅은 테두리.
// onSelect: 지정 시 그 화면 안 이동(달력 등). 없으면 홈으로.
export function BabyChips({
  babies,
  selected,
  onSelect,
}: {
  babies: Baby[]
  selected: string | undefined
  onSelect?: (id?: string) => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const chips = [
    { id: undefined, name: t('feed.all') },
    ...babies.map((b) => ({ id: b.id, name: b.name })),
  ]
  return (
    <div
      role="group"
      aria-label={t('feed.babyFilter')}
      className="-mx-4 flex gap-2 overflow-x-auto px-4"
    >
      {chips.map(({ id, name }) => {
        const active = id === selected
        return (
          // 포커스 선은 선택 테두리 안쪽으로 띄움. 바깥은 가로 스크롤 줄에서 잘림.
          <button
            key={id ?? ''}
            type="button"
            aria-pressed={active}
            onClick={() => {
              if (onSelect) onSelect(id)
              else
                void navigate({ to: '/', search: { baby: id }, replace: true })
            }}
            className={cn(
              'h-11 max-w-48 shrink-0 truncate rounded-full px-4 text-sm inset-ring focus-visible:-outline-offset-6',
              active
                ? 'font-bold inset-ring-2 inset-ring-foreground'
                : 'font-semibold inset-ring-border',
            )}
          >
            {name}
          </button>
        )
      })}
    </div>
  )
}
