import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', () => ({ postAiQuery: vi.fn(async () => ({ answer: '19,757 assets' })) }))

import AiQueryPanel from './AiQueryPanel'
import { NO_INSETS } from './gis-workspace/frame/overlayParts'
import { setShell } from './gis-workspace/shell'
import { postAiQuery } from '@/lib/api'
import { SidebarProvider } from '@/contexts/SidebarContext'

const renderAt = (path, props) => render(
  <MemoryRouter initialEntries={[path]}>
    <SidebarProvider><AiQueryPanel {...props} /></SidebarProvider>
  </MemoryRouter>,
)
const launcher = () => screen.getByRole('button', { name: 'Ask AI' })
const box = () => launcher().parentElement

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  setShell({ headerSlot: null, mapOnly: false, insets: NO_INSETS })
})
afterEach(() => {
  cleanup()
  delete window.pywebview
  window.localStorage.clear()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('the assistant', () => {
  it('opens, takes a question, answers it and closes', async () => {
    renderAt('/assets')
    fireEvent.click(launcher())
    const suggestion = screen.getByRole('button', { name: 'How many assets are tracked?' })
    fireEvent.click(suggestion)
    const field = screen.getByPlaceholderText('Ask about the data…')
    expect(field).toHaveValue('How many assets are tracked?')
    expect(postAiQuery).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Send question' }))
    expect(await screen.findByText('19,757 assets')).toBeInTheDocument()
    expect(postAiQuery).toHaveBeenCalledWith('How many assets are tracked?')

    fireEvent.click(screen.getByRole('button', { name: 'Close assistant' }))
    expect(screen.queryByPlaceholderText('Ask about the data…')).not.toBeInTheDocument()
  })

  it('cannot take the focus and is not seen while the navigation covers a phone', () => {
    const { rerender } = renderAt('/assets', { covered: true })
    const wrapper = document.querySelector('.fixed')
    expect(wrapper.hasAttribute('inert')).toBe(true)
    expect(wrapper).toHaveClass('invisible')
    rerender(<MemoryRouter><SidebarProvider><AiQueryPanel covered={false} /></SidebarProvider></MemoryRouter>)
    expect(box().hasAttribute('inert')).toBe(false)
    expect(box()).not.toHaveClass('invisible')
  })
})

describe('the assistant on the map', () => {
  it('stands beside and above what the workspace has open', () => {
    renderAt('/map')
    expect(box()).toHaveStyle({ right: '20px', bottom: '20px' })
    act(() => setShell({ insets: { top: 144, right: 332, bottom: 272, left: 60 } }))
    expect(box()).toHaveStyle({ right: '352px', bottom: '292px' })
  })

  it('does not care about the map on another page', () => {
    renderAt('/assets')
    act(() => setShell({ insets: { top: 144, right: 332, bottom: 272, left: 60 }, mapOnly: true }))
    expect(box()).toHaveStyle({ right: '20px', bottom: '20px' })
    expect(box().hasAttribute('inert')).toBe(false)
  })

  it('goes away with everything else for "map only", and comes back with its answers', async () => {
    renderAt('/map')
    fireEvent.click(launcher())
    fireEvent.change(screen.getByPlaceholderText('Ask about the data…'), { target: { value: 'how many?' } })
    fireEvent.submit(screen.getByPlaceholderText('Ask about the data…').closest('form'))
    expect(await screen.findByText('19,757 assets')).toBeInTheDocument()

    act(() => setShell({ mapOnly: true }))
    const wrapper = document.querySelector('.fixed')
    expect(wrapper.hasAttribute('inert')).toBe(true)
    expect(wrapper).toHaveClass('invisible')

    act(() => setShell({ mapOnly: false }))
    expect(wrapper.hasAttribute('inert')).toBe(false)
    expect(screen.getByText('19,757 assets')).toBeInTheDocument()
  })
})

describe('the assistant in the desktop window', () => {
  it.each(['/map', '/assets'])('stays above the two buttons of that window on %s', (path) => {
    renderAt(path)
    expect(box()).toHaveStyle({ bottom: '20px' })
    // The window announces itself after the page has loaded.
    act(() => {
      window.pywebview = {}
      window.dispatchEvent(new Event('pywebviewready'))
    })
    // They end 58px above the edge; 72px are kept free for them.
    expect(box()).toHaveStyle({ bottom: '80px' })
  })
})
