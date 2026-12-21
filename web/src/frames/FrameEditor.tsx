import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { api, call } from '@/api/client'
import { ApiError } from '@/api/errors'
import type { Frame, FrameSettings } from '@/api/types'
import { Field, FormError } from '@/components/Field'
import { errorMessage } from '@/i18n'
import { SelectField } from '@/components/NativeSelect'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useAlbums } from '@/albums/useAlbums'
import { useBabies } from '@/timeline/useBabies'
import { framesKey } from './useFrames'

const INTERVALS = [
  { seconds: 10, label: 'frames.interval10' },
  { seconds: 30, label: 'frames.interval30' },
  { seconds: 60, label: 'frames.interval60' },
  { seconds: 300, label: 'frames.interval300' },
] as const
const SCOPES = [
  { value: 'all', label: 'frames.scopeAll' },
  { value: 'babies', label: 'frames.scopeBabies' },
  { value: 'album', label: 'frames.scopeAlbum' },
] as const

// 고른 앨범, 아기가 삭제돼 사진을 못 보여 주는 설정.
export function needsPick(s: FrameSettings): boolean {
  return (
    (s.scope === 'album' && s.album_id === null) ||
    (s.scope === 'babies' && s.baby_ids.length === 0)
  )
}

function sameSettings(a: FrameSettings, b: FrameSettings): boolean {
  return (
    a.scope === b.scope &&
    a.album_id === b.album_id &&
    a.interval_seconds === b.interval_seconds &&
    a.night_enabled === b.night_enabled &&
    a.night_start === b.night_start &&
    a.night_end === b.night_end &&
    a.show_info === b.show_info &&
    a.blur_fill === b.blur_fill &&
    a.baby_ids.length === b.baby_ids.length &&
    a.baby_ids.every((id) => b.baby_ids.includes(id))
  )
}

// 범위에 안 맞는 값은 비움. 서버가 검증하는 조합.
function normalize(s: FrameSettings): FrameSettings {
  return {
    ...s,
    baby_ids: s.scope === 'babies' ? s.baby_ids : [],
    album_id: s.scope === 'album' ? s.album_id : null,
  }
}

