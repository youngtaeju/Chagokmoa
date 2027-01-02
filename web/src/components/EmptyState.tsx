import type { ComponentType, ReactNode, SVGProps } from 'react'

// 빈 화면 공통. 아이콘은 장식, 뜻은 제목과 안내가 전달.
export function EmptyState({
  icon: Icon,
  title,
  hint,
  action,
}: {
  icon: ComponentType<SVGProps<SVGSVGElement>>
  title: string
  hint?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center px-4 py-16 text-center">
      <span className="mb-5 grid size-20 place-items-center rounded-full bg-accent-soft text-accent-ink">
        <Icon aria-hidden="true" className="size-10" />
      </span>
      <h2 className="text-lg font-bold">{title}</h2>
      {hint && <p className="mt-1.5 text-muted-foreground">{hint}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}
