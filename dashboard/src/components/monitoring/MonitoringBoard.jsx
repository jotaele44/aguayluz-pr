import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Columns2, Plus, X } from 'lucide-react'
import '@fontsource/instrument-serif'
import './monitoring-board.css'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DOMAIN_BY_KEY, MONITORING_DOMAINS } from '@/lib/monitoring-domains'
import { CUSTOM_PREFIX, loadCustomTabs, moveTab, readBoardParams, saveCustomTabs, writeBoardParams } from '@/lib/monitoring-board'
import { useBoardStatus } from '@/lib/monitoring-streams'
import CustomTabDialog from './CustomTabDialog'
import TabPane from './TabPane'

const SPLIT_QUERY = '(min-width: 1280px)'
const FRESH_VIEW = { stream: null, range: null, site: null }

function useWide() {
  const query = useMemo(() => window.matchMedia?.(SPLIT_QUERY), [])
  const [wide, setWide] = useState(query?.matches ?? true)
  useEffect(() => {
    const onChange = (event) => setWide(event.matches)
    query?.addEventListener('change', onChange)
    return () => query?.removeEventListener('change', onChange)
  }, [query])
  return wide
}

/** The Monitoring page: one tab per domain, custom tabs, and an optional second pane. */
export default function MonitoringBoard() {
  const [params, setParams] = useSearchParams()
  const [customTabs, setCustomTabs] = useState(loadCustomTabs)
  const [unsaved, setUnsaved] = useState(false)
  const [editing, setEditing] = useState(null) // null | 'new' | custom tab id
  const [splitView, setSplitView] = useState(FRESH_VIEW)
  const [cursors, setCursors] = useState({ main: null, split: null })
  const [linked, setLinked] = useState(false)
  const status = useBoardStatus()
  const wide = useWide()
  const list = useRef(null)

  const { tab, split, stream, range, site } = readBoardParams(params, customTabs)
  const patch = (change, options) => setParams((now) => writeBoardParams(now, change), options)
  const customOf = (key) => customTabs.find((c) => CUSTOM_PREFIX + c.id === key)
  const labelOf = (key) => customOf(key)?.name ?? DOMAIN_BY_KEY[key].label
  const tabs = [
    ...MONITORING_DOMAINS.map((d) => ({ key: d.key, label: d.label, status: status[d.key], accent: d.theme.acc })),
    ...customTabs.map((c) => ({ key: CUSTOM_PREFIX + c.id, label: c.name, status: { tone: 'custom', label: `${c.streams.length} ${c.streams.length === 1 ? 'stream' : 'streams'}` } })),
  ]

  // On a phone the tab list scrolls; bring a tab opened from a link into view.
  useEffect(() => {
    list.current?.querySelector('[data-state="active"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [tab])

  const store = (next) => {
    setCustomTabs(next)
    setUnsaved(!saveCustomTabs(next))
  }
  const saveTab = ({ id, name, streams }) => {
    const saved = { id: id ?? Math.random().toString(36).slice(2, 10), name, streams }
    store(id ? customTabs.map((c) => (c.id === id ? saved : c)) : [...customTabs, saved])
    setEditing(null)
    if (!id) patch({ tab: CUSTOM_PREFIX + saved.id })
  }
  const deleteTab = (id) => {
    store(customTabs.filter((c) => c.id !== id))
    setEditing(null)
    const key = CUSTOM_PREFIX + id
    patch({ ...(tab === key ? { tab: null } : {}), ...(split === key ? { split: null } : {}) }, { replace: true })
  }
  const editTab = customTabs.find((c) => c.id === editing)

  const moveCursor = (pane) => (value) => setCursors((now) => (linked ? { main: value, split: value } : { ...now, [pane]: value }))
  const showSplit = split && wide

  return (
    <Tabs value={tab} onValueChange={(next) => { patch({ tab: next }); if (!linked) setCursors((now) => ({ ...now, main: null })) }} activationMode="manual" className="ayl-board">
      <div className="ayl-tabbar">
        <TabsList ref={list} aria-label="Monitoring dashboards" className="ayl-tabs">
          {tabs.map((t) => (
            <TabsTrigger key={t.key} value={t.key} className="ayl-tab" style={t.accent ? { '--b-acc': t.accent } : undefined}>
              <span>{t.label}</span>
              <small className="ayl-tab-status" data-tone={t.status.tone}>{t.status.label}</small>
            </TabsTrigger>
          ))}
        </TabsList>
        <div className="ayl-tabbar-tools">
          <button type="button" className="ayl-button" onClick={() => setEditing('new')}><Plus aria-hidden="true" />New tab</button>
          {wide && !split && (
            <Select value="" onValueChange={(next) => { setSplitView(FRESH_VIEW); patch({ split: next }) }}>
              <SelectTrigger className="ayl-select" aria-label="Open a second tab beside this one"><Columns2 aria-hidden="true" /><SelectValue placeholder="Split view" /></SelectTrigger>
              <SelectContent>{tabs.filter((t) => t.key !== tab).map((t) => <SelectItem key={t.key} value={t.key}>{t.label}</SelectItem>)}</SelectContent>
            </Select>
          )}
        </div>
      </div>
      {unsaved && <p className="ayl-notice ayl-pad" role="alert">This browser did not let the page save your tabs. They will be gone when you reload.</p>}
      {split && !wide && <p className="ayl-muted ayl-pad">{labelOf(split)} opens beside this tab on a window at least 1280 pixels wide.</p>}

      <div className="ayl-panes" data-split={Boolean(showSplit)}>
        {tabs.map((t) => (
          <TabsContent key={t.key} value={t.key} className="ayl-pane">
            {t.key === tab && (
              <TabPane
                tab={tab} custom={customOf(tab)} onEdit={() => setEditing(customOf(tab).id)}
                view={{ stream, range, site }} onView={(change) => patch(change, { replace: true })}
                cursor={cursors.main} onCursor={moveCursor('main')}
              />
            )}
          </TabsContent>
        ))}
        {showSplit && (
          <section className="ayl-pane" aria-label={`Second pane: ${labelOf(split)}`}>
            <div className="ayl-split-bar">
              <Select value={split} onValueChange={(next) => { setSplitView(FRESH_VIEW); patch({ split: next }, { replace: true }) }}>
                <SelectTrigger className="ayl-select" aria-label="Second pane tab"><SelectValue /></SelectTrigger>
                <SelectContent>{tabs.filter((t) => t.key !== tab).map((t) => <SelectItem key={t.key} value={t.key}>{t.label}</SelectItem>)}</SelectContent>
              </Select>
              <label><input type="checkbox" checked={linked} onChange={(e) => { setLinked(e.target.checked); if (e.target.checked) setCursors((now) => ({ ...now, split: now.main })) }} />Link times</label>
              <button type="button" className="ayl-button" onClick={() => patch({ split: null })}><X aria-hidden="true" />Close second pane</button>
            </div>
            <TabPane
              key={split} tab={split} custom={customOf(split)} onEdit={() => setEditing(customOf(split).id)}
              view={splitView} onView={(change) => setSplitView((now) => ({ ...now, ...('stream' in change ? { range: null, site: null } : {}), ...change }))}
              cursor={cursors.split} onCursor={moveCursor('split')}
            />
          </section>
        )}
      </div>

      {editing && (
        <CustomTabDialog
          key={editing} tab={editTab ?? null} onClose={() => setEditing(null)} onSave={saveTab}
          onDelete={() => deleteTab(editing)} onMove={(step) => store(moveTab(customTabs, editing, step))}
          canMove={(step) => moveTab(customTabs, editing, step) !== customTabs}
        />
      )}
    </Tabs>
  )
}
