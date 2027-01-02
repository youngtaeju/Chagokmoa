import IconPhoto from '~icons/material-symbols/add-photo-alternate-outline-rounded'
import IconMilestone from '~icons/material-symbols/celebration-outline-rounded'
import IconStory from '~icons/material-symbols/edit-note-rounded'
import IconGrowth from '~icons/material-symbols/straighten-outline-rounded'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'

// 올리기 시트. 큰 버튼은 사진과 영상 고르기, 아래 한 줄은 이야기, 키와 몸무게, 마일스톤.
// 항목 동작은 셸(AppShell)이 연결. 누르면 시트를 닫고 실행.
export function AddSheet({
  open,
  onOpenChange,
  onUpload,
  onStory,
  onGrowth,
  onMilestone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  // 선택창은 누른 그 이벤트 안에서 열어야 휴대폰 브라우저가 허용. 동기 호출.
  onUpload: () => void
  onStory: () => void
  // 키/몸무게, 마일스톤. 없으면 항목 숨김(기록할 수 있는 아기 없음).
  onGrowth?: () => void
  onMilestone?: () => void
}) {
  const { t } = useTranslation()
  // 여는 버튼이 시트 밖(아래 메뉴, 사이드바)이라 닫을 때 포커스 복귀를 직접 처리.
  const opener = useRef<Element | null>(null)
  const records = [
    { label: 'addSheet.story', icon: IconStory, run: onStory },
    { label: 'addSheet.growth', icon: IconGrowth, run: onGrowth },
    { label: 'addSheet.milestone', icon: IconMilestone, run: onMilestone },
  ] as const
  const choose = (run: () => void) => () => {
    onOpenChange(false)
    run()
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        aria-describedby={undefined}
        className="mx-auto w-full max-w-[640px] gap-0"
        onOpenAutoFocus={() => {
          opener.current = document.activeElement
        }}
        onCloseAutoFocus={() => {
          // 이어서 열린 시트나 화면이 가져간 포커스는 유지.
          if (
            document.activeElement === document.body &&
            opener.current instanceof HTMLElement
          )
            opener.current.focus()
        }}
      >
        <SheetHeader className="pt-5 pr-14 pb-3.5">
          <SheetTitle className="text-xl font-bold">
            {t('addSheet.title')}
          </SheetTitle>
        </SheetHeader>
        <div className="grid gap-2.5 px-4 pb-[max(1.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            className="flex min-h-19 items-center justify-center gap-3 rounded-2xl bg-primary px-4 py-2 text-lg font-extrabold text-primary-foreground hover:bg-primary/90"
            onClick={choose(onUpload)}
          >
            <IconPhoto aria-hidden className="size-6 shrink-0" />
            {t('addSheet.upload')}
          </button>
          <ul className="grid auto-cols-fr grid-flow-col gap-2.5">
            {records.map(
              ({ label, icon: Icon, run }) =>
                run && (
                  <li key={label}>
                    <button
                      type="button"
                      className="flex h-full min-h-22 w-full flex-col items-center justify-center gap-1 rounded-2xl bg-muted px-1 py-2 text-center text-sm font-bold hover:bg-muted/80"
                      onClick={choose(run)}
                    >
                      <Icon aria-hidden className="size-6 shrink-0" />
                      {t(label)}
                    </button>
                  </li>
                ),
            )}
          </ul>
        </div>
      </SheetContent>
    </Sheet>
  )
}
