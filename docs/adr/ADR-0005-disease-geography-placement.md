# ADR-0005: Where geographic disease data lives in the federation

- Status: Proposed
- Date: 2026-12-08
- Scope: `aguayluz-pr` hazard plane. Proposes a follow-up in `thehub-pr` (or a new health producer); it does not bind either.

## Context

People asked whether AguaYLuz should monitor cancer and other diseases geographically. What the repository had when this ADR was proposed:

- `.claude/skills/hazard-advisory-ingestion-and-binding/SKILL.md` makes AguaYLuz a *consumer* of the canonical hazard plane, "not the substantive authority for epidemiology". It forbids promoting proximity, same location or same watershed to exposure or causation.
- `config/hazard_advisory_sources.v1.json` registered `PRDOH_ARBOVIRAL`, `PRDOH_INFLUENZA` and `CDC_NWSS`. Their exact endpoints were not enumerated, and nothing was ingested.
- `src/aguayluz/hazard_plane.py` already defines `HUMAN_INFECTIOUS_DISEASE` and `WASTEWATER_SURVEILLANCE`. It requires human disease records to keep suspected/probable/confirmed class and case-definition semantics.
- Nothing referred to cancer or other chronic disease.

Infectious and chronic disease data behave differently:

| | Infectious disease surveillance | Cancer / chronic-disease incidence |
|---|---|---|
| Cadence | weekly to monthly | annual releases of multi-year averages |
| Geography | municipio, sometimes sewershed | municipio, with small-cell suppression |
| Link to water/power | direct and documented (leptospirosis after floods, food/water-borne outbreaks, arboviral disease with standing water, wastewater signals) | years of latency; a link needs an epidemiological study |
| Fit for alerting | yes, as context next to `WEATHER_HAZARD` and water alerts | no; nothing changes fast enough to alert on |
| Main misuse risk | treating a municipio case count as exposure | reading a map overlay with contaminant sites as a "cancer cluster" |

## Decision

1. **Infectious disease goes into the existing hazard plane in AguaYLuz.** The source families are `PRDOH_ARBOVIRAL`, `PRDOH_INFLUENZA`, `PRDOH_LEPTOSPIROSIS`, `PRDOH_FOOD_WATERBORNE_ETAA` and `PRDOH_WASTEWATER`. CDC NWSS remains registered, but its public datasets contain zero Puerto Rico rows (`research/hazard_advisory/disease_endpoint_enumeration.v1.json`). AguaYLuz stays a consumer: PRDOH is the authority, and records keep its case classification and provisional/final state.
2. **Acquisition from PRDOH BioData waits for authorization.** The portal's backend (`biostatistics.salud.pr.gov`) was found in its JavaScript bundle. It is not documented as public, and the portal's `robots.txt` disallows everything outside the dashboard pages. Each family carries `access_authorization: NOT_GRANTED` until PRDOH grants access or the repository owner decides otherwise. Until then the allowed inputs are publication files the department publishes for download, frozen and hashed under the skill's contract.
3. **Cancer and chronic-disease incidence do not go in AguaYLuz.** They belong in a health producer in the federation or as a reference layer in `thehub-pr`. AguaYLuz may read that layer as context, the way it reads Centinelas signals, but does not ingest, store or alert on it.
4. **Any federation cancer layer must meet these conditions:**
   - Municipio geography and multi-year aggregation, as published by the Puerto Rico Central Cancer Registry or CDC.
   - The registry's small-cell suppression is honored and never reversed: no back-calculating suppressed cells, and no finer geography.
   - Age-adjusted rates are shown with confidence intervals, never raw counts alone.
   - No alerts and no "hotspot" scoring.
   - When it is shown with contaminant, landfill or drinking-water layers, the viewer shows a required label saying spatial coincidence is not causation. Any `STATISTICAL_ASSOCIATION` predicate needs a documented method, sample size and effect size, per the hazard skill's causality firewall.

## Consequences

- `config/hazard_advisory_sources.v1.json` now lists five PRDOH families with enumerated pages, and CDC NWSS with a bounded zero-row scope. `certification_state` stays `OPEN`. The unresolved material now names `PRDOH_BIODATA_MACHINE_READABLE_ACCESS_AUTHORIZATION` and `PRDOH_WASTEWATER_SITE_DENOMINATOR`.
- No ingestion script is added by this ADR.
- Follow-up outside this repository: propose the cancer reference layer, with the conditions in Decision 4, as a hub ADR in `thehub-pr`.
