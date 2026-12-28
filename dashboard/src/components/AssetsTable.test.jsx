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

describe('the open list of a filter', () => {
  // Radix asks for these; jsdom has neither.
  beforeAll(() => {
    Element.prototype.hasPointerCapture ??= () => false
    Element.prototype.scrollIntoView ??= () => {}
  })

  it.each(['Filter by asset type', 'Filter by asset subtype', 'Filter by status'])(
    'closes with the page: it is drawn over the whole window, where a page behind another one cannot hide it (%s)', (name) => {
      const { rerender } = render(table({ active: true }))
      const filter = screen.getByRole('combobox', { name })
      fireEvent.keyDown(filter, { key: 'Enter' })
      expect(screen.getByRole('listbox')).toBeInTheDocument()

      rerender(table({ active: false }))
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      rerender(table({ active: true }))
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
      expect(screen.getByRole('combobox', { name })).toHaveAttribute('aria-expanded', 'false')
    },
  )

  it('still filters', () => {
    const onSelect = vi.fn()
    render(table({ onSelect }))
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Filter by asset type' }), { key: 'Enter' })
    fireEvent.keyDown(screen.getByRole('option', { name: 'water' }), { key: 'Enter' })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    press('j')
    expect(onSelect).toHaveBeenLastCalledWith(ASSETS[1])
  })
})

describe('a list that could not be read', () => {
  it('says so in place of the rows; nobody may take it for a filter without a match, or for 0 assets', () => {
    const { rerender } = render(table({ assets: [], failure: <p>Could not load</p> }))
    expect(screen.getByRole('group', { name: 'Assets table' })).toHaveTextContent('Could not load')
    expect(screen.queryByText('No assets match the active filters.')).not.toBeInTheDocument()
    expect(screen.queryByText('0')).not.toBeInTheDocument()
    expect(screen.getByTitle('Export CSV')).toBeDisabled()

    rerender(table({ assets: [] }))
    expect(screen.getByText('No assets match the active filters.')).toBeInTheDocument()
    expect(screen.getByText('0')).toBeInTheDocument()
    expect(screen.getByTitle('Export CSV')).toBeEnabled()
  })
})
