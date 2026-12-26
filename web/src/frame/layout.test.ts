import { describe, expect, it } from 'vitest'
import type { FramePhoto } from '@/api/types'
import { toSlides } from './layout'

function photo(
  id: string,
  width: number | null,
  height: number | null,
  memory = false,
): FramePhoto {
  return {
    id,
    width,
    height,
    babies: [],
    caption: null,
    dominant_color: null,
    local_date: '2026-12-19',
    memory: memory ? { kind: 'years', n: 1 } : null,
    scene: id,
    blurhash: null,
    clip: null,
    fresh: false,
  }
}
const land = (id: string, memory = false) => photo(id, 400, 300, memory)
const port = (id: string, memory = false) => photo(id, 300, 400, memory)
const ids = (slides: FramePhoto[][]) => slides.map((s) => s.map((p) => p.id))

describe('toSlides', () => {
  it('landscape_screen_pairs_next_portrait_skipping_landscape', () => {
    const out = toSlides([port('p1'), land('l1'), port('p2')], true)
    expect(ids(out)).toEqual([['p1', 'p2'], ['l1']])
  })

  it('three_portraits_make_one_pair_and_one_single', () => {
    const out = toSlides([port('p1'), port('p2'), port('p3')], true)
    expect(ids(out)).toEqual([['p1', 'p2'], ['p3']])
  })

  it('portrait_screen_pairs_landscapes', () => {
    const out = toSlides([land('l1'), port('p1'), land('l2')], false)
    expect(ids(out)).toEqual([['l1', 'l2'], ['p1']])
  })

  it('memory_pairs_only_with_memory', () => {
    const out = toSlides([port('m1', true), port('p1'), port('m2', true)], true)
    expect(ids(out)).toEqual([['m1', 'm2'], ['p1']])
    const mixed = toSlides([port('m1', true), port('p1')], true)
    expect(ids(mixed)).toEqual([['m1'], ['p1']])
  })

  it('square_and_unknown_size_are_never_paired', () => {
    const out = toSlides(
      [photo('s1', 300, 300), photo('s2', 300, 300), photo('u1', null, null)],
      true,
    )
    expect(ids(out)).toEqual([['s1'], ['s2'], ['u1']])
  })

  it('two_videos_are_not_paired', () => {
    const video = (id: string) => ({ ...port(id), clip: 1 })
    const out = toSlides([video('v1'), video('v2'), port('p1')], true)
    expect(ids(out)).toEqual([['v1', 'p1'], ['v2']])
  })

  it('same_scene_is_not_paired', () => {
    const a = { ...port('a'), scene: 's1' }
    const b = { ...port('b'), scene: 's1' }
    const c = { ...port('c'), scene: 's2' }
    expect(ids(toSlides([a, b, c], true))).toEqual([['a', 'c'], ['b']])
  })

  it('missing_scene_pairs_as_before', () => {
    // 옛 서버 응답. 타입과 달리 scene 없음.
    const old = (id: string) =>
      ({ ...port(id), scene: undefined }) as unknown as FramePhoto
    expect(ids(toSlides([old('a'), old('b'), old('c')], true))).toEqual([
      ['a', 'b'],
      ['c'],
    ])
  })

  it('does_not_mutate_input', () => {
    const input = [port('p1'), land('l1'), port('p2')]
    const copy = [...input]
    toSlides(input, true)
    expect(input).toEqual(copy)
  })
})
