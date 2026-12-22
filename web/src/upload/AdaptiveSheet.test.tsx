import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initI18n } from '@/i18n'
import ko from '@/locales/ko.json'
import { WIDE } from '@/lib/useMediaQuery'
import { AdaptiveSheet } from './AdaptiveSheet'

beforeEach(() => {
  initI18n('ko')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function scrollBox(el: HTMLElement): Element | null {
  return el.closest('.overflow-y-auto')
}

describe('AdaptiveSheet', () => {
  it.each([
    ['phone', false],
    ['desktop', true],
  ])('title_and_close_stay_outside_scroll %s', (_, wide) => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: wide && query === WIDE,
          media: query,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
        }) as unknown as MediaQueryList,
    )
    render(
      <AdaptiveSheet title="제목" onClose={() => undefined}>
        <p>본문</p>
      </AdaptiveSheet>,
    )
    const dialog = screen.getByRole('dialog', { name: '제목' })
    const box = scrollBox(within(dialog).getByText('본문'))
    if (!box) throw new Error('스크롤 상자 없음')
    expect(dialog).toContainElement(box as HTMLElement)
    expect(box).not.toBe(dialog)
    expect(scrollBox(within(dialog).getByRole('heading'))).toBeNull()
    expect(
      scrollBox(within(dialog).getByRole('button', { name: ko.common.close })),
    ).toBeNull()
  })
})
