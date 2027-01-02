import { afterEach, describe, expect, it, vi } from 'vitest'
import { gatherView, loadLastView, saveLastView } from './lastView'

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('lastView', () => {
  it('roundtrip', () => {
    expect(loadLastView()).toBe('/dates')
    saveLastView('/albums/favorites')
    expect(loadLastView()).toBe('/albums/favorites')
  })

  // 없어진 화면 이름이나 앨범 하나의 주소가 남아 있어도 날짜로.
  it.each(['', '/albums/x', 'https://example.com', '/settings'])(
    'unknown_value_falls_back %j',
    (value) => {
      localStorage.setItem('cgm.gather.last', value)
      expect(loadLastView()).toBe('/dates')
    },
  )

  // 끝에 / 가 붙은 주소도 같은 화면. 모아보기 밖이면 마지막 화면.
  it('view_from_address', () => {
    saveLastView('/albums')
    expect(gatherView('/calendar')).toBe('/calendar')
    expect(gatherView('/calendar/')).toBe('/calendar')
    expect(gatherView('/albums/x')).toBe('/albums')
    expect(gatherView('/')).toBe('/albums')
  })

  it('storage_blocked', () => {
    const blocked = () => {
      throw new DOMException('막힘', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    expect(() => {
      saveLastView('/calendar')
    }).not.toThrow()
    expect(loadLastView()).toBe('/dates')
  })
})
