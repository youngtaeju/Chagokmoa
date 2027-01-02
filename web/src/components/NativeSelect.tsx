import IconArrow from '~icons/material-symbols/arrow-drop-down-rounded'
import { useId, type ComponentProps } from 'react'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

export function NativeSelect({
  className,
  ...props
}: ComponentProps<'select'>) {
  return (
    <span className="relative block has-[select:disabled]:opacity-50">
      <select
        className={cn(
          'h-11 w-full min-w-0 appearance-none truncate rounded-lg border border-input bg-background pr-10 pl-3 text-base focus-visible:border-ring md:text-sm',
          className,
        )}
        {...props}
      />
      <IconArrow
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-2 size-6 -translate-y-1/2 text-muted-foreground"
      />
    </span>
  )
}

export function SelectField({
  label,
  hint,
  ...props
}: { label: string; hint?: string } & ComponentProps<'select'>) {
  const id = useId()
  const hintId = useId()
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <NativeSelect
        id={id}
        aria-describedby={hint ? hintId : undefined}
        {...props}
      />
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  )
}
