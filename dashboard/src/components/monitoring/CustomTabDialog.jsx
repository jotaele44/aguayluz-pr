import { useState } from 'react'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { MONITORING_DOMAINS } from '@/lib/monitoring-domains'
import { MAX_NAME } from '@/lib/monitoring-board'
import { streamLabel } from './StreamPanel'

/** Create or change a custom tab. `tab` is null for a new one. */
export default function CustomTabDialog({ tab, onClose, onSave, onDelete, onMove, canMove }) {
  const [name, setName] = useState(tab?.name ?? '')
  const [streams, setStreams] = useState(tab?.streams ?? [])
  const [tried, setTried] = useState(false)
  const problem = !name.trim() ? 'Give the tab a name.' : !streams.length ? 'Choose at least one stream.' : null
  const toggle = (key) => setStreams((now) => (now.includes(key) ? now.filter((k) => k !== key) : [...now, key]))

  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose() }}>
      <SheetContent side="right" className="ayl-dialog">
        <SheetTitle>{tab ? 'Edit tab' : 'New tab'}</SheetTitle>
        <SheetDescription>Choose streams from any group. Each one gets its own panel. Saved in this browser only.</SheetDescription>
        <form onSubmit={(event) => {
          event.preventDefault()
          setTried(true)
          if (!problem) onSave({ id: tab?.id, name: name.trim(), streams })
        }}>
          <label className="ayl-field">Tab name<input value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} /></label>
          {MONITORING_DOMAINS.filter((d) => d.streams.length).map((domain) => (
            <fieldset key={domain.key}>
              <legend><i style={{ background: domain.theme.acc }} aria-hidden="true" />{domain.label}</legend>
              {domain.streams.map((stream) => (
                <label key={stream.key}><input type="checkbox" checked={streams.includes(stream.key)} onChange={() => toggle(stream.key)} />{streamLabel(stream)}</label>
              ))}
            </fieldset>
          ))}
          {tried && problem && <p role="alert" className="ayl-notice">{problem}</p>}
          <div className="ayl-dialog-actions">
            <button type="submit" className="ayl-button" data-primary>{tab ? 'Save tab' : 'Create tab'}</button>
            {tab && (
              <>
                <button type="button" className="ayl-button" disabled={!canMove(-1)} onClick={() => onMove(-1)}>Move left</button>
                <button type="button" className="ayl-button" disabled={!canMove(1)} onClick={() => onMove(1)}>Move right</button>
                <button type="button" className="ayl-button" onClick={onDelete}>Delete tab</button>
              </>
            )}
          </div>
        </form>
      </SheetContent>
    </Sheet>
  )
}
