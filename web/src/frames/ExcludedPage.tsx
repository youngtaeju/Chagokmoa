import IconAdd from '~icons/material-symbols/add-rounded'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActionBar } from '@/components/ActionBar'
import { SubPage } from '@/components/SubPage'
import { Button } from '@/components/ui/button'
import { useBrowserOnline } from '@/pwa/OfflineBanner'
import { useSettings } from '@/settings/useSettings'
import { AssetPickerSheet } from '@/stories/AssetPickerSheet'
import { AssetGrid } from '@/timeline/AssetGrid'
import { useExclude, useExcludedPhotos, useInclude } from './useExcluded'

// /settings/frames/excluded. 모든 액자에서 제외한 사진 격자. 고르기 모드로 되돌리기.
export function ExcludedPage() {
  const { t } = useTranslation()
  const online = useBrowserOnline()
  const timezone = useSettings()?.timezone
  const photos = useExcludedPhotos()
  const exclude = useExclude()
  const include = useInclude()
  const [picking, setPicking] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())

  // 요청 중 선택 고정. 성공하면 선택을 비우므로 그사이 바꾼 선택이 버려지지 않게.
  const including = include.isPending
  const toggle = useCallback(
    (assetId: string) => {
      if (including) return
      setSelected((prev) => {
        const next = new Set(prev)
        if (!next.delete(assetId)) next.add(assetId)
        return next
      })
    },
    [including],
  )
  const hasPhotos = photos.items.length > 0
  // 버튼이 사라진 뒤 포커스. 고르기 모드에 들어가면 취소, 나오면 고르기 버튼.
  // 목록이 비어 고르기 버튼이 없으면 제외할 사진 고르기 버튼. 버튼은 맨 위라 스크롤은 보던 자리 유지.
  const pickButton = useRef<HTMLButtonElement>(null)
  const selectButton = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const focusAfter = useRef<'cancel' | 'select' | null>(null)
  useEffect(() => {
    const target = focusAfter.current
    focusAfter.current = null
    // 이미 다른 곳으로 옮긴 포커스 유지.
    if (!target || document.activeElement !== document.body) return
    if (target === 'cancel') cancelButton.current?.focus()
    else {
      ;(selectButton.current ?? pickButton.current)?.focus({
        preventScroll: true,
      })
    }
  }, [selecting, hasPhotos])
  // 정리 함수는 버튼이 DOM 에서 빠지기 직전 실행. 고정 콜백이라 화면에 있는 동안은 실행 안 됨.
  const attachSelectButton = useCallback((button: HTMLButtonElement) => {
    selectButton.current = button
    return () => {
      selectButton.current = null
      if (document.activeElement === button) focusAfter.current ??= 'select'
    }
  }, [])
  const startSelect = () => {
    focusAfter.current = 'cancel'
    setSelecting(true)
  }
  const endSelect = () => {
    focusAfter.current = 'select'
    setSelecting(false)
    setSelected(new Set())
  }

  return (
    <SubPage title={t('frames.excludedTitle')} backTo="/settings/frames">
      <p className="text-sm text-muted-foreground">
        {t('frames.excludedIntro')}
      </p>
      {!selecting && (
        <div className="flex gap-2">
          <Button
            ref={pickButton}
            className="h-11 rounded-full bg-accent-soft px-4 text-xs font-semibold text-accent-ink hover:bg-accent-soft/80"
            // 요청 중에 열면 제외 전 목록이 보임.
            disabled={!online || exclude.isPending}
            onClick={() => {
              setPicking(true)
            }}
          >
            <IconAdd aria-hidden className="size-5" />
            {t('frames.excludedPick')}
          </Button>
          {/* 되돌릴 사진이 있을 때만. */}
          {hasPhotos && (
            <Button
              ref={attachSelectButton}
              variant="secondary"
              className="h-11 rounded-full px-4 text-xs font-semibold"
              disabled={!online}
              onClick={startSelect}
            >
              {t('albums.select')}
            </Button>
          )}
        </div>
      )}
      <AssetGrid
        {...photos}
        timezone={timezone}
        label={t('frames.excludedTitle')}
        empty={
          <p className="py-16 text-center text-base">
            {t('frames.excludedEmpty')}
          </p>
        }
        selectable={selecting}
        selected={selected}
        onToggle={toggle}
      />
      {selecting && (
        <ActionBar className="gap-2 px-4">
          <Button
            ref={cancelButton}
            variant="outline"
            className="flex-1 px-3"
            disabled={including}
            onClick={endSelect}
          >
            {t('common.cancel')}
          </Button>
          <Button
            // 좁은 화면의 긴 영문은 두 줄.
            className="flex-1 px-3 py-0 leading-tight max-[359px]:basis-auto max-[359px]:whitespace-normal"
            disabled={selected.size === 0 || including || !online}
            onClick={() => {
              include.mutate([...selected], { onSuccess: endSelect })
            }}
          >
            {t('frames.includeSelected', { count: selected.size })}
          </Button>
        </ActionBar>
      )}
      {picking && (
        <AssetPickerSheet
          frameCandidates
          selected={[]}
          doneDisabled={!online}
          onClose={() => {
            setPicking(false)
          }}
          onDone={(assets) => {
            setPicking(false)
            if (assets.length > 0)
              exclude.mutate({ ids: assets.map((a) => a.id) })
          }}
        />
      )}
    </SubPage>
  )
}
