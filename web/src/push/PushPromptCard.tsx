import IconBell from '~icons/material-symbols/notifications-outline-rounded'
import IconClose from '~icons/material-symbols/close-rounded'
import { useId, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { isNetworkDown, subscribeNetworkDown } from '@/api/client'
import { FormError } from '@/components/Field'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useBrowserOnline } from '@/pwa/OfflineBanner'
import { isKnownOff } from './device'
import { hidePrompt, isPromptHidden } from './prompt'
import { usePushDevice } from './usePushDevice'

// 홈 맨 위 알림 켜기 안내. 이 기기가 꺼져 있다고 확인됐을 때만.
export function PushPromptCard() {
  const { t } = useTranslation()
  const { support, on, checkFailed, pending, enable } = usePushDevice()
  const online = useBrowserOnline()
  const networkDown = useSyncExternalStore(subscribeNetworkDown, isNetworkDown)
  // 늦게 끼어들면 뒤로 왔을 때 복원된 스크롤이 밀림. 꺼짐을 이미 알면 확인 중에도 표시.
  const [knownOff] = useState(isKnownOff)
  const [hidden, setHidden] = useState(isPromptHidden)
  const [error, setError] = useState<unknown>(null)
  const textId = useId()

  // http 주소는 홈 화면에 추가해도 푸시 불가라 안내 제외.
  const ios = support === 'ios-install' && window.isSecureContext
  if (hidden || checkFailed) return null
  if (on === null ? !knownOff : on) return null
  if (support !== 'supported' && !ios) return null
  // 켜는 중이거나 실패한 뒤에는 연결이 끊겨도 유지. 오류 문구 표시용.
  if ((!online || networkDown) && !pending && error === null) return null

  const hide = (until: 'later' | 'never') => {
    hidePrompt(until)
    setHidden(true)
  }
  return (
    <section aria-labelledby={textId} className="pt-2">
      <div
        className={cn(
          'relative rounded-2xl bg-accent-soft p-3 text-balance break-keep',
          // 채운 버튼이 없으면 글자 버튼의 누르는 영역이 아래 여백 역할.
          ios && 'pb-1',
        )}
      >
        <div className="flex gap-2 pr-8">
          <IconBell aria-hidden className="size-5 shrink-0 text-accent-ink" />
          <div className="grid min-w-0 gap-0.5">
            <p id={textId} className="text-sm font-semibold">
              {t(ios ? 'push.prompt.iosText' : 'push.prompt.text')}
            </p>
            <p className="text-[13px]">
              {t(ios ? 'push.prompt.iosHint' : 'push.prompt.hint')}
            </p>
            <FormError error={error} />
          </div>
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 pl-7 max-[359px]:pl-0">
          <button
            type="button"
            className="min-h-11 max-w-max flex-1 text-left text-[13px] text-accent-ink"
            onClick={() => {
              hide('never')
            }}
          >
            {t('push.prompt.never')}
          </button>
          {!ios && (
            <Button
              // 큰 글자에서는 아래 줄로 내려가고 그래도 넘치면 글자 줄바꿈.
              className="h-auto min-h-11 max-w-full whitespace-normal"
              disabled={pending}
              onClick={() => {
                setError(null)
                enable().catch((e: unknown) => {
                  // 권한 창을 닫으면 카드 유지, 차단하면 support 가 바뀌어 사라짐. 둘 다 문구 없음.
                  if (!(
                    e instanceof Error && e.message === 'push.permissionDenied'
                  ))
                    setError(e)
                })
              }}
            >
              {t('push.prompt.on')}
            </Button>
          )}
        </div>
        <button
          type="button"
          aria-label={t('push.prompt.later')}
          className="absolute top-0 right-0 flex size-11 items-center justify-center text-accent-ink"
          onClick={() => {
            hide('later')
          }}
        >
          <IconClose aria-hidden className="size-5" />
        </button>
      </div>
    </section>
  )
}
