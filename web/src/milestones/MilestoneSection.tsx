import { Link } from '@tanstack/react-router'
import IconAdd from '~icons/material-symbols/add-rounded'
import IconMilestone from '~icons/material-symbols/celebration-outline-rounded'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Baby, MilestoneSummary } from '@/api/types'
import { Button } from '@/components/ui/button'
import { isBorn, useCanRecord } from '@/growth/useGrowth'
import { errorMessage } from '@/i18n'
import { formatAgeLine } from '@/lib/age'
import { formatShortDate } from '@/lib/dates'
import { useToday } from '@/settings/useSettings'
import { thumbUrl } from '@/timeline/media'
import { milestoneLabel } from './labels'
import { MilestonePickerSheet } from './MilestonePickerSheet'
import { useMilestones } from './useMilestones'

// 줄 앞 사진 하나(장식). 준비된 사진이 없으면 아이콘 칸.
function Photo({ m }: { m: MilestoneSummary }) {
  const photo = m.previews.find((a) => a.status === 'ready')
  return (
    <span
      aria-hidden
      className="grid size-15 shrink-0 place-items-center overflow-hidden rounded-xl bg-muted text-muted-foreground"
      style={
        photo?.dominant_color ? { backgroundColor: photo.dominant_color } : {}
      }
    >
      {photo ? (
        <img
          src={thumbUrl(photo.id)}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
        />
      ) : (
        <IconMilestone className="size-7" />
      )}
    </span>
  )
}

// 아기 화면 "마일스톤". 최근 순 목록(사진 하나, 이름, 그때 나이와 날짜), 기록 추가.
export function MilestoneSection({ baby }: { baby: Baby }) {
  const { t, i18n } = useTranslation()
  const today = useToday()
  const canRecord = useCanRecord(baby)
  const milestones = useMilestones(baby.id)
  const [adding, setAdding] = useState(false)
  const titleId = useId()
  // 서버는 달성일 오름차순.
  const items = [...(milestones.data ?? [])].reverse()

  return (
    <section aria-labelledby={titleId} className="grid gap-3">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h2 id={titleId} className="text-lg font-bold">
          {t('milestones.title')}
        </h2>
        {canRecord && (
          <Button
            variant="ghost"
            className="-mr-3 text-accent-ink"
            aria-label={t('milestones.addLabel')}
            onClick={() => {
              setAdding(true)
            }}
          >
            <IconAdd aria-hidden className="size-5" />
            {t('milestones.add')}
          </Button>
        )}
      </div>
      {!isBorn(baby, today) ? (
        <p className="text-sm text-muted-foreground">
          {t('milestones.unborn')}
        </p>
      ) : milestones.isPending ? (
        <p className="text-sm text-muted-foreground">{t('common.loading')}</p>
      ) : milestones.isError ? (
        <div className="grid justify-items-start gap-3">
          <p className="text-sm">{errorMessage(t, milestones.error)}</p>
          <Button variant="outline" onClick={() => void milestones.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('milestones.empty')}</p>
      ) : (
        <ol aria-label={t('milestones.listLabel')} className="grid">
          {items.map((m) => {
            const name = milestoneLabel(t, m)
            const date = formatShortDate(m.achieved_on, today, i18n.language)
            const age = formatAgeLine(t, baby.birth_date, m.achieved_on)
            const label = [
              name,
              age,
              date,
              m.asset_count > 0
                ? t('feed.photos', { count: m.asset_count })
                : null,
            ]
              .filter(Boolean)
              .join(', ')
            return (
              <li key={m.id}>
                <Link
                  to="/milestones/$id"
                  params={{ id: m.id }}
                  aria-label={label}
                  className="flex items-center gap-3.5 rounded-xl py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Photo m={m} />
                  <span className="grid min-w-0 flex-1">
                    <span className="text-base font-bold">{name}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {[age, date].filter(Boolean).join(', ')}
                    </span>
                  </span>
                </Link>
              </li>
            )
          })}
        </ol>
      )}
      {adding && (
        <MilestonePickerSheet
          babyId={baby.id}
          onClose={() => {
            setAdding(false)
          }}
        />
      )}
    </section>
  )
}
