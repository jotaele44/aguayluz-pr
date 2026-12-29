import { useQuery } from '@tanstack/react-query'
import { Fragment, useState } from 'react'

import { getSolidWasteClosure } from '@/lib/environmental-exposure-api'
import { scrollRegion } from '@/lib/scrollRegion'

// Wording for ids the API sends. The ids themselves are never renamed or hidden: they stay in the
// title attribute and in the evidence, so a reader can trace a label back to the committed record.
const CATEGORY_LABELS = {
  CONSISTENT_WITHIN_1Y: 'Consistent within 1 year',
  CLOSURE_YEAR_CONFLICT: 'Closure year conflict',
  LMOP_OPEN_EPA_CESSATION_ACHIEVED: 'LMOP open; EPA cessation achieved',
  LMOP_OPEN_EPA_CLOSED: 'LMOP open; EPA closed',
  LMOP_OPEN_EPA_DATE_PASSED: 'LMOP open; EPA date passed',
  LMOP_OPEN_EPA_DATE_AFTER_RELEASE: 'LMOP open; EPA date after release',
  NO_LMOP_RECORD: 'No LMOP record',
  NOT_COMPARABLE: 'Not comparable',
}
const GROUP_LABELS = {
  consistent: 'consistent',
  conflict: 'conflict',
  unresolved: 'date passed, unresolved',
  gap: 'no LMOP record',
  not_comparable: 'not comparable',
}
const DATE_BASIS_LABELS = {
  ORDER_FIXED_CESSATION: "The order's cessation deadline",
  ORDER_CLOSURE_COMPLETION: "The order's closure-completion deadline",
  CAPACITY_ESTIMATE_NO_FIXED_DATE: 'A capacity estimate; the order sets no date',
  REPORTED_COMPLETION: 'A reported completion',
}
const VERIFICATION_LABELS = {
  IMAGE: 'read from the page image',
  TEXT_LAYER_TWO_HITS: 'text layer, found twice and agreeing',
  TEXT_LAYER: 'text layer, one hit (not checked against the page image)',
  OCR: 'scanned page, OCR only (not checked against the page image)',
}

const pretty = (value) => String(value || 'unknown').replaceAll('_', ' ').toLowerCase()
const label = (table, id) => table[id] ?? pretty(id)
const shortHash = (hash) => `${String(hash).slice(0, 12)}…`
const slug = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-')
const band = ([low, high]) => (low === high ? `${low}%` : `${low}–${high}%`)

// The document is shown only when it agrees with itself. The API already refuses an inconsistent file;
// this repeats the cheap checks so a stale or altered response can never render as a partial table.
export function closureIsConsistent(view) {
  if (!view || view.result !== 'OPEN' || !view.integrity) return false
  const { integrity } = view
  return (
    Array.isArray(view.rows) && view.rows.length > 0
    && view.rows.length === integrity.rows
    && Array.isArray(view.documents) && view.documents.length === integrity.documents
    && integrity.ledger_closes === true
    && integrity.readings_ledger_closes === true
    && view.ledger?.epa_rows === view.rows.length
  )
}

