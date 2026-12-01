// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { checkSource } from './check-merge-integrity.mjs'

// Each fixture is a trimmed copy of what a keep-both-sides resolution left on
// main before #453.
const messages = (source, name) => checkSource(source, name).map(f => `${f.line}: ${f.message}`)

describe('checkSource', () => {
  it('passes clean code', () => {
    expect(checkSource(`
import { a } from 'x'
export function f(b) {
  if (b) return 1
  switch (b) { case 1: return 2; default: break }
  return <div className="a" onClick={() => a(b)} />
  function hoisted() {}
}
const o = { get v() { return 1 }, set v(x) {}, ['k']: 1, k: 2, ...a }
`, 'clean.jsx')).toEqual([])
  })

  it('flags a key written twice in one object (gui-parity.playwright.config.mjs)', () => {
    expect(messages(`export default {
  testMatch: ["a.spec.mjs"],
  testMatch: ["b.spec.mjs"],
}`, 'config.mjs')).toEqual(["3: key 'testMatch' appears twice in one object (first on line 2)"])
  })

  it('flags an attribute written twice on one JSX element (DashboardLayout.jsx)', () => {
    expect(messages(`const b = <button
  onClick={() => setCollapsed(c => !c)}
  aria-label="Toggle navigation"
  onClick={() => setOpen(true)}
  aria-label="Open navigation"
/>`, 'layout.jsx')).toEqual([
      "4: JSX attribute 'onClick' appears twice on one element (first on line 2)",
      "5: JSX attribute 'aria-label' appears twice on one element (first on line 3)",
    ])
  })

  it('flags a statement after return (SidebarContext.jsx)', () => {
    expect(messages(`export function SidebarProvider({ children }) {
  const [collapsed, setCollapsed] = useState(false)
  return <Ctx.Provider value={{ collapsed, setCollapsed }}>{children}</Ctx.Provider>
  const [open, setOpen] = useState(false)
  return <Ctx.Provider value={{ open, setOpen }}>{children}</Ctx.Provider>
}`, 'context.jsx')).toEqual(['4: statement after return is unreachable'])
  })

  it('flags a name imported twice (Sidebar.jsx)', () => {
    expect(messages(`import {
  LayoutDashboard, Map,
  LayoutDashboard, Leaf,
} from 'lucide-react'`, 'sidebar.jsx')).toEqual(["3: 'LayoutDashboard' is bound twice at the top level (first on line 2)"])
  })

  it('reports where a file stops parsing', () => {
    const [finding] = checkSource(`const NAV = [
  { to: '/' },
// a comment
const NAV_GROUPS = []`, 'nav.jsx')
    expect(finding.line).toBe(4)
    expect(finding.message).toMatch(/^does not parse: /)
  })
})