export function FrameEditor({ frame }: { frame: Frame }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const babies = useBabies()
  const albums = useAlbums()
  const nightId = useId()
  const infoId = useId()
  const infoHintId = useId()
  const blurId = useId()
  const blurHintId = useId()
  const [name, setName] = useState(frame.name)
  const [draft, setDraft] = useState(frame.settings)
  const [confirming, setConfirming] = useState(false)

  const settings = normalize(draft)
  const nameChanged = name.trim() !== frame.name
  const settingsChanged = !sameSettings(settings, frame.settings)
  const settingsValid = !needsPick(settings)
  const timesValid =
    !settings.night_enabled ||
    (settings.night_start !== '' && settings.night_end !== '')
  const canSave =
    (nameChanged || settingsChanged) &&
    name.trim() !== '' &&
    (!settingsChanged || (settingsValid && timesValid))

  function update(patch: Partial<FrameSettings>) {
    setDraft((d) => ({ ...d, ...patch }))
  }

  // 다른 곳에서 연결이 끊긴 액자. 목록을 새로 받아 행을 정리.
  function refreshIfGone(e: unknown): boolean {
    if (e instanceof ApiError && e.key === 'frame.notFound') {
      void qc.invalidateQueries({ queryKey: framesKey })
      return true
    }
    return false
  }

  const save = useMutation({
    mutationFn: () =>
      call(
        api.PATCH('/api/frames/{id}', {
          params: { path: { id: frame.id } },
          body: {
            ...(nameChanged ? { name: name.trim() } : {}),
            ...(settingsChanged ? { settings } : {}),
          },
        }),
      ),
    onSuccess: (saved) => {
      qc.setQueryData<{ frames: Frame[] }>(framesKey, (old) =>
        old
          ? { frames: old.frames.map((f) => (f.id === saved.id ? saved : f)) }
          : old,
      )
      setName(saved.name)
      setDraft(saved.settings)
      toast(t('frames.saved'))
    },
    onError: (e) => {
      // 행이 사라져 FormError 를 못 보여 주므로 토스트로 안내.
      if (refreshIfGone(e)) toast(errorMessage(t, e))
    },
  })

  const remove = useMutation({
    mutationFn: () =>
      call(
        api.DELETE('/api/frames/{id}', { params: { path: { id: frame.id } } }),
      ),
    onSuccess: () => {
      setConfirming(false)
      qc.setQueryData<{ frames: Frame[] }>(framesKey, (old) =>
        old ? { frames: old.frames.filter((f) => f.id !== frame.id) } : old,
      )
      toast(t('frames.disconnected'))
    },
    // 이미 끊긴 액자는 목적 달성. 대화상자를 닫고 행만 정리.
    onError: (e) => {
      if (refreshIfGone(e)) setConfirming(false)
    },
  })

  return (
    <form
      className="grid gap-4 border-t border-border px-3 pt-4 pb-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (canSave) save.mutate()
      }}
    >
      <Field
        label={t('frames.nameEdit')}
        value={name}
        maxLength={50}
        onChange={(e) => {
          setName(e.target.value)
        }}
      />
      {needsPick(frame.settings) && (
        <p role="status" className="text-sm font-semibold text-destructive">
          {t('frames.needsPick')}
        </p>
      )}
      <SelectField
        label={t('frames.scope')}
        value={draft.scope}
        onChange={(e) => {
          update({ scope: e.target.value as FrameSettings['scope'] })
        }}
      >
        {SCOPES.map((s) => (
          <option key={s.value} value={s.value}>
            {t(s.label)}
          </option>
        ))}
      </SelectField>
      {draft.scope === 'babies' && (
        <fieldset className="grid gap-2">
          <legend className="pb-2 text-sm font-medium">
            {t('frames.babies')}
          </legend>
          <FormError error={babies.error} />
          {babies.data?.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {t('frames.noBabies')}
            </p>
          )}
          {babies.data?.map((b) => (
            <BabyCheck
              key={b.id}
              label={b.name}
              checked={draft.baby_ids.includes(b.id)}
              onChange={(on) => {
                update({
                  baby_ids: on
                    ? [...draft.baby_ids, b.id]
                    : draft.baby_ids.filter((id) => id !== b.id),
                })
              }}
            />
          ))}
        </fieldset>
      )}
      {draft.scope === 'album' && (
        <div className="grid gap-2">
          <SelectField
            label={t('frames.album')}
            value={draft.album_id ?? ''}
            onChange={(e) => {
              update({ album_id: e.target.value || null })
            }}
          >
            <option value="" disabled>
              {t('frames.albumPick')}
            </option>
            {albums.data?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </SelectField>
          <FormError error={albums.error} />
          {albums.data?.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {t('frames.noAlbums')}
            </p>
          )}
        </div>
      )}
      <SelectField
        label={t('frames.interval')}
        value={draft.interval_seconds}
        onChange={(e) => {
          update({ interval_seconds: Number(e.target.value) })
        }}
      >
        {INTERVALS.map((i) => (
          <option key={i.seconds} value={i.seconds}>
            {t(i.label)}
          </option>
        ))}
      </SelectField>
      <div className="flex min-h-11 items-center gap-3">
        <span id={nightId} className="flex-1 text-sm font-medium">
          {t('frames.night')}
        </span>
        <Switch
          aria-labelledby={nightId}
          checked={draft.night_enabled}
          onCheckedChange={(on) => {
            // 끄면 비운 시각은 저장된 값으로 복구. 안 보이는 빈 값이 전송되지 않게.
            update({
              night_enabled: on,
              night_start: draft.night_start || frame.settings.night_start,
              night_end: draft.night_end || frame.settings.night_end,
            })
          }}
        />
      </div>
      {draft.night_enabled && (
        <div className="grid grid-cols-2 gap-3">
          <Field
            label={t('frames.nightStart')}
            type="time"
            required
            value={draft.night_start}
            onChange={(e) => {
              update({ night_start: e.target.value })
            }}
          />
          <Field
            label={t('frames.nightEnd')}
            type="time"
            required
            value={draft.night_end}
            onChange={(e) => {
              update({ night_end: e.target.value })
            }}
          />
        </div>
      )}
      <div className="flex min-h-11 items-center gap-3">
        <div className="grid flex-1 gap-0.5">
          <span id={infoId} className="text-sm font-medium">
            {t('frames.showInfo')}
          </span>
          <span id={infoHintId} className="text-xs text-muted-foreground">
            {t('frames.showInfoHint')}
          </span>
        </div>
        <Switch
          aria-labelledby={infoId}
          aria-describedby={infoHintId}
          checked={draft.show_info}
          onCheckedChange={(on) => {
            update({ show_info: on })
          }}
        />
      </div>
      <div className="flex min-h-11 items-center gap-3">
        <div className="grid flex-1 gap-0.5">
          <span id={blurId} className="text-sm font-medium">
            {t('frames.blurFill')}
          </span>
          <span id={blurHintId} className="text-xs text-muted-foreground">
            {t('frames.blurFillHint')}
          </span>
        </div>
        <Switch
          aria-labelledby={blurId}
          aria-describedby={blurHintId}
          checked={draft.blur_fill}
          onCheckedChange={(on) => {
            update({ blur_fill: on })
          }}
        />
      </div>
      <FormError error={save.error} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          className="text-destructive"
          onClick={() => {
            setConfirming(true)
          }}
        >
          {t('frames.disconnect')}
        </Button>
        <Button type="submit" disabled={!canSave || save.isPending}>
          {t('common.save')}
        </Button>
      </div>
      <Dialog
        open={confirming}
        onOpenChange={(open) => {
          if (!open) {
            setConfirming(false)
            remove.reset()
          }
        }}
      >
        <DialogContent role="alertdialog">
          <DialogHeader>
            <DialogTitle>{t('frames.disconnectTitle')}</DialogTitle>
            <DialogDescription>
              {t('frames.disconnectConfirm')}
            </DialogDescription>
          </DialogHeader>
          <FormError error={remove.error} />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setConfirming(false)
                remove.reset()
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => {
                remove.mutate()
              }}
            >
              {t('frames.disconnect')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  )
}

function BabyCheck({
  label,
  checked,
  onChange,
}: {
  label: string
  checked: boolean
  onChange: (on: boolean) => void
}) {
  const id = useId()
  return (
    <div className="flex min-h-11 items-center gap-3">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(v) => {
          onChange(v === true)
        }}
      />
      <Label htmlFor={id} className="flex-1">
        {label}
      </Label>
    </div>
  )
}
