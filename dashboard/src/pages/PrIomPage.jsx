import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'

import PageHeader from '@/components/common/PageHeader'
import Panel from '@/components/common/Panel'
import { Button } from '@/components/ui/button'
import {
  getPrIomBinding, getPrIomCandidates, getPrIomComponents, getPrIomPw10710, getPrIomReplacement,
  getPrIomSources, getPrIomSummary,
} from '@/lib/pr-iom-api'
import { cn } from '@/lib/utils'

// Read-only view of the PR-IOM infrastructure obsolescence ledger (research/pr_iom_v0_1),
// served by server/backend/pr_iom_api.py. Every row is an operator statement from a public
// filing; nothing here is verified past O0_UNVERIFIED and nothing carries coordinates.
const TABS = [
  { key: 'summary', label: 'Summary' },
  { key: 'components', label: 'Components' },
  { key: 'replacement', label: 'Replacement status' },
  { key: 'pw10710', label: 'PW 10710 list' },
  { key: 'candidates', label: 'Manufacturer candidates' },
  { key: 'binding', label: 'Binding request' },
  { key: 'sources', label: 'Sources' },
]
const CLASS_LABEL = {
  thermoelectric_generation: 'Thermoelectric generation',
  hydroelectric_generation: 'Hydroelectric generation',
  electrical_transmission: 'Transmission',
  electrical_distribution: 'Distribution',
  industrial_instrumentation: 'Instrumentation and control',
}
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const money = (v) => (typeof v === 'number' ? usd.format(v) : '—')
const th = 'px-2 py-1.5 text-left font-medium text-slate-400'
const td = 'px-2 py-1.5 align-top'

function Failure({ query, what }) {
  const absent = query.error?.state === 'PACKAGE_ABSENT_ON_SERVER'
  return (
    <div role="alert" className="space-y-2 rounded border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">
      <p>
        {absent
          ? `This server does not hold the PR-IOM research package, so ${what} cannot be shown. Nothing is shown in its place.`
          : `${what} unavailable: ${String(query.error?.message ?? query.error)}`}
      </p>
      <Button size="sm" variant="outline" onClick={() => query.refetch()} disabled={query.isFetching}>Retry / Reintentar</Button>
    </div>
  )
}

function Section({ query, what, isEmpty, emptyText, children }) {
  if (query.isPending) return <p role="status" className="text-sm text-slate-400">Loading {what}…</p>
  if (query.isError) return <Failure query={query} what={what} />
  if (isEmpty(query.data)) return <p className="text-sm text-slate-400">{emptyText}</p>
  return children(query.data)
}

function SourceRef({ id, page, sources }) {
  const src = sources?.[id]
  const label = page ? `${id}, p. ${page}` : id
  return src?.url
    ? <a className="underline decoration-slate-600 hover:text-slate-100" href={src.url} target="_blank" rel="noreferrer">{label}</a>
    : <span>{label}</span>
}

