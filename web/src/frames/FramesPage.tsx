import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import IconChevron from '~icons/material-symbols/arrow-drop-down-rounded'
import IconNext from '~icons/material-symbols/chevron-right-rounded'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { api, call } from '@/api/client'
import type { Frame } from '@/api/types'
import { Field, FormError } from '@/components/Field'
import { SubPage } from '@/components/SubPage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { useSettings } from '@/settings/useSettings'
import { formatInZone } from '@/viewer/zoned'
import { FrameEditor } from './FrameEditor'
import {
  ScopeFields,
  needsPick,
  normalizeScope,
  type ScopeValue,
} from './ScopeFields'
import { framesKey, framesQuery } from './useFrames'

// 액자 주소 읽기 전용 표시와 복사.
function FrameAddress() {
  const { t } = useTranslation()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [copyFailed, setCopyFailed] = useState(false)
  const url = `${window.location.origin}/frame`

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopyFailed(false)
      toast(t('common.copied'))
    } catch {
      setCopyFailed(true)
      input.current?.select()
    }
  }

  return (
    <div className="grid gap-2">
      <p className="text-sm text-muted-foreground">{t('frames.intro')}</p>
      <Label htmlFor={id}>{t('frames.address')}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          ref={input}
          readOnly
          value={url}
          onFocus={(e) => {
            e.currentTarget.select()
          }}
        />
        <Button type="button" variant="outline" onClick={() => void copy()}>
          {t('common.copy')}
        </Button>
      </div>
      {copyFailed && (
        <p role="alert" className="text-sm text-destructive">
          {t('frames.copyFailed')}
        </p>
      )}
    </div>
  )
}

const ALL_PHOTOS: ScopeValue = { scope: 'all', baby_ids: [], album_id: null }

function ConnectForm() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [scope, setScope] = useState(ALL_PHOTOS)
  const digits = code.replace(/\s/g, '')
  const ready =
    /^\d{6}$/.test(digits) && name.trim() !== '' && !needsPick(scope)
  const connect = useMutation({
    mutationFn: () =>
      call(
        api.POST('/api/frames', {
          body: { code: digits, name: name.trim(), ...normalizeScope(scope) },
        }),
      ),
    onSuccess: async (frame) => {
      // 목록을 아직 못 받았으면 진행 중인 옛 응답을 버리고 다시 받음.
      if (qc.getQueryData(framesKey)) {
        qc.setQueryData<{ frames: Frame[] }>(framesKey, (old) => ({
          frames: [...(old?.frames ?? []), frame],
        }))
      } else {
        await qc.cancelQueries({ queryKey: framesKey })
        void qc.invalidateQueries({ queryKey: framesKey })
      }
      setCode('')
      setName('')
      setScope(ALL_PHOTOS)
      toast(t('frames.connected'))
    },
  })

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (ready) connect.mutate()
      }}
    >
      <h2 className="text-base font-bold">{t('frames.connectTitle')}</h2>
      <Field
        label={t('frames.code')}
        hint={t('frames.codeHint')}
        value={code}
        inputMode="numeric"
        autoComplete="off"
        // 붙여넣기의 가운데 공백("482 913") 허용.
        maxLength={12}
        onChange={(e) => {
          setCode(e.target.value)
        }}
      />
      <Field
        label={t('frames.name')}
        value={name}
        maxLength={50}
        placeholder={t('frames.namePlaceholder')}
        onChange={(e) => {
          setName(e.target.value)
        }}
      />
      <ScopeFields
        value={scope}
        onChange={(patch) => {
          setScope((s) => ({ ...s, ...patch }))
        }}
      />
      <FormError error={connect.error} />
      <div>
        <Button type="submit" disabled={!ready || connect.isPending}>
          {t('frames.connect')}
        </Button>
      </div>
    </form>
  )
}

function FrameItem({ frame }: { frame: Frame }) {
  const { t, i18n } = useTranslation()
  const settings = useSettings()
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const lastSeen = settings
    ? t('settings.lastSeen', {
        time: formatInZone(
          frame.last_seen_at,
          settings.timezone,
          i18n.language,
        ),
      })
    : null
  return (
    <li className="rounded-lg border border-border bg-card">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        className="flex min-h-14 w-full min-w-0 items-center gap-2 rounded-lg p-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        onClick={() => {
          setOpen((o) => !o)
        }}
      >
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate text-sm font-semibold">{frame.name}</span>
          {lastSeen && (
            <span className="text-sm text-muted-foreground">{lastSeen}</span>
          )}
          {!open && needsPick(frame.settings) && (
            <span className="text-sm font-semibold text-destructive">
              {t('frames.needsPick')}
            </span>
          )}
        </span>
        <IconChevron
          aria-hidden
          className={cn(
            'size-6 shrink-0 text-muted-foreground',
            open && 'rotate-180',
          )}
        />
      </button>
      <div id={panelId} hidden={!open}>
        {open && <FrameEditor frame={frame} />}
      </div>
    </li>
  )
}

export function FramesPage() {
  const { t } = useTranslation()
  const frames = useQuery(framesQuery)
  return (
    <SubPage section={t('me.system')} title={t('me.frames')}>
      <div className="mx-auto grid w-full max-w-xl gap-6">
        <FrameAddress />
        <ConnectForm />
        <section className="grid gap-2">
          <h2 className="text-base font-bold">{t('frames.listTitle')}</h2>
          <FormError error={frames.error} />
          {frames.data &&
            (frames.data.frames.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t('frames.empty')}
              </p>
            ) : (
              <ul className="grid gap-2">
                {frames.data.frames.map((f) => (
                  <FrameItem key={f.id} frame={f} />
                ))}
              </ul>
            ))}
        </section>
        <Link
          to="/settings/frames/excluded"
          className="flex min-h-14 items-center gap-2 rounded-lg border border-border bg-card p-3 text-sm font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <span className="flex-1">{t('frames.excludedTitle')}</span>
          <IconNext
            aria-hidden
            className="size-6 shrink-0 text-muted-foreground"
          />
        </Link>
      </div>
    </SubPage>
  )
}
