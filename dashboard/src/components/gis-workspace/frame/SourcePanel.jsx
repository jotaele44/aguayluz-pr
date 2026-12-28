// Read-only provenance from the server's workspace manifest, not inferred from visible geometry.
import { useManifest } from '../data/WorkspaceData'
import { reasonText, useWorkspaceMessages } from '../messages'
import { REGISTRY } from '../registry'

const fields = ['dataset_id', 'layer_version', 'producer_repo', 'source_authority', 'source_url', 'access_class',
  'sensitivity_class', 'evidence_class', 'feature_count', 'shape_count', 'unlocated_count', 'temporal_extent',
  'last_refresh', 'refresh_policy', 'data_available', 'unavailable_reason', 'certification_state']

const valueText = (value, missing) => value === null || value === undefined ? missing
  : typeof value === 'object' ? JSON.stringify(value) : String(value)

export default function SourcePanel() {
  const { t, lang } = useWorkspaceMessages()
  const { status, manifest, error, retry } = useManifest()
  return (
    <section className="space-y-3">
      <p role="status" className="text-sm text-slate-300">{t(`status.${status}`)}{error ? `: ${reasonText(error, lang)}` : ''}</p>
      {error && retry && <button type="button" className="min-h-11 min-w-11 rounded border border-slate-600 px-3 py-2 text-sm" onClick={retry}>{t('status.retry')}</button>}
      {manifest && <>
        <p className="text-xs text-slate-400">{t('workspace.source_scope')}</p>
        <p className="break-words text-xs text-slate-400">{manifest.contract_version}</p>
        {/* The server lists every layer it knows. One that the workspace does not offer (registry/withheld.js) is not named here either. */}
        {(manifest.layers ?? []).filter(({ layer_id: id }) => REGISTRY.layerById[id]).map((entry) => (
          <details key={entry.layer_id} className="rounded border border-slate-700 p-2 text-sm">
            <summary className="min-h-11 cursor-pointer py-2 break-words">{t(`layer.${entry.layer_id}`)}</summary>
            <dl className="space-y-1 break-all text-xs">
              {fields.filter((key) => Object.hasOwn(entry, key)).map((key) => (
                <div className="border-t border-slate-700 pt-1" key={key}>
                  <dt className="text-slate-400">{key}</dt>
                  <dd>{valueText(entry[key], t('status.unavailable'))}</dd>
                </div>
              ))}
            </dl>
            {entry.sensitivity_class === 'SENSITIVE' && <p className="mt-2 text-xs text-amber-300">{t('workspace.sensitivity_review')}</p>}
            {(entry.contract_gaps && Object.keys(entry.contract_gaps).length > 0) && (
              <div className="mt-2 space-y-1 text-xs text-slate-300 break-words">
                <h3 className="font-semibold">{t('workspace.contract_gaps')}</h3>
                <pre className="whitespace-pre-wrap break-all">{JSON.stringify(entry.contract_gaps, null, 2)}</pre>
              </div>
            )}
          </details>
        ))}
        {(manifest.context_sources ?? []).map((entry, index) => (
          <details key={entry.id ?? index} className="rounded border border-slate-700 p-2 text-sm">
            <summary className="min-h-11 cursor-pointer py-2 break-words">{entry.title ?? entry.source_id ?? entry.id ?? t('workspace.context_source')}</summary>
            <pre className="whitespace-pre-wrap break-all text-xs">{JSON.stringify(entry, null, 2)}</pre>
          </details>
        ))}
      </>}
    </section>
  )
}
