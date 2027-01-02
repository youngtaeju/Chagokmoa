import { Link } from '@tanstack/react-router'
import IconAdd from '~icons/material-symbols/add-rounded'
import IconChevron from '~icons/material-symbols/chevron-right-rounded'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Baby, GrowthRecord } from '@/api/types'
import { Button } from '@/components/ui/button'
import { errorMessage } from '@/i18n'
import { formatShortDate } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { useToday } from '@/settings/useSettings'
import { GrowthChart } from './GrowthChart'
import { GrowthSheet } from './GrowthSheet'
import type { GrowthKind } from './lms'
import {
  formatMeasure,
  isBorn,
  latestValues,
  useCanRecord,
  useGrowth,
} from './useGrowth'

// 최근 키와 몸무게. 같은 날 쟀으면 날짜는 아래 한 번, 다르면 값마다.
function Latest({ records }: { records: readonly GrowthRecord[] }) {
  const { t, i18n } = useTranslation()
  const today = useToday()
  const items = latestValues(records)
  const [first] = items
  if (!first) return null
  const dateOf = (date: string) => formatShortDate(date, today, i18n.language)
  const sameDay = items.every((v) => v.measuredOn === first.measuredOn)
  return (
    <div
      data-testid="growth-latest"
      className="text-xs text-muted-foreground tabular-nums"
    >
      <dl className="flex flex-wrap gap-x-6 gap-y-2">
        {items.map(({ kind, value, measuredOn }) => (
          <div key={kind} className="flex flex-col">
            <dt>{t(`growth.${kind}`)}</dt>
            <dd className="order-first text-2xl font-bold text-foreground">
              {formatMeasure(t, i18n.language, kind, value)}
            </dd>
            {!sameDay && <dd>{dateOf(measuredOn)}</dd>}
          </div>
        ))}
      </dl>
      {sameDay && <p className="mt-1">{dateOf(first.measuredOn)}</p>}
    </div>
  )
}

// 아기 화면 "성장". 최근 값, 키/몸무게 탭, 차트, 기록 추가와 전체 보기.
export function GrowthSection({ baby }: { baby: Baby }) {
  const { t } = useTranslation()
  const today = useToday()
  const growth = useGrowth(baby.id)
  const canRecord = useCanRecord(baby)
  const [picked, setPicked] = useState<GrowthKind | null>(null)
  const [adding, setAdding] = useState(false)
  const titleId = useId()
  const panelId = useId()
  const records = growth.data ?? []
  // 고르기 전에는 값이 있는 탭. 둘 다 있으면 키.
  const kind = picked ?? latestValues(records)[0]?.kind ?? 'height'

  return (
    <section aria-labelledby={titleId} className="grid gap-3">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h2 id={titleId} className="text-lg font-bold">
          {t('growth.title')}
        </h2>
        {canRecord && (
          <Button
            variant="ghost"
            className="-mr-3 text-accent-ink"
            aria-label={t('growth.addLabel')}
            onClick={() => {
              setAdding(true)
            }}
          >
            <IconAdd aria-hidden className="size-5" />
            {t('growth.add')}
          </Button>
        )}
      </div>
      {!isBorn(baby, today) ? (
        <p className="text-sm text-muted-foreground">{t('growth.unborn')}</p>
      ) : growth.isPending ? (
        <p className="text-sm text-muted-foreground">{t('common.loading')}</p>
      ) : growth.isError ? (
        <div className="grid justify-items-start gap-3">
          <p className="text-sm">{errorMessage(t, growth.error)}</p>
          <Button variant="outline" onClick={() => void growth.refetch()}>
            {t('common.retry')}
          </Button>
        </div>
      ) : records.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('growth.empty')}</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 rounded-2xl bg-muted px-4.5 pt-4 pb-2">
          <Latest records={records} />
          <div
            role="tablist"
            aria-label={t('growth.tabs')}
            className="flex gap-2"
          >
            {(['height', 'weight'] as const).map((k) => {
              const on = k === kind
              return (
                // 터치 영역 44px, 보이는 탭은 그 안.
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  aria-controls={panelId}
                  onClick={() => {
                    setPicked(k)
                  }}
                  className="flex h-11 items-center"
                >
                  <span
                    className={cn(
                      'min-w-11 rounded-full border px-3 py-1 text-center text-xs',
                      on
                        ? 'border-foreground bg-foreground font-semibold text-background'
                        : 'border-border bg-background',
                    )}
                  >
                    {k === 'height' ? t('growth.height') : t('growth.weight')}
                  </span>
                </button>
              )
            })}
          </div>
          <div id={panelId} role="tabpanel">
            <GrowthChart records={records} baby={baby} kind={kind} />
          </div>
          <Link
            to="/babies/$id/growth"
            params={{ id: baby.id }}
            className="flex min-h-11 items-center gap-0.5 justify-self-start text-sm font-semibold text-accent-ink"
          >
            {t('growth.viewAll')}
            <IconChevron aria-hidden className="size-5" />
          </Link>
        </div>
      )}
      {adding && (
        <GrowthSheet
          babyId={baby.id}
          onClose={() => {
            setAdding(false)
          }}
        />
      )}
    </section>
  )
}
