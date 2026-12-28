import { describe, expect, it } from 'vitest'
import { skyColours, sunAt } from './sky'

const SAN_JUAN = [18.466, -66.106]
const at = (iso) => sunAt(Date.parse(iso), ...SAN_JUAN)

describe('sky over San Juan', () => {
  it('puts the equinox noon sun at 90 degrees less the latitude', () => {
    expect(at('2026-03-20T16:32:00Z').alt).toBeCloseTo(71.5, 0)
  })
  it('knows morning from evening and day from night', () => {
    expect(at('2026-06-21T11:00:00Z')).toMatchObject({ rising: true })
    expect(at('2026-06-21T22:00:00Z')).toMatchObject({ rising: false })
    expect(at('2026-06-21T04:00:00Z').alt).toBeLessThan(-40)
  })
  it('gives night, dawn and day different skies', () => {
    const skies = [-40, -2, 60].map((alt) => skyColours({ alt, rising: true }).join())
    expect(new Set(skies).size).toBe(3)
  })
})
