import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/StatsBar', () => ({ default: () => null }))

import DashboardLayout from '@/components/layout/DashboardLayout'
import { toast } from '@/components/ui/use-toast'
import { Toaster } from '@/components/ui/toaster'

afterEach(() => vi.unstubAllGlobals())

describe('messages', () => {
  it('go away when a person closes them, one at a time', () => {
    render(<Toaster />)
    act(() => { toast({ title: 'First message' }); toast({ title: 'Second message' }) })

    fireEvent.click(screen.getAllByRole('button', { name: 'Close message' })[0])

    expect(screen.queryByText('Second message')).not.toBeInTheDocument()
    expect(screen.getByText('First message')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close message' }))
    expect(screen.queryByText('First message')).not.toBeInTheDocument()
  })

  it('and the assistant are out of reach while the navigation covers a phone', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
    render(
      <MemoryRouter>
        <Routes><Route element={<DashboardLayout />}><Route path="/" element={<p>page</p>} /></Route></Routes>
      </MemoryRouter>,
    )
    act(() => { toast({ title: 'Saved' }) })
    const behind = () => ['Saved', 'Ask AI', 'page'].map((text) => screen.getByText(text).closest('[inert]') !== null)
    expect(behind()).toEqual([false, false, false])

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }))

    expect(behind()).toEqual([true, true, true])
    expect(screen.getByText('Saved').closest('.invisible')).not.toBeNull()
    expect(screen.getByText('Ask AI').closest('.invisible')).not.toBeNull()
  })
})