function Summary({ data }) {
  const r = data.records
  return (
    <div className="space-y-4 text-sm text-slate-300">
      <p>{data.reading_rule}</p>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Ledger counts">
        <div><dt className="text-xs text-slate-400">Component records</dt><dd className="font-heading text-lg text-slate-100">{r.total}</dd></div>
        <div><dt className="text-xs text-slate-400">Past O0_UNVERIFIED</dt><dd className="font-heading text-lg text-slate-100">{r.total - (r.by_obsolescence_status?.O0_UNVERIFIED ?? 0)}</dd></div>
        <div><dt className="text-xs text-slate-400">Sources recorded</dt><dd className="font-heading text-lg text-slate-100">{data.sources.total}</dd></div>
        <div><dt className="text-xs text-slate-400">PW 10710 stated total</dt><dd className="font-heading text-lg text-slate-100">{money(data.pw10710.stated_total)}</dd></div>
      </dl>
      <p>
        PW 10710 (FEMA 673691): {data.pw10710.lines} lines summing to {money(data.pw10710.line_sum)}
        {data.pw10710.line_sum === data.pw10710.stated_total ? ', equal to the stated total' : `, against a stated ${money(data.pw10710.stated_total)}`}.
        {' '}{data.pw10710.linked_lines} lines ({money(data.pw10710.linked_value)}) match a registry record.
      </p>
      <p>
        Records by class: {Object.entries(r.by_class).map(([k, n]) => `${CLASS_LABEL[k] ?? k} ${n}`).join('; ')}.
        {' '}Manufacturer named in a filing: {r.with_manufacturer} (operator statements, not verified identities).
      </p>
      <p>Replacement and funding states: {Object.entries(data.replacement_status).map(([k, n]) => `${k} ${n}`).join('; ')}.</p>
      <p>Manufacturer candidates: {data.manufacturer_candidates.total}, all CANDIDATE (unit-level OEMs, never a component's maker).</p>
      <p>Spiderweb binding request: {data.binding_request.facilities} facility labels, {data.binding_request.state}.</p>
      <p>Records requests sent: {data.records_requests_sent ? 'yes' : 'none (drafts only)'}. Completeness claimed: {data.completeness_claimed ? 'yes' : 'no'}.</p>
      <details>
        <summary className="cursor-pointer text-slate-400">Freshness / Captura</summary>
        <ul className="mt-2 space-y-0.5">
          {Object.entries(data.captured_at).map(([k, v]) => <li key={k}><code>{k}</code>: {v ?? 'not stated'}</li>)}
        </ul>
      </details>
    </div>
  )
}

export default function PrIomPage() {
  const [tab, setTab] = useState('summary')
  const [klass, setKlass] = useState('')
  const on = (key) => tab === key
  const summary = useQuery({ queryKey: ['pr-iom', 'summary'], queryFn: getPrIomSummary, retry: false })
  const sourcesQ = useQuery({ queryKey: ['pr-iom', 'sources'], queryFn: getPrIomSources, retry: false })
  const components = useQuery({ queryKey: ['pr-iom', 'components'], queryFn: getPrIomComponents, retry: false, enabled: on('components') })
  const replacement = useQuery({ queryKey: ['pr-iom', 'replacement'], queryFn: getPrIomReplacement, retry: false, enabled: on('replacement') })
  const pw = useQuery({ queryKey: ['pr-iom', 'pw10710'], queryFn: getPrIomPw10710, retry: false, enabled: on('pw10710') })
  const candidates = useQuery({ queryKey: ['pr-iom', 'candidates'], queryFn: getPrIomCandidates, retry: false, enabled: on('candidates') })
  const binding = useQuery({ queryKey: ['pr-iom', 'binding'], queryFn: getPrIomBinding, retry: false, enabled: on('binding') })

  const sources = useMemo(
    () => Object.fromEntries((sourcesQ.data?.sources ?? []).map((s) => [s.source_id, s])),
    [sourcesQ.data],
  )
  const classes = useMemo(
    () => [...new Set((components.data?.records ?? []).map((r) => r.infrastructure_class))].sort(),
    [components.data],
  )

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <PageHeader
        title="Infrastructure Obsolescence / Obsolescencia de infraestructura"
        subtitle="PR-IOM-001: electricity and water components that operators describe as obsolete, failing or end of life, with replacement status and sources."
      />
      <div className="flex-1 space-y-4 overflow-auto p-6">
        <p role="note" className="rounded border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
          Operator statements transcribed from public filings. No record is verified past O0_UNVERIFIED, no
          manufacturer is verified, and no location coordinates are shown. Read-only.
        </p>
        <div role="tablist" aria-label="Ledger sections" className="flex flex-wrap gap-2">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={on(t.key)}
              onClick={() => setTab(t.key)}
              className={cn('rounded border px-3 py-1.5 text-sm',
                on(t.key) ? 'border-sky-500 bg-sky-500/15 text-sky-200' : 'border-slate-700 text-slate-300 hover:bg-slate-800')}
            >
              {t.label}
            </button>
          ))}
        </div>

        <Panel>
          {on('summary') && (
            <Section query={summary} what="the ledger summary" isEmpty={(d) => !d} emptyText="No ledger on this build.">
              {(d) => <Summary data={d} />}
            </Section>
          )}

          {on('components') && (
            <Section query={components} what="component records" isEmpty={(d) => !d?.records?.length} emptyText="No component records.">
              {(d) => {
                const rows = d.records.filter((r) => !klass || r.infrastructure_class === klass)
                return (
                  <div className="space-y-3">
                    <label className="flex items-center gap-2 text-sm text-slate-300">
                      Class
                      <select className="rounded border border-slate-700 bg-slate-900 px-2 py-1" value={klass} onChange={(e) => setKlass(e.target.value)}>
                        <option value="">All classes</option>
                        {classes.map((c) => <option key={c} value={c}>{CLASS_LABEL[c] ?? c}</option>)}
                      </select>
                    </label>
                    <p className="text-xs text-slate-400">{rows.length} of {d.records.length} records. {d.reading_rule}</p>
                    <div className="overflow-x-auto">
                      <table aria-label="Component records" className="w-full min-w-[64rem] text-sm text-slate-300">
                        <thead><tr>
                          <th className={th}>Component</th><th className={th}>Facility / unit</th><th className={th}>Description</th>
                          <th className={th}>Operator claim</th><th className={th}>Status</th><th className={th}>Identity</th>
                          <th className={th}>Tier</th><th className={th}>Source</th>
                        </tr></thead>
                        <tbody>
                          {rows.map((r) => (
                            <tr key={r.component_id} className="border-t border-slate-800">
                              <td className={td}><code className="text-xs">{r.component_id}</code><div className="text-xs text-slate-400">{CLASS_LABEL[r.infrastructure_class] ?? r.infrastructure_class}</div></td>
                              <td className={td}>{r.facility_label}{r.unit_label ? <div className="text-xs text-slate-400">{r.unit_label}</div> : null}</td>
                              <td className={td}>{r.component_description}{r.manufacturer ? <div className="text-xs text-slate-400">Named in filing: {r.manufacturer} (unverified)</div> : null}</td>
                              <td className={td}>{r.operator_condition_claim}</td>
                              <td className={td}>{r.obsolescence_status}</td>
                              <td className={td}>{r.identity_verification_status}</td>
                              <td className={td}>{r.evidence_tier}</td>
                              <td className={td}><SourceRef id={r.source_id} page={r.source_page} sources={sources} /></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )
              }}
            </Section>
          )}

          {on('replacement') && (
            <Section query={replacement} what="replacement status" isEmpty={(d) => !d?.entries?.length} emptyText="No replacement observations.">
              {(d) => (
                <div className="space-y-3">
                  <p className="text-xs text-slate-400">{d.reading_rule}</p>
                  <div className="overflow-x-auto">
                    <table aria-label="Replacement status" className="w-full text-sm text-slate-300">
                      <thead><tr><th className={th}>Component</th><th className={th}>Observed</th><th className={th}>State</th><th className={th}>Programme</th><th className={th}>Detail</th><th className={th}>Source</th></tr></thead>
                      <tbody>
                        {d.entries.map((e, i) => (
                          <tr key={`${e.component_id}-${e.observed_on}-${i}`} className="border-t border-slate-800">
                            <td className={td}><code className="text-xs">{e.component_id}</code></td>
                            <td className={td}>{e.observed_on}</td>
                            <td className={td} title={d.state_meaning?.[e.state]}>{e.state}</td>
                            <td className={td}>{e.programme}</td>
                            <td className={td}>{e.detail}</td>
                            <td className={td}><SourceRef id={e.source_id} page={e.page} sources={sources} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </Section>
          )}

          {on('pw10710') && (
            <Section query={pw} what="the PW 10710 component list" isEmpty={(d) => !d?.lines?.length} emptyText="No component list.">
              {(d) => (
                <div className="space-y-3">
                  <p className="text-sm text-slate-300">
                    {d.lines.length} lines; line sum {money(d.line_sum)}; stated total {money(d.stated_total)}. Source <SourceRef id={d.source_id} sources={sources} />.
                  </p>
                  <p className="text-xs text-slate-400">{d.version_note}</p>
                  <div className="overflow-x-auto">
                    <table aria-label="PW 10710 component list" className="w-full text-sm text-slate-300">
                      <thead><tr><th className={th}>Line</th><th className={th}>Plant</th><th className={th}>Description</th><th className={th}>Unit cost</th><th className={th}>Units</th><th className={th}>Total</th><th className={th}>Registry match</th><th className={th}>PDF page</th></tr></thead>
                      <tbody>
                        {d.lines.map((ln) => (
                          <tr key={ln.line} className="border-t border-slate-800">
                            <td className={td}>{ln.line}</td><td className={td}>{ln.plant}</td><td className={td}>{ln.description}</td>
                            <td className={td}>{money(ln.unit_cost)}</td><td className={td}>{ln.units}</td><td className={td}>{money(ln.total)}</td>
                            <td className={td}>{ln.component_ids?.length ? `${ln.component_ids.join(', ')} (${ln.match_basis})` : '—'}</td>
                            <td className={td}>{ln.pdf_page}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </Section>
          )}

          {on('candidates') && (
            <Section query={candidates} what="manufacturer candidates" isEmpty={(d) => !d?.candidates?.length} emptyText="No manufacturer candidates.">
              {(d) => (
                <div className="space-y-3">
                  <p className="text-xs text-slate-400">{d.reading_rule}</p>
                  <div className="overflow-x-auto">
                    <table aria-label="Manufacturer candidates" className="w-full text-sm text-slate-300">
                      <thead><tr><th className={th}>Component</th><th className={th}>Unit OEM candidate</th><th className={th}>Model</th><th className={th}>Inventory plant / unit</th><th className={th}>Identity</th><th className={th}>Source</th></tr></thead>
                      <tbody>
                        {d.candidates.map((c, i) => (
                          <tr key={`${c.component_id}-${i}`} className="border-t border-slate-800">
                            <td className={td}><code className="text-xs">{c.component_id}</code></td>
                            <td className={td}>{c.unit_oem_candidate}<div className="text-xs text-slate-400">{c.note}</div></td>
                            <td className={td}>{c.unit_model_candidate ?? '—'}</td>
                            <td className={td}>{c.inventory_plant} {c.inventory_unit}</td>
                            <td className={td}>{c.identity_verification_status}</td>
                            <td className={td}><SourceRef id={c.source_id} sources={sources} /><div className="text-xs text-slate-400">{c.source_location}</div></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </Section>
          )}

          {on('binding') && (
            <Section query={binding} what="the binding request" isEmpty={(d) => !d?.requests?.length} emptyText="No binding requests.">
              {(d) => (
                <div className="space-y-3">
                  <p className="text-sm text-slate-300">State: {d.state}. Requested of: {d.requested_of}. Labels only; Spiderweb-PR does the binding.</p>
                  <p className="text-xs text-slate-400">{d.reading_rule}</p>
                  <div className="overflow-x-auto">
                    <table aria-label="Binding request" className="w-full text-sm text-slate-300">
                      <thead><tr><th className={th}>Facility label</th><th className={th}>Components</th><th className={th}>Relationship</th><th className={th}>Binding</th></tr></thead>
                      <tbody>
                        {d.requests.map((q) => (
                          <tr key={q.facility_label} className="border-t border-slate-800">
                            <td className={td}>{q.facility_label}</td>
                            <td className={td}>{q.component_ids.length}</td>
                            <td className={td}>{q.relationship_type}</td>
                            <td className={td}>{q.binding}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </Section>
          )}

          {on('sources') && (
            <Section query={sourcesQ} what="source receipts" isEmpty={(d) => !d?.sources?.length} emptyText="No sources recorded.">
              {(d) => (
                <div className="space-y-3">
                  <p className="text-xs text-slate-400">Raw documents are not committed; each reached document is recorded by its SHA-256.</p>
                  <div className="overflow-x-auto">
                    <table aria-label="Source receipts" className="w-full text-sm text-slate-300">
                      <thead><tr><th className={th}>Source</th><th className={th}>Publisher</th><th className={th}>Tier</th><th className={th}>State</th><th className={th}>Retrieved (UTC)</th><th className={th}>SHA-256</th></tr></thead>
                      <tbody>
                        {d.sources.map((s) => (
                          <tr key={s.source_id} className="border-t border-slate-800">
                            <td className={td}><SourceRef id={s.source_id} sources={sources} /></td>
                            <td className={td}>{s.publisher}</td>
                            <td className={td}>{s.evidence_tier}</td>
                            <td className={td}>{s.terminal_state}</td>
                            <td className={td}>{s.retrieved_utc ?? '—'}</td>
                            <td className={cn(td, 'break-all font-mono text-xs')}>{s.sha256 ?? 'not hashed'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </Section>
          )}
        </Panel>
      </div>
    </div>
  )
}
