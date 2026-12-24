import { useRef, useState } from 'react'
import { postAiQuery } from '@/lib/api'
import { NO_INSETS } from '@/components/gis-workspace/frame/overlayParts'
import { NATIVE_CORNER, useNativeWindow, useShell } from '@/components/gis-workspace/shell'
import { useSidebar } from '@/contexts/SidebarContext'
import { Bot, Loader2, MessageCircle, Send, X } from 'lucide-react'
import { scrollRegion } from '@/lib/scrollRegion';

// The button sits in the bottom right corner of the page: above the two buttons that the desktop
// window draws there, and on the map beside and above the workspace's panels. The answers open over
// it and may lie on a panel, because a person has asked for them and the free map can be small.
function useCorner(onMap) {
  const insets = useShell((shell) => shell.insets)
  const native = useNativeWindow()
  const { right, bottom } = onMap ? insets : NO_INSETS
  return {
    top: '0.75rem',
    right: `calc(1.25rem + ${right}px)`,
    bottom: `max(${native ? NATIVE_CORNER.height + 8 : 0}px, 1.25rem + ${bottom}px)`,
    left: '1.25rem',
  }
}

// `covered`: the full-screen navigation is open over the page (a phone).
export default function AiQueryPanel({ covered = false }) {
  const { onMap, mapOnly } = useSidebar()
  const hidden = covered || mapOnly
  const corner = useCorner(onMap)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(false)
  const inputRef = useRef(null)

  const submit = async (e) => {
    e?.preventDefault()
    const q = query.trim()
    if (!q || loading) return
    setMessages((m) => [...m, { role: 'user', text: q }])
    setQuery('')
    setLoading(true)
    const result = await postAiQuery(q)
    setMessages((m) => [...m, { role: 'assistant', text: result?.answer ?? result?.error ?? 'No response.' }])
    setLoading(false)
    setTimeout(() => inputRef.current?.focus(), 50)
  }

  const handleKey = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <div
      inert={hidden}
      className={`fixed [z-index:var(--fd-layer-overlay)] pointer-events-none flex flex-col-reverse items-end gap-4 ${hidden ? 'invisible' : ''}`}
      style={corner}
    >
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="pointer-events-auto flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-sky-700/60 bg-sky-950/90 px-4 text-sm text-sky-200 shadow-lg backdrop-blur hover:bg-sky-900/80 transition"
        title="Ask a question about the dashboard data"
      >
        <MessageCircle className="h-4 w-4" />
        Ask AI
      </button>

      {open && (
        <div className="pointer-events-auto flex min-h-[min(18rem,calc(100%-3.75rem))] max-h-[520px] w-[360px] max-w-full flex-col rounded-xl border border-slate-700/70 bg-slate-950/95 shadow-2xl backdrop-blur">
          <div className="flex items-center justify-between py-0.5 pl-4 pr-1 border-b border-slate-800">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Bot className="h-4 w-4 text-sky-400" />
              Ask about this data
            </div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close assistant" className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-400 hover:text-slate-300 transition">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div {...scrollRegion("Assistant conversation")} className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
            {messages.length === 0 && (
              <div className="space-y-2">
                <p className="text-xs text-slate-400 text-center">Try asking:</p>
                {[
                  'How many assets are tracked?',
                  'What sectors have the most events?',
                  'Summarize the current infrastructure status',
                ].map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => { setQuery(suggestion); inputRef.current?.focus() }}
                    className="block min-h-11 w-full text-left rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs text-slate-400 hover:text-slate-200 hover:border-slate-700 transition"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[280px] rounded-xl px-3 py-2 text-sm leading-relaxed ${
                  m.role === 'user'
                    ? 'bg-sky-900/60 text-sky-100 rounded-br-sm'
                    : 'bg-slate-800 text-slate-200 rounded-bl-sm'
                }`}>
                  {m.text}
                </div>
              </div>
            ))}
            {loading && (
              <div className="flex justify-start">
                <div className="flex items-center gap-2 rounded-xl bg-slate-800 px-3 py-2 text-sm text-slate-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Thinking…
                </div>
              </div>
            )}
          </div>

          <form onSubmit={submit} className="flex items-center gap-2 px-3 py-3 border-t border-slate-800">
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKey}
              placeholder="Ask about the data…"
              disabled={loading}
              className="min-h-11 min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-400 focus:outline-hidden focus:border-sky-600 disabled:opacity-50"
            />
            <button
              type="submit"
              aria-label="Send question"
              disabled={!query.trim() || loading}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-sky-700 text-white hover:bg-sky-600 disabled:opacity-40 transition"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      )}
    </div>
  )
}
