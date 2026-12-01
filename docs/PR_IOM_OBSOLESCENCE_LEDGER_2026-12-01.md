# PR-IOM: obsolescence ledger addendum (2026-12-01)

A dated addendum to
[`PR_IOM_OBSOLESCENCE_LEDGER_2026-11-25.md`](PR_IOM_OBSOLESCENCE_LEDGER_2026-11-25.md), which
is left unchanged as the baseline snapshot. This pass worked the reading backlog queued on
2026-11-25 and added one new PREPA source. The package in `research/pr_iom_v0_1/` now holds
50 sources and 43 candidate component records.

**Still no component is classified as obsolete.** All 43 records are operator statements
held at `O0_UNVERIFIED`.

## Finding

- **The best obsolescence evidence is in PREPA's transmission and telecom records, not in
  generation.** PREPA's February 2021 10-Year Infrastructure Plan calls 19 oil-circuit breakers
  at seven substation yards "obsolete" with spare parts "difficult to locate". It also says
  microwave radios are "no longer supported by their manufacturers", the only claim so far
  that meets the definition of obsolescence used by TVA's Inspector General.
- **"Obsolete" in the Genera dockets mostly means disused stock.** The 879-page filing left
  unread on 2026-11-25 is a register of 40,413 warehouse items worth $34.3 million that have
  not moved in ten years. The 19 inventory rows tagged "obsolete" are 9 stock codes declared
  obsolete by PREPA engineers in 2005–2007.
- **Hydro is out of reach through these dockets.** GAO reports that PREPA, not Genera,
  manages the hydroelectric assets. No hydro equipment-condition record was found.

## What is published

| Claim | Source | Page | Tier |
|---|---|---|---|
| 230/115 kV oil-circuit breakers "are now beyond their useful recommend service life and are obsolete. Spare parts are difficult to locate": Aguirre 230 kV (4), Costa Sur 230 kV (4), Cañas 115 kV (3), Costa Sur 115 kV (3), Bayamón 230 kV (2), Caguas 115 kV (2), Manatí 230 kV (1) | PREPA 10-Year Infrastructure Plan, Feb 2021 (`PREB-MI20210002-10YIP-2021`) | 112–116 | T2 |
| Metal-clad switchgear at 16 substations: "end of life has been reached and spare parts are hard to find"; Victoria TC equipment likewise | same | 108–111 | T2 |
| "Microwave radios … are beyond their end-of-life, meaning they are no longer supported by their manufacturers"; replacement specified as AVIAT Eclipse radios | same | 75, 124 | T2 |
| "The legacy iNET radio platform has reached end-of-life and has limited availability" (GE iNET and RAD Airmux field-area-network radios; $93.6M project) | same | 118 | T2 |
| EDACS and MotoTrbo two-way radio "is obsolete, unrepairable, and incompatible with any modern replacement LMR systems" ($34.3M project) | same | 121 | T2 |
| Warehouse items without movement in ten years: 40,413 items, 525,902 units, $34,348,590.02; "OBSOLETE = DISUSED MATERIAL (Either due to change of technology or change of equipment)" | Genera, Aug 2024 (`PREB-MI20210014-F18`) | 1, 879 | T2 |
| FY2025 capital spare parts: 55 items, $296,346,141.37; 23 items ($145.3M) necessary to keep operating, 32 ($151.1M) to improve availability or fuel cost | Genera, Jun 2024 (`PREB-MI20210014-F20`) | 7–8 | T2 |
| Critical components under FEMA PW 10710: $127,316,610 approved; 45 of 71 components awarded, 20 under review at 30 Sep 2026 | Genera Q1 FY2027 report (`PREB-MI20210014-F00`) | 54 | T2 |
| Genera "continues evaluating alternative manufacturers, suppliers, and equivalent replacement parts for critical materials with limited sourcing options" | same | 25 | T2 |
| PREPA manages dams and the hydroelectric assets; FEMA's accelerated set includes 23 dams/hydro projects; completing all repair projects would add 1,000 MW (Genera estimate) | GAO-26-107772 | 12, 22, 30 | T1 |

## What is not published

- Manufacturer, model or production status for any of the 19 breakers or the switchgear.
- Whether the breakers, switchgear and radios listed in 2021 have since been replaced.
- The list of the 71 critical components under FEMA PW 10710.
- Any hydroelectric or AAA equipment-condition record.
- The content of Genera's November 2025 workbook (`F10`), which is encrypted with Microsoft
  Rights Management.

## Contradictions

- **Three meanings of "obsolete".** Disused stock (`F18`, the 19 inventory rows), worn
  equipment (Genera's December 2024 annex) and equipment whose parts are hard to find or
  whose maker no longer supports it (PREPA 2021). Only the third is close to the
  investigation's question. The registry records only the second and third, and labels them
  differently.
- **Count of breakers.** The read-only pass on 2026-12-01 reported 10 breakers at four
  yards. Parsing the plan line by line found 19 at seven yards: several projects share a page.
- **Surplus alongside scarcity.** The same fleet holds $34.3 million of stock that has not
  moved in ten years and reports a part needed in over half of its long forced outages. The
  two are not reconciled anywhere in the filings.

## Confidence

| Statement | Confidence | Basis |
|---|---|---|
| PREPA stated in 2021 that 19 transmission breakers were obsolete with scarce parts | High | Read in the hashed filing, line by line |
| Those breakers are still in service | Low | Five years and a FEMA programme since; not checked |
| Microwave radios were out of manufacturer support in 2021 | Medium | Single operator statement, no models named |
| Genera's "obsolete" register is surplus, not scarcity | High | The register's own definition |
| Genera is seeking third-party equivalents | Medium | Stated generally, no case named |
| Hydro equipment obsolescence | Not assessed | No source; outside the Genera dockets |

## Likelihood

Analyst estimates, not measured base rates.

| Lead | Estimated chance of obtaining it |
|---|---|
| Scope of FEMA PW 10710 (the 71 components) from COR3 | 55–70% |
| Replacement status of the 2021 breakers and switchgear from LUMA or COR3 | 40–55% |
| A readable copy of Genera's November 2025 workbook through PREB | 35–50% |
| PREPA hydroelectric equipment-condition assessment | 30–45% |
| Manufacturer and model of the 19 breakers | 30–45% |

## Blind spots

- The 2021 claims were not checked against LUMA's later filings or COR3 project status.
- The disused-stock register was counted, not read row by row. It may hold parts for
  equipment still in service elsewhere; that was not tested.
- AAA, COR3 and PREPA hydro sources remain unretrieved.
- One line in the PREPA plan (the AMR metering system) has no reliably parsed cost.

## Vector status

Active vector: `PR-IOM-001`. Not exhausted.

- Phase 00: taxonomy done at v0.1; inventories, asset universe and historical claims partial.
- Phase 01: Genera inventories, PREB records and rehabilitation scopes (PW 10710 located)
  partial; PREPA and AAA procurement and manufacturer documentation open.
- Phases 02–05: open.

Of 50 sources: 10 exhausted, 27 partial, 2 superseded, 1 unavailable, 1 holding nothing on
the question, 3 blocked, 6 not attempted.

## Queued

- Check the 2021 breakers, switchgear and radios against LUMA filings and COR3 status.
- Retrieve the PW 10710 scope and the 23 dams/hydro project list.
- PREPA hydro condition records; AAA equipment sources.
- TheHub-PR ownership proposal.
