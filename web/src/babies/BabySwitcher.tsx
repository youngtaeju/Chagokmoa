import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import type { Baby } from '@/api/types'
import { Avatar } from './Avatar'

// 아기 2명 이상일 때 맨 위 얼굴과 이름 줄. 선택 = aria-current(라우터) + 글자색 테두리.
// 넘치면 다음 줄로(고른 아기가 화면 밖에 숨지 않게).
export function BabySwitcher({ babies }: { babies: Baby[] }) {
  const { t } = useTranslation()
  return (
    <nav aria-label={t('babies.switcher')}>
      <ul className="flex flex-wrap gap-2">
        {babies.map((b) => (
          <li key={b.id} className="max-w-full">
            <Link
              to="/babies/$id"
              params={{ id: b.id }}
              replace
              aria-label={b.name}
              className="flex h-13 items-center gap-2 rounded-full pr-4 pl-1.5 text-sm font-semibold inset-ring inset-ring-border data-[status=active]:font-bold data-[status=active]:inset-ring-2 data-[status=active]:inset-ring-foreground"
            >
              <Avatar baby={b} size={40} />
              <span className="truncate">{b.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
