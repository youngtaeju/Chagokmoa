import { expect, it } from 'vitest'
import { josa } from './josa'

it('josa_by_last_letter', () => {
  expect(josa('엄마')).toBeUndefined()
  expect(josa('삼촌')).toBe('batchim')
  for (const name of [
    '',
    'Mina',
    '할머니2',
    '할머니 ',
    '엄마❤️',
    '엄마👶',
    '이모(부산)',
    '엄마ㅋ',
  ]) {
    expect(josa(name), name).toBe('unknown')
  }
})
