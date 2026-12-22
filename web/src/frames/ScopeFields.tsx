import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { useAlbums } from '@/albums/useAlbums'
import type { FrameSettings } from '@/api/types'
import { FormError } from '@/components/Field'
import { SelectField } from '@/components/NativeSelect'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { useBabies } from '@/timeline/useBabies'

export type ScopeValue = Pick<FrameSettings, 'scope' | 'baby_ids' | 'album_id'>

const SCOPES = [
  { value: 'all', label: 'frames.scopeAll' },
  { value: 'babies', label: 'frames.scopeBabies' },
  { value: 'album', label: 'frames.scopeAlbum' },
] as const

// 고른 앨범, 아기가 삭제돼 사진을 못 보여 주는 설정.
export function needsPick(s: ScopeValue): boolean {
  return (
    (s.scope === 'album' && s.album_id === null) ||
    (s.scope === 'babies' && s.baby_ids.length === 0)
  )
}

// 범위에 안 맞는 값은 비움. 서버가 검증하는 조합.
export function normalizeScope<T extends ScopeValue>(s: T): T {
  return {
    ...s,
    baby_ids: s.scope === 'babies' ? s.baby_ids : [],
    album_id: s.scope === 'album' ? s.album_id : null,
  }
}

// 보여 줄 사진 범위 입력. 등록 폼과 편집 폼 공용.
export function ScopeFields({
  value,
  onChange,
}: {
  value: ScopeValue
  onChange: (patch: Partial<ScopeValue>) => void
}) {
  const { t } = useTranslation()
  const babies = useBabies()
  const albums = useAlbums()
  return (
    <>
      <SelectField
        label={t('frames.scope')}
        value={value.scope}
        onChange={(e) => {
          onChange({ scope: e.target.value as ScopeValue['scope'] })
        }}
      >
        {SCOPES.map((s) => (
          <option key={s.value} value={s.value}>
            {t(s.label)}
          </option>
        ))}
      </SelectField>
      {value.scope === 'babies' && (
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
              checked={value.baby_ids.includes(b.id)}
              onChange={(on) => {
                onChange({
                  baby_ids: on
                    ? [...value.baby_ids, b.id]
                    : value.baby_ids.filter((id) => id !== b.id),
                })
              }}
            />
          ))}
        </fieldset>
      )}
      {value.scope === 'album' && (
        <div className="grid gap-2">
          <SelectField
            label={t('frames.album')}
            value={value.album_id ?? ''}
            onChange={(e) => {
              onChange({ album_id: e.target.value || null })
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
    </>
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
