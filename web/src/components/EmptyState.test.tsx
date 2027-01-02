import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import IconPhoto from '~icons/material-symbols/add-photo-alternate-outline-rounded'
import { EmptyState } from './EmptyState'

afterEach(cleanup)

describe('EmptyState', () => {
  it('empty_state_parts', () => {
    const { container, rerender } = render(
      <EmptyState
        icon={IconPhoto}
        title="첫 사진을 올려 보세요"
        hint="올린 사진은 찍은 날짜별로 모여요."
        action={<button type="button">사진 올리기</button>}
      />,
    )
    expect(
      screen.getByRole('heading', { name: '첫 사진을 올려 보세요' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText('올린 사진은 찍은 날짜별로 모여요.'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '사진 올리기' }),
    ).toBeInTheDocument()
    expect(container.querySelector('svg')).toHaveAttribute(
      'aria-hidden',
      'true',
    )

    rerender(<EmptyState icon={IconPhoto} title="첫 사진을 올려 보세요" />)
    expect(screen.getByRole('heading')).toBeInTheDocument()
    expect(container.querySelector('p')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
