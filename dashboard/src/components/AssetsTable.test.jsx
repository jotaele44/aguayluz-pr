import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import AssetsTable from './AssetsTable'

const ASSETS = [
  { asset_id: 'A1', asset_name: 'Alfa', asset_type: 'power' },
  { asset_id: 'A2', asset_name: 'Beta', asset_type: 'water' },
  { asset_id: 'A3', asset_name: 'Gama', asset_type: 'water' },
]
const table = (props) => <MemoryRouter><AssetsTable assets={ASSETS} {...props} /></MemoryRouter>
const press = (key) => fireEvent.keyDown(window, { key })

// The list draws only the rows that fit, and jsdom has no sizes.
beforeAll(() => {
  Element.prototype.scrollTo ??= () => {}
})

describe('the keys of the assets list', () => {
  it('step through the rows with j and k, and go to the search with /', () => {
    const onSelect = vi.fn()
    const { rerender } = render(table({ onSelect }))
    press('j')
    expect(onSelect).toHaveBeenLastCalledWith(ASSETS[0])
    rerender(table({ onSelect, selectedId: 'A1' }))
    press('j')
    expect(onSelect).toHaveBeenLastCalledWith(ASSETS[1])
    rerender(table({ onSelect, selectedId: 'A2' }))
    press('k')
    expect(onSelect).toHaveBeenLastCalledWith(ASSETS[0])
    press('/')
    expect(screen.getByPlaceholderText(/Search asset/)).toHaveFocus()
  })

  it('belong to the page that is shown, not to a list that waits behind it', () => {
    const onSelect = vi.fn()
    const { rerender } = render(table({ onSelect, active: false }))
    const waiting = new KeyboardEvent('keydown', { key: '/', cancelable: true, bubbles: true })
    press('j')
    window.dispatchEvent(waiting)
    expect(onSelect).not.toHaveBeenCalled()
    expect(waiting.defaultPrevented).toBe(false)
    expect(screen.getByPlaceholderText(/Search asset/)).not.toHaveFocus()

    rerender(table({ onSelect, active: true }))
    press('j')
    expect(onSelect).toHaveBeenCalledTimes(1)
  })
})
