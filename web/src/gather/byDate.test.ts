import { describe, expect, it } from 'vitest'
import { assetSummaryFixture } from '@/test/fixtures'
import { groupByDate } from './byDate'

const B1 = '00000000-0000-4000-8000-0000000000b1'
const B2 = '00000000-0000-4000-8000-0000000000b2'

describe('groupByDate', () => {
  // 하루 150장이 두 페이지(100 + 50)에 걸침. 페이지를 이어 붙인 목록 기준.
  it('group_by_date_across_pages', () => {
    const day = Array.from({ length: 150 }, (_, i) =>
      assetSummaryFixture(`a${String(i)}`, { local_date: '2024-05-10' }),
    )
    const older = assetSummaryFixture('z', { local_date: '2024-05-09' })
    const pages = [day.slice(0, 100), [...day.slice(100), older]]

    const groups = groupByDate(pages.flat())

    expect(groups.map((g) => [g.date, g.items.length])).toEqual([
      ['2024-05-10', 150],
      ['2024-05-09', 1],
    ])
    expect(groups[0]?.items).toEqual(day)
  })

  it('baby_ids_union', () => {
    const groups = groupByDate([
      assetSummaryFixture('a', { baby_ids: [B1] }),
      assetSummaryFixture('b', { baby_ids: [B2, B1] }),
      assetSummaryFixture('c'),
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.babyIds).toEqual([B1, B2])
    expect(groupByDate([])).toEqual([])
  })
})
