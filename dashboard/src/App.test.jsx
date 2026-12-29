import { act, fireEvent, render, screen } from '@testing-library/react'
import { Outlet } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

import App from './App'
// App loads its pages lazily. Importing the page here puts it in the module
// cache, so the test waits for React and not for a file to be transformed.
import './pages/AlertsPage'

// The shell (navigation, the persistent map workspace) is not under test: only
// the router App configures and a page whose search box is driven by the URL.
vi.mock('./components/layout/DashboardLayout', () => ({ default: () => <Outlet /> }))
vi.mock('@/lib/hooks', async (original) => ({
  ...(await original()),
  useAlertsPaged: () => ({ data: { items: [], total: 0 }, isLoading: false }),
  useAlertFacets: () => ({ data: undefined }),
  useAlertGaps: () => ({ data: undefined }),
  useHealth: () => ({ data: undefined }),
}))

afterEach(() => {
  window.history.replaceState(null, '', '/')
})

describe('App router', () => {
  it('keeps every character typed quickly into a search box that lives in the URL', async () => {
    window.history.replaceState(null, '', '/alerts')
    render(<App />)
    const input = await screen.findByPlaceholderText(/Search alert title/, {}, { timeout: 10000 })

    // One act for the whole burst: the keystrokes arrive before React is given a
    // chance to run deferred work, as they do when someone types fast. A browser
    // appends each key to what the box shows at that moment, so a box that was
    // put back to the old URL value between keys loses the earlier characters.
    const typed = 'Dona Juana'
    act(() => {
      for (const character of typed) {
        fireEvent.input(input, { target: { value: input.value + character } })
      }
    })

    expect(input).toHaveValue(typed)
    expect(new URLSearchParams(window.location.search).get('q')).toBe(typed)
  }, 20000) // App and its lazy page are a large first import.
})
