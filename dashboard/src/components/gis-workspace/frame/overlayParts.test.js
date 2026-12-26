import { createElement as h } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import * as parts from './overlayParts'

describe('overlay parts of the design system', () => {
  afterEach(cleanup)

  it('finds every part under the name the workspace uses', () => {
    const missing = Object.entries(parts).filter(([, part]) => part === undefined).map(([name]) => name)
    expect(missing).toEqual([])
    expect(Object.keys(parts).sort()).toEqual([
      'NO_INSETS', 'OverlayPanel', 'OverlayToggle', 'insetOffset', 'insetPadding',
      'overlayPanelId', 'overlayToggleId', 'sameInsets',
    ])
  })

  it('pairs a toggle with its panel by id', () => {
    render(h('div', null, h(parts.OverlayToggle, { id: 'layers', label: 'Show layers' }), h(parts.OverlayPanel, { id: 'layers', title: 'Layers', open: true })))
    const toggle = screen.getByRole('button', { name: 'Show layers' })
    expect(toggle.id).toBe(parts.overlayToggleId('layers'))
    expect(toggle.getAttribute('aria-controls')).toBe(parts.overlayPanelId('layers'))
    expect(screen.getByRole('region', { name: 'Layers' }).id).toBe(parts.overlayPanelId('layers'))
  })

  it('centres a camera target in the uncovered part and ignores what is not a size', () => {
    expect(parts.insetOffset({ top: 100, right: 400, bottom: 0, left: 0 })).toEqual([-200, 50])
    expect(parts.insetOffset(parts.NO_INSETS)).toEqual([0, 0])
    expect(parts.insetPadding({ top: -5, right: '12', left: NaN })).toEqual({ top: 0, right: 12, bottom: 0, left: 0 })
  })

  it('compares insets edge by edge', () => {
    const insets = { top: 1, right: 2, bottom: 3, left: 4 }
    expect(parts.sameInsets(insets, { ...insets })).toBe(true)
    for (const edge of Object.keys(insets)) expect(parts.sameInsets(insets, { ...insets, [edge]: 9 })).toBe(false)
  })
})
