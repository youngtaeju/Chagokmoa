import type { AssetSummary } from '@/api/types'

export type DateGroup = {
  date: string
  babyIds: string[]
  items: AssetSummary[]
}

// 서버 순서(촬영 최신순) 그대로, 이어진 같은 날짜를 한 묶음으로. babyIds 는 그날 태그 합집합.
export function groupByDate(items: AssetSummary[]): DateGroup[] {
  const groups: DateGroup[] = []
  for (const item of items) {
    let group = groups.at(-1)
    if (group?.date !== item.local_date) {
      group = { date: item.local_date, babyIds: [], items: [] }
      groups.push(group)
    }
    group.items.push(item)
    for (const id of item.baby_ids) {
      if (!group.babyIds.includes(id)) group.babyIds.push(id)
    }
  }
  return groups
}
