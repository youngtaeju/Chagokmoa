import { describe, expect, it } from 'vitest'
import { cropLoss, fitFor } from './fit'

describe('fit', () => {
  it('crop_loss_examples', () => {
    expect(cropLoss(1280, 800, 4000, 3000)).toBeCloseTo(1 - 4 / 3 / 1.6)
    expect(cropLoss(1280, 800, 3000, 2000)).toBeCloseTo(0.0625)
    expect(cropLoss(640, 800, 3000, 4000)).toBeCloseTo(0.0625)
    expect(cropLoss(1280, 800, 3000, 4000)).toBeCloseTo(0.53125)
    expect(cropLoss(1280, 800, 1280, 800)).toBe(0)
  })

  it('cover_up_to_thirty_percent', () => {
    // 손실 0.3
    expect(fitFor(1000, 700, { width: 1000, height: 1000 })).toEqual({
      mode: 'cover',
      position: '50% 35%',
    })
    expect(fitFor(1000, 699, { width: 1000, height: 1000 })).toEqual({
      mode: 'contain',
    })
  })

  it('vertical_crop_keeps_upper_part', () => {
    expect(fitFor(1280, 800, { width: 4000, height: 3000 })).toEqual({
      mode: 'cover',
      position: '50% 35%',
    })
  })

  it('horizontal_crop_is_centered', () => {
    expect(fitFor(640, 800, { width: 1600, height: 1800 })).toEqual({
      mode: 'cover',
      position: '50% 50%',
    })
  })

  it('unknown_size_is_contained', () => {
    expect(fitFor(1280, 800, { width: null, height: 3000 })).toEqual({
      mode: 'contain',
    })
    expect(fitFor(0, 800, { width: 4000, height: 3000 })).toEqual({
      mode: 'contain',
    })
  })
})
