// From raw samples to one row per measure, and from those to a readable table.

import { budget, compare, median, summarize } from './stats.mjs'

const SIDES = ['base', 'candidate']

// How much a build drew before its clock stopped: raster tiles, or the features of all
// layers together, because the layers of two builds can have other names.
function drawnIn(samples) {
  const amounts = samples.flatMap(({ detail: { features, tiles } = {} }) =>
    (features ? Object.values(features).reduce((sum, n) => sum + n, 0) : tiles ?? []))
  return amounts.length ? median(amounts) : null
}

// `samples` are { measure, build, round, value, detail } or, for a run that threw,
// { measure, build, round, error }. A failed run is never left out of the verdict:
// a build that sometimes breaks must not pass on the runs in which it did not.
export function judge(measure, samples, { hasDriver = true } = {}) {
  const own = Object.fromEntries(SIDES.map((side) => [side, samples.filter((s) => s.measure === measure.id && s.build === side)]))
  const values = Object.fromEntries(SIDES.map((side) => [side, own[side].filter((s) => s.error === undefined).map((s) => s.value)]))
  const row = { id: measure.id, unit: measure.unit }
  for (const side of SIDES) row[side] = { ...summarize(values[side]), drawn: drawnIn(own[side]) }

  // A run can leave a value and an error, when its page broke after the value was taken.
  const rounds = (runs) => new Set(runs.map((s) => s.round)).size
  const failures = SIDES.flatMap((side) => {
    const failed = own[side].filter((s) => s.error !== undefined)
    return failed.length ? [`${side}: ${rounds(failed)} of ${rounds(own[side])} runs failed, first with "${failed[0].error}"`] : []
  })
  if (failures.length) return { ...row, verdict: 'error', reason: failures.join('; ') }
  if (measure.candidateOnly) {
    return { ...row, ...(hasDriver ? budget(values.candidate, measure.limit) : { verdict: 'not measured', reason: 'no driver yet' }) }
  }
  return { ...row, ...compare(values.base, values.candidate, measure) }
}

const number = (value) => (value === undefined ? '–' : String(Number(value.toPrecision(value >= 1000 ? 4 : 3))))
const range = ({ q1, q3 }) => (q1 === undefined ? '–' : `${number(q1)} to ${number(q3)}`)
const change = (row) => {
  if (!row.base.n || !row.candidate.n || row.base.median === 0) return '–'
  const percent = Math.round((row.candidate.median / row.base.median - 1) * 100)
  return `${percent > 0 ? '+' : ''}${percent} %`
}
// A message can hold anything, and a pipe or a line break would end the table's cell.
const cell = (text) => String(text).replace(/\s+/g, ' ').replaceAll('|', '\\|')

const nameOf = ({ spec, kind, commit, tree, uncommitted }) => {
  const version = commit ? `commit ${commit.slice(0, 12)}${uncommitted ? ' with uncommitted changes' : ''}` : 'of no known commit'
  return `${kind === 'folder' ? 'the folder ' : ''}\`${spec}\`, ${version}, tree ${tree.slice(0, 12)}`
}

// The commonest first. results.json has them all.
export function listed(counts, most = 3) {
  const kinds = Object.entries(counts).sort(([, a], [, b]) => b - a)
  const shown = kinds.slice(0, most).map(([text, n]) => `${text} (${n})`)
  return [...shown, ...(kinds.length > most ? [`${kinds.length - most} more in results.json`] : [])].join('; ')
}

// Less is drawn sooner: a build that leaves out half of the data must not look fast.
const drawnApart = (rows) => rows
  .filter(({ base, candidate }) => base.drawn !== null && candidate.drawn !== null && base.drawn !== candidate.drawn)
  .map(({ id, base, candidate }) => `${id} ${base.drawn} / ${candidate.drawn}`)

const drawingWarning = 'the two builds did not draw the same number of features or tiles (base / candidate)'
const uncheckedWarning = 'whether a server changed its data files was not checked, because that comes after the last round'

const warningsOfBuild = (side, { added_data: added, changed_data: changed, written_files: written, page_errors: errors }) => [
  ...(added.length ? [`the ${side} took files the data lacks from its own tree: ${added.join(', ')}`] : []),
  ...(changed?.length ? [`the server of the ${side} changed data files during the run: ${changed.join(', ')}`] : []),
  ...(Object.keys(written).length ? [`the server of the ${side} wrote files that were put back before the next page: ${Object.keys(written).join(', ')}`] : []),
  ...(Object.keys(errors).length ? [`errors on the pages of the ${side}: ${listed(errors)}`] : []),
]

// What a reader has to know before trusting the table. Usually there is nothing.
function warningsOf({ rounds, rounds_done: done, interrupted, builds, rows }) {
  const apart = drawnApart(rows)
  const stopped = interrupted ? `, then it was stopped by ${interrupted}` : ''
  return [
    ...(done < rounds ? [`the run is not complete: ${done} of ${rounds} rounds are done${stopped}`] : []),
    ...(SIDES.some((side) => builds[side].changed_data === null) ? [uncheckedWarning] : []),
    ...(apart.length ? [`${drawingWarning}: ${apart.join('; ')}`] : []),
    ...SIDES.flatMap((side) => warningsOfBuild(side, builds[side])),
  ]
}

export function toMarkdown(results) {
  const { started_at, rounds, rounds_done, load, machine, browser, data, probe, builds, hosts, rows } = results
  const table = rows.map((row) => [
    row.id, row.unit, `${row.base.n} / ${row.candidate.n}`,
    number(row.base.median), range(row.base), number(row.candidate.median), range(row.candidate),
    change(row), row.verdict, row.reason,
  ].map(cell).join(' | '))
  const refused = Object.keys(hosts.refused)
  const warnings = warningsOf(results)
  return `# Performance run of ${started_at}

- Base: ${nameOf(builds.base)}
- Candidate: ${nameOf(builds.candidate)}
- Rounds: ${rounds_done} of ${rounds}, one run of each build per round, in swapped order from round to round
- Machine: ${machine.cpu}, ${machine.cores} cores, ${number(machine.memory_gb)} GB, ${machine.platform} ${machine.kernel}
- Load average: ${load.before.map(number).join(', ')} before, ${load.after.map(number).join(', ')} after
- Browser: Chromium ${browser.version}, ${browser.viewport.width} × ${browser.viewport.height}, WebGL by ${browser.webgl?.renderer ?? 'nothing'}
- Data: ${data.files.length} files, ${data.source}, hash ${data.hash.slice(0, 12)}; measurement patch ${probe.slice(0, 12)}
- Outside hosts refused: ${refused.length ? refused.join(', ') : 'none asked for'}
${warnings.map((text) => `- Warning: ${text.replace(/\s+/g, ' ')}\n`).join('')}
Lower is better. Ranges run from the first to the third quartile. Only \`pass\` counts as passed.

| Measure | Unit | n | Base median | Base range | Candidate median | Candidate range | Change | Verdict | Reason |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${table.map((row) => `| ${row} |`).join('\n')}
`
}
