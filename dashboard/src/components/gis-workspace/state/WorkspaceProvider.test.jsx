import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { StrictMode, memo } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { FIXTURE } from './registry.fixture.js'
import { WorkspaceProvider, useSavingStatus, useWorkspace, useWorkspaceActions, useWorkspaceStore } from './WorkspaceProvider.jsx'
import { createWorkspaceStore } from './workspaceStore.js'

const CAMERA = { center: [-66.4, 18.2], zoom: 9, bearing: 0, pitch: 0 }
const newStore = (initial) => createWorkspaceStore({ registry: FIXTURE, initial })

/** Runs a hook under a provider and counts how often it was drawn. */
function draw(hook, store = newStore()) {
  const drawn = []
  const view = renderHook((props) => {
    const value = hook(props)
    drawn.push(value)
    return value
  }, { wrapper: ({ children }) => <WorkspaceProvider store={store}>{children}</WorkspaceProvider> })
  return { store, drawn, ...view }
}

describe('useWorkspace', () => {
  it('draws again when the part it reads changes, and only then', () => {
    const { store, drawn } = draw(() => useWorkspace((state) => state.mode))
    act(() => store.actions.setCamera(CAMERA))
    act(() => store.actions.setLayerOpacity('wells', 0.5))
    act(() => store.actions.setMode('overview'))
    expect(drawn).toEqual(['overview'])
    act(() => store.actions.setMode('hydrology'))
    expect(drawn).toEqual(['overview', 'hydrology'])
  })

  it('gives the settings in force through the second argument', () => {
    const { store, drawn } = draw(() => useWorkspace((state, select) => select.layer(state, 'wells')))
    act(() => store.actions.setLayerOpacity('barrios', 0.5))
    act(() => store.actions.setMode('hazards'))
    // Neither another layer nor another mode with the same settings makes a new object.
    expect(drawn).toHaveLength(1)
    act(() => store.actions.setLayerOpacity('wells', 0.5))
    expect(drawn.map(({ opacity }) => opacity)).toEqual([0.6, 0.5])
  })

  it('uses `isEqual` for what is built anew each time', () => {
    const sameList = (a, b) => a.length === b.length && a.every((entry, index) => entry === b[index])
    const visible = (state, select) => select.layers(state).filter((layer) => layer.visible).map((layer) => layer.id)
    const { store, drawn } = draw(() => useWorkspace(visible, sameList))
    act(() => store.actions.setLayerOpacity('wells', 0.5))
    expect(drawn).toHaveLength(1)
    act(() => store.actions.hideAll())
    expect(drawn.at(-1)).toEqual([])
    expect(drawn).toHaveLength(2)
  })

  it('keeps the old object when a new selector gives an equal one', () => {
    const { rerender, result } = draw(({ ids } = { ids: ['wells'] }) => (
      useWorkspace((state) => ids.map((id) => [id, state.mode]), (a, b) => JSON.stringify(a) === JSON.stringify(b))
    ))
    const first = result.current
    rerender({ ids: ['wells'] })
    expect(result.current).toBe(first)
    rerender({ ids: ['barrios'] })
    expect(result.current).toEqual([['barrios', 'overview']])
  })

  it('stands a selector that is written in place and builds a new object', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { store, drawn } = draw(() => useWorkspace((state) => ({ mode: state.mode })))
    act(() => store.actions.setMode('hydrology'))
    expect(drawn.at(-1)).toEqual({ mode: 'hydrology' })
    expect(drawn.length).toBeLessThan(6)
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('follows a prop that the selector uses', () => {
    const { result, rerender } = draw(({ id } = { id: 'wells' }) => useWorkspace((state, select) => select.layer(state, id).opacity))
    expect(result.current).toBe(0.6)
    rerender({ id: 'barrios' })
    expect(result.current).toBe(1)
  })

  it('leaves the store when the component is gone', () => {
    const store = newStore()
    let listening = 0
    const counted = { ...store, subscribe: (listener) => {
      listening += 1
      const stop = store.subscribe(listener)
      return () => {
        listening -= 1
        stop()
      }
    } }
    const { unmount } = draw(() => useWorkspace((state) => state.mode), counted)
    expect(listening).toBe(1)
    unmount()
    expect(listening).toBe(0)
  })

  it('reads the other store when the provider gets one', () => {
    const Mode = memo(() => <p>{useWorkspace((state) => state.mode)}</p>)
    const view = (store) => <WorkspaceProvider store={store}><Mode /></WorkspaceProvider>
    const { rerender } = render(view(newStore()))
    rerender(view(newStore({ mode: 'hazards' })))
    expect(screen.getByText('hazards')).toBeInTheDocument()
  })
})

describe('useWorkspaceActions and useWorkspaceStore', () => {
  it('are the store and its actions, the same for ever, and draw nothing', () => {
    const { store, drawn } = draw(() => [useWorkspaceActions(), useWorkspaceStore()])
    act(() => store.actions.setMode('hydrology'))
    expect(drawn).toHaveLength(1)
    expect(drawn[0][0]).toBe(store.actions)
    expect(drawn[0][1]).toBe(store)
  })

  it('change what others see, also under React\'s strict checks', () => {
    function Button() {
      const { isolateLayer } = useWorkspaceActions()
      return <button type="button" onClick={() => isolateLayer('wells')}>only wells</button>
    }
    function Count() {
      return <output>{useWorkspace((state, select) => select.layers(state).filter((layer) => layer.visible).length)}</output>
    }
    render(<StrictMode><WorkspaceProvider store={newStore()}><Button /><Count /></WorkspaceProvider></StrictMode>)
    expect(screen.getByRole('status')).toHaveTextContent('5')
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByRole('status')).toHaveTextContent('1')
    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByRole('status')).toHaveTextContent('5')
  })

  it('say what is missing outside a provider', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const hook of [() => useWorkspace((state) => state.mode), useWorkspaceActions, useWorkspaceStore]) {
      expect(() => renderHook(hook)).toThrow('<WorkspaceProvider>')
    }
    errors.mockRestore()
  })
})

describe('useSavingStatus', () => {
  const show = (persistence) => renderHook(() => useSavingStatus(), {
    wrapper: ({ children }) => <WorkspaceProvider store={newStore()} persistence={persistence}>{children}</WorkspaceProvider>,
  })

  it('says where the arrangement is kept, and hears when that changes', () => {
    let status = { kind: 'server', canWrite: true, reason: null }
    const listeners = new Set()
    const persistence = { getStatus: () => status, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) } }
    const { result, unmount } = show(persistence)
    expect(result.current).toEqual({ kind: 'server', canWrite: true, reason: null })
    act(() => {
      status = { kind: 'server', canWrite: false, reason: 'offline' }
      for (const listener of listeners) listener()
    })
    expect(result.current.reason).toBe('offline')
    unmount()
    expect(listeners.size).toBe(0)
  })

  it('claims nothing when nothing is kept', () => {
    expect(show(null).result.current).toEqual({ kind: null, canWrite: false, reason: null })
  })
})