function Clause({ clause, cited }) {
  const when = clause.date
    ? `${clause.date}${clause.date_role ? ` (${pretty(clause.date_role)})` : ''}`
    : clause.relative_term || 'no calendar date'
  return (
    <li className="rounded border border-slate-800 bg-slate-950/40 p-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
        <span className="font-mono text-slate-300">¶ {clause.paragraph}</span>
        <span>{clause.page ? `page ${clause.page}` : 'page not recorded'}</span>
        <span>{when}</span>
        <span title={clause.verification}>{label(VERIFICATION_LABELS, clause.verification)}</span>
        {cited && (
          <span className="rounded bg-sky-500/10 px-1.5 py-0.5 font-semibold text-sky-200">
            Cited for this row
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-slate-200">{clause.summary}</p>
      {clause.note && <p className="mt-1 text-[11px] text-slate-400">{clause.note}</p>}
    </li>
  )
}

function Evidence({ row, documents }) {
  const own = documents.filter((doc) => doc.municipality === row.municipality)
  const cited = new Set(row.evidence.map((item) => `${item.document_number}:${item.paragraph}`))
  const reading = row.row_reading
  return (
    <div className="space-y-3 text-xs">
      <p className="text-slate-300">{reading.note}</p>
      {reading.category_caveat && (
        <div role="note" className="rounded border border-amber-500/30 bg-amber-500/10 p-2 text-amber-100">
          <span className="font-semibold">Reading caveat</span>
          {' '}({reading.category_caveat_tier}, about {band(reading.category_caveat_confidence_pct)}):
          {' '}{reading.category_caveat}
        </div>
      )}
      <ul className="list-disc space-y-0.5 pl-5 text-slate-400">
        {reading.order_date && (
          <li>
            Order date {reading.order_date}
            {reading.order_date_is_derived ? ` (derived: ${reading.order_derivation})` : ''}
            {reading.months_fact_sheet_after_order_date != null
              && `; the fact-sheet date is ${reading.months_fact_sheet_after_order_date} month(s) after it`}
          </li>
        )}
        {reading.later_status_only_in_fact_sheet && (
          <li>A later status or date appears only in the fact sheet, not in these documents.</li>
        )}
      </ul>
      {own.map((doc) => (
        <div key={doc.document_number} className="space-y-2">
          <div>
            <a
              href={doc.url}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-sky-300 underline underline-offset-2"
            >
              Document {doc.document_number}: {doc.title}
            </a>
            <div className="mt-0.5 font-mono text-[11px] text-slate-400">
              {pretty(doc.instrument)} · {doc.pdf_pages} pages · SHA-256{' '}
              <span title={doc.pdf_sha256}>{shortHash(doc.pdf_sha256)}</span>
            </div>
          </div>
          <ul className="space-y-1.5">
            {doc.clauses.map((clause) => (
              <Clause
                key={`${doc.document_number}:${clause.paragraph}`}
                clause={clause}
                cited={cited.has(`${doc.document_number}:${clause.paragraph}`)}
              />
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

function ClosureTable({ view }) {
  const [open, setOpen] = useState({})
  const toggle = (name) => setOpen((current) => ({ ...current, [name]: !current[name] }))
  return (
    <div {...scrollRegion('Closure agreements table')} className="overflow-x-auto">
      <table className="mt-2 w-full text-left text-xs">
        <thead className="border-y border-slate-800 text-slate-400">
          <tr>
            <th className="px-4 py-2 font-medium">Landfill</th>
            <th className="px-4 py-2 font-medium">LMOP against EPA</th>
            <th className="px-4 py-2 font-medium">EPA&apos;s date is</th>
            <th className="px-4 py-2 font-medium">Covers</th>
            <th className="px-4 py-2 font-medium">Agreements</th>
          </tr>
        </thead>
        <tbody>
          {view.rows.map((row) => {
            const id = `closure-evidence-${slug(row.municipality)}`
            const isOpen = Boolean(open[row.municipality])
            const reading = row.row_reading
            return (
              <Fragment key={row.municipality}>
                <tr className="border-b border-slate-800/70 align-top">
                  <td className="px-4 py-3 text-slate-200">
                    {row.municipality}
                    <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                      {row.lmop ? `LMOP ${row.lmop.landfill_id}` : 'no LMOP record'}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-300">
                    <div className="font-medium text-slate-100" title={row.category}>
                      {label(CATEGORY_LABELS, row.category)}
                    </div>
                    <div className="mt-0.5 text-slate-400">{row.reading}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-300" title={reading.date_basis}>
                    {label(DATE_BASIS_LABELS, reading.date_basis)}
                    <div className="mt-0.5 text-slate-400">fact sheet {reading.fact_sheet_date}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-300">
                    {reading.scope === 'PART' ? 'Part of the landfill' : 'Whole landfill'}
                    {reading.sub_units.length > 0 && (
                      <div className="mt-0.5 text-slate-400">{reading.sub_units.join(', ')}</div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={id}
                      aria-label={`${isOpen ? 'Hide' : 'Show'} evidence for ${row.municipality}`}
                      onClick={() => toggle(row.municipality)}
                      className="rounded border border-slate-700 px-2 py-1 text-xs font-medium text-slate-200 hover:bg-slate-800"
                    >
                      {isOpen ? 'Hide evidence' : 'Show evidence'}
                    </button>
                  </td>
                </tr>
                {isOpen && (
                  <tr id={id} className="border-b border-slate-800/70 bg-slate-950/30">
                    <td colSpan={5} className="px-4 py-3">
                      <Evidence row={row} documents={view.documents} />
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function Freshness({ provenance }) {
  const [factSheet, index] = provenance.sources
  const items = [
    ['EPA fact sheet', factSheet?.stated_date],
    ['Agreements index last updated', index?.last_updated],
    ['LMOP release', provenance.lmop_release],
    ['Documents read on', provenance.readings_read_on],
    ['Sources retrieved', String(factSheet?.retrieved_at ?? '').slice(0, 10)],
    ['File generated', String(provenance.generated_at ?? '').slice(0, 10)],
  ]
  return (
    <dl className="grid gap-x-6 gap-y-1 px-4 pt-3 text-xs sm:grid-cols-2 xl:grid-cols-3" aria-label="Freshness of the closure comparison">
      {items.map(([term, value]) => (
        <div key={term} className="flex gap-2">
          <dt className="text-slate-400">{term}</dt>
          <dd className="text-slate-200">{value || 'not recorded'}</dd>
        </div>
      ))}
    </dl>
  )
}

function Ledger({ view }) {
  const groups = Object.entries(view.ledger.by_group)
    .map(([group, count]) => `${count} ${label(GROUP_LABELS, group)}`)
    .join(' + ')
  const verification = Object.entries(view.readings_ledger.clauses_by_verification)
    .map(([mode, count]) => `${count} ${label(VERIFICATION_LABELS, mode)}`)
    .join('; ')
  return (
    <div className="space-y-1 px-4 pt-3 text-xs text-slate-300">
      <p>
        {view.integrity.rows} landfills = {groups}; the counts close.
      </p>
      <p>
        {view.integrity.documents} agreement documents and {view.integrity.clauses} clauses read
        ({verification}).
      </p>
    </div>
  )
}

function Notes({ view }) {
  return (
    <div className="space-y-2 px-4 py-3 text-xs">
      <details className="rounded border border-slate-800 p-2">
        <summary className="cursor-pointer font-medium text-slate-200">
          Limits of this comparison ({view.limits.length})
        </summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-400">
          {view.limits.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </details>
      {(view.hypotheses.length > 0 || view.links.length > 0) && (
        <details className="rounded border border-slate-800 p-2">
          <summary className="cursor-pointer font-medium text-slate-200">
            Untested readings and what the documents do not establish
          </summary>
          <ul className="mt-2 space-y-2 text-slate-400">
            {view.hypotheses.map((item) => (
              <li key={item.id}>
                <span className="font-semibold text-amber-200">
                  {item.tier} · about {item.confidence_pct}% · {item.tested ? 'tested' : 'untested'}
                </span>
                {' '}{item.statement}
              </li>
            ))}
            {view.links.map((item) => (
              <li key={item.id}>
                <span className="font-semibold text-slate-200">
                  {item.tier} · {item.execution_established ? 'execution shown' : 'execution not shown'}
                </span>
                {' '}{item.statement}
              </li>
            ))}
          </ul>
        </details>
      )}
      <details className="rounded border border-slate-800 p-2">
        <summary className="cursor-pointer font-medium text-slate-200">Sources and how the agreements were read</summary>
        <p className="mt-2 text-slate-400">{view.provenance.readings_method}</p>
        <ul className="mt-2 space-y-1 text-slate-400">
          {view.provenance.sources.map((source) => (
            <li key={source.source_id}>
              <a href={source.url} target="_blank" rel="noreferrer" className="text-sky-300 underline underline-offset-2">
                {source.title}
              </a>
              <span className="ml-2 font-mono text-[11px] text-slate-400" title={source.sha256}>
                SHA-256 {shortHash(source.sha256)}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  )
}

export default function SolidWasteClosure() {
  const query = useQuery({
    queryKey: ['environmental-exposure', 'solid-waste-closure'],
    queryFn: getSolidWasteClosure,
  })
  const view = query.data
  const usable = closureIsConsistent(view)

  return (
    <section className="mb-6 rounded-lg border border-slate-800 bg-slate-900/60" aria-label="Solid-waste closure agreements">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 px-4 py-3">
        <div className="min-w-0 flex-1 basis-96">
          <h2 className="font-heading text-base text-slate-100">Closure agreements (EPA&apos;s table against the registry)</h2>
          <p className="mt-1 text-xs text-slate-400">
            What EPA&apos;s September 2016 closure table and the agreement documents it links say about
            landfills the registry also holds. A difference is a retained contradiction, not a finding
            that either source is wrong, and nothing here states a landfill&apos;s status today.
          </p>
        </div>
        <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-xs font-semibold text-amber-200">
          OPEN
        </div>
      </div>

      {query.isLoading ? (
        <div role="status" className="p-5 text-sm text-slate-400">Loading closure agreements…</div>
      ) : !usable ? (
        <div role="alert" className="p-5 text-sm text-red-200">
          <p>
            The closure comparison could not be loaded, or it did not pass its own consistency checks.
            No row is shown, and no landfill is implied to have no agreement or no conflict.
          </p>
          <button
            type="button"
            onClick={() => query.refetch()}
            disabled={query.isFetching}
            className="mt-3 rounded border border-red-400/40 px-3 py-1 text-xs font-medium text-red-100 hover:bg-red-500/10 disabled:opacity-50"
          >
            {query.isFetching ? 'Retrying…' : 'Retry loading the closure comparison'}
          </button>
        </div>
      ) : (
        <>
          <Freshness provenance={view.provenance} />
          <Ledger view={view} />
          <ClosureTable view={view} />
          <Notes view={view} />
        </>
      )}
    </section>
  )
}
