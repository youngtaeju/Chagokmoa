import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import IconChevron from '~icons/material-symbols/chevron-right-rounded'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { api, call } from '@/api/client'
import { authStatusQuery, hasRole, useMe } from '@/auth/session'
import { useSignOut } from '@/auth/useSignOut'
import { framesQuery } from '@/frames/useFrames'
import { cn } from '@/lib/utils'
import { useUsers } from '@/members/useUsers'
import { usePushDevice } from '@/push/usePushDevice'
import { useTheme } from '@/theme/theme'
import { useThemeLabels } from './AppearanceSection'

type RowPath =
  | '/settings/profile'
  | '/settings/password'
  | '/settings/devices'
  | '/settings/notifications'
  | '/settings/appearance'
  | '/settings/trash'
  | '/settings/general'
  | '/settings/frames'
  | '/settings/media'
  | '/settings/backup'
  | '/settings/mail'
  | '/settings/login'
  | '/settings/login-method'
  | '/family'

const ROW =
  'flex min-h-14 w-full items-center gap-3 px-4 text-left text-base focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'

// 그룹 사이는 선 없이 간격. 목록 이름은 그룹 이름.
function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section className="pt-6">
      <h2 id={id} className="px-4 pb-1 text-xs font-semibold text-accent-ink">
        {title}
      </h2>
      <ul aria-labelledby={id}>{children}</ul>
    </section>
  )
}

// value: 지금 상태. 모르면 비움. 자리가 좁으면 줄 이름보다 먼저 줄바꿈.
function NavRow({
  to,
  label,
  value,
}: {
  to: RowPath
  label: string
  value?: string | undefined
}) {
  return (
    <li>
      <Link to={to} className={cn(ROW, 'py-2')}>
        <span className="flex-auto">{label}</span>
        {value && (
          <>
            {/* 읽히는 이름에서 줄 이름과 상태를 띄움. */}{' '}
            <span className="shrink-[9999] text-right text-xs text-muted-foreground tabular-nums">
              {value}
            </span>
          </>
        )}
        <IconChevron
          aria-hidden
          className="size-6 shrink-0 text-muted-foreground"
        />
      </Link>
    </li>
  )
}

// 이 기기의 푸시. 확인 중, 확인 실패는 비움. 브라우저에서 막으면 확인과 무관하게 꺼짐.
function usePushValue(): string | undefined {
  const { t } = useTranslation()
  const { support, on, checkFailed } = usePushDevice()
  if (support === 'denied') return t('me.pushOff')
  if (on === null || checkFailed) return undefined
  return on ? t('me.pushOn') : t('me.pushOff')
}

export function SettingsPage() {
  const { t } = useTranslation()
  const { user } = useMe()
  const signOut = useSignOut()
  const status = useQuery(authStatusQuery)
  // 새 버전 표시는 관리자만. 다른 역할은 조회 안 함.
  const update = useQuery({
    queryKey: ['update'],
    queryFn: () => call(api.GET('/api/update')),
    enabled: hasRole(user, 'owner'),
  })
  const push = usePushValue()
  const [theme] = useTheme()
  const themeLabels = useThemeLabels()
  const language =
    user?.locale === 'en' ? t('settings.localeEn') : t('settings.localeKo')
  const members = useUsers().data?.users.length
  const frames = useQuery({
    ...framesQuery,
    enabled: hasRole(user, 'guardian'),
  }).data?.frames.length
  const latest = update.data?.latest
  const releaseUrl = update.data?.release_url
  const initial = Array.from(user?.display_name ?? '')[0] ?? '?'

  return (
    // 휴대폰은 줄이 화면 끝까지(-mx-4), 넓은 화면은 가운데 열.
    <div className="-mx-4 grid sm:mx-auto sm:max-w-xl">
      <h1 className="px-4 pb-3.5 text-2xl font-extrabold">{t('nav.me')}</h1>
      {user && (
        <Link
          to="/settings/profile"
          className="mx-4 flex items-center gap-3.5 rounded-2xl bg-muted p-3.5"
        >
          <span
            aria-hidden
            className="inline-flex size-13.5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-lg font-bold text-accent-ink"
          >
            {initial}
          </span>
          <span className="grid min-w-0 flex-1">
            <span className="line-clamp-2 text-lg font-bold">
              {user.display_name}
            </span>{' '}
            <span className="text-xs text-muted-foreground">
              {t(`roles.${user.role}`)}
            </span>
          </span>
          <IconChevron aria-hidden className="size-6 shrink-0" />
        </Link>
      )}
      <Group title={t('me.account')}>
        <NavRow to="/settings/profile" label={t('me.profile')} />
        <NavRow to="/settings/password" label={t('me.password')} />
        <NavRow to="/settings/devices" label={t('me.devices')} />
        {status.data?.oidc && (
          <NavRow to="/settings/login-method" label={t('me.loginMethod')} />
        )}
      </Group>
      <Group title={t('me.app')}>
        <NavRow
          to="/settings/notifications"
          label={t('me.notifications')}
          value={push}
        />
        <NavRow
          to="/settings/appearance"
          label={t('me.appearance')}
          value={`${themeLabels[theme]}, ${language}`}
        />
      </Group>
      <Group title={t('me.home')}>
        <NavRow
          to="/family"
          label={t('me.family')}
          value={
            members === undefined
              ? undefined
              : t('me.familyCount', { count: members })
          }
        />
        {hasRole(user, 'guardian') && (
          <>
            <NavRow
              to="/settings/frames"
              label={t('me.frames')}
              value={frames ? t('me.frameCount', { count: frames }) : undefined}
            />
            <NavRow to="/settings/trash" label={t('me.trash')} />
          </>
        )}
      </Group>
      {hasRole(user, 'owner') && (
        <Group title={t('me.system')}>
          <NavRow to="/settings/general" label={t('me.general')} />
          <NavRow to="/settings/media" label={t('me.media')} />
          <NavRow to="/settings/backup" label={t('me.backup')} />
          <NavRow to="/settings/mail" label={t('me.mail')} />
          <NavRow to="/settings/login" label={t('me.login')} />
        </Group>
      )}
      <section className="grid gap-3 pt-6">
        <button
          type="button"
          className={cn(ROW, 'text-destructive')}
          onClick={() => {
            void signOut()
          }}
        >
          {t('me.logout')}
        </button>
        <p className="text-center text-xs text-muted-foreground tabular-nums">
          {t('me.version', { version: __APP_VERSION__ })}
          {latest && releaseUrl && (
            <>
              {' '}
              <a
                href={releaseUrl}
                target="_blank"
                rel="noreferrer"
                className="font-bold text-accent-ink underline-offset-2 hover:underline"
              >
                {t('me.newVersion', { version: latest })}
              </a>
            </>
          )}
        </p>
      </section>
    </div>
  )
}
