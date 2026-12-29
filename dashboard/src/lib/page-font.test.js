import { describe, expect, it } from 'vitest'
import { pageFont } from './page-font'

describe('pageFont', () => {
  it.each(['/grid-status', '/electricity', '/pr-iom', '/outages', '/alerts', '/alerts/AYL_ALR_1', '/events/AYL_EVT_1', '/sector/power'])(
    'sets %s in mono, like the Power and Incidents tabs', (path) => expect(pageFont(path)).toBe('mono'))

  it.each(['/', '/map', '/hydromet', '/drought', '/water-use', '/cave-karst', '/regulatory', '/regulatory/review', '/sector/water', '/municipios/Ponce', '/system', '/no-such-page'])(
    'sets %s in serif', (path) => expect(pageFont(path)).toBe('serif'))

  it('reads the path the way the router does: any case, with or without a trailing slash', () => {
    expect(pageFont('/Electricity/')).toBe('mono')
  })

  it('does not match a longer page name', () => {
    expect(pageFont('/alerts-archive')).toBe('serif')
    expect(pageFont('/sector/powerless')).toBe('serif')
  })
})
