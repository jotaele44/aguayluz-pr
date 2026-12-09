# PR-IOM: obsolescence ledger addendum (2026-12-08)

A dated addendum to
[`PR_IOM_OBSOLESCENCE_LEDGER_2026-11-25.md`](PR_IOM_OBSOLESCENCE_LEDGER_2026-11-25.md) and
[`PR_IOM_OBSOLESCENCE_LEDGER_2026-12-01.md`](PR_IOM_OBSOLESCENCE_LEDGER_2026-12-01.md), both left
unchanged. This pass followed the four leads queued on 2026-12-01:
- the FEMA funding of the critical components;
- whether the 2021 breakers and switchgear were replaced;
- PREPA hydro condition records;
- AAA equipment sources.

The package in `research/pr_iom_v0_1/` now holds 62 sources, 47 candidate component records
and a new `replacement_status.json` with 20 observations.

**Still no component is classified as obsolete.**

## Finding

- **The first named reverse-engineering case is a hydro turbine.** PREPA told the regulator
  in December 2024 that Yauco 1, a 25 MW Pelton unit idle since 2014, needs "turbine reverse
  engineering". Its mechanical Woodward governor cannot sequence automatically, and its HSQ 2500
  Series RTU has lost remote monitoring and control. This is the first record in the registry
  that names strategy R5.
- **Two components are being bought from a single supplier.** Genera's critical-component table
  lists the Aguirre CC 2-3 turbine section and the Mayagüez control system as "Sole Source",
  under legal review. A single source is a supply constraint, not proof that the part is
  obsolete.
- **Most generation critical components named as end of life in 2024 are now under
  contract.** Of the 15 Genera records:
  - 8 have awarded replacements;
  - 1 is pending award and 1 is in procurement;
  - 2 are sole-source;
  - 2 were cancelled for reissue.

  The 1,000 HP condenser circulating water pump motors were cut from 9 to 7 units in the
  Version 10 amendment, which is pending FEMA approval.
- **The 2021 transmission breakers are mostly not yet replaced.**
  - At Aguirre, 3 of 19 breakers were replaced as an emergency, and the rest are on hold
    until the protection and control upgrade is done; expected April 2031.
  - At Costa Sur, 8 of 13 are done; expected May 2027.
  - Cañas, Bayamón 230 kV, Caguas 115 kV and Manatí do not appear in LUMA's current table.
- **AAA's capital reports name no obsolete component.** They list pump-station rehabilitation
  packages of $6.8M to $20M. One water plant (Morovis Sur) is described as having "outdated
  and malfunctioning equipment".

## What is published

| Claim | Source | Page | Tier |
|---|---|---|---|
| Critical components are FEMA project 673691 / PW 10710, a fixed-cost Section 428 subaward. Budget $127,316,610; awards $80,011,370.97; disbursed $21,418,608.96 (11 Sept 2026); pending award $34,336,042 | Genera, 28 Oct 2026 | 9–10 | T2 |
| Version 10 cuts the 1,000 HP condenser circulating water pump motors from 9 to 7 units (−$3,682,855) | Genera, 28 Oct 2026 | 10 | T2 |
| Status per component: awarded, pending award, procurement, sole source (legal review), cancel | Joint monthly report, Feb 2026 | 25–30 | T2 |
| Aguirre BKRS T018: "three breakers [completed] … the remaining breaker replacement activities are on hold pending completion of the ongoing PAC upgrade project", April 2031 | Joint monthly report, Jul 2026 | 25 | T2 |
| Costa Sur BKRS P001: eight of thirteen breakers completed, May 2027 | Joint monthly report, Jul 2026 | 25 | T2 |
| Centro Médico 1 and 2: GIS rebuild under construction, April 2028. Lloréns Torres metal-clad under construction, December 2026 | Joint monthly report, Jul 2026 | 26, 22 | T2 |
| Yauco 1 needs "turbine reverse engineering"; the Woodward governor "does not support automatic sequencing"; "the HSQ 2500 Series RTU lost remote monitoring and control functionality" | PREPA, 21 Dec 2024 | 4 | T2 |
| Caonillas 1 "generator step-up transformers are operating beyond their design life" | Black & Veatch for PREPA, 2021 | 54 | T2 |
| Hydro reconstruction under FEMA 404 (Fiona): 15 sites, 28 units, $320.79M, application package 1966 awaiting approval | PREPA, Sept 2024 | 11 | T2 |
| Oil breakers replaced at Costa Sur, "unlike many oil-based devices that are now obsolete"; one breaker had 87 years of service | LUMA press release, May 2025 | — | T4 |
| Morovis Sur WTP: "outdated and malfunctioning equipment" | PRASA construction CIP report, Jun 2026 | 104 | T2 |

## What is not published

- Why the turbine section and the Mayagüez control system are sole-source. Possible reasons
  are an OEM-only design, proprietary software or no alternative bidder; none is stated.
- The 2026 version of the 71-component list. Only the 2024 version (Exhibit A, Table 2) was
  located.
- Which individual breakers at Aguirre and Costa Sur have been replaced.
- Any AAA equipment record with make, model, age or condition.

## Contradictions

- **Boiler feed pump motor rating.** The December 2024 annex says 5,000 HP. The February 2026
  table lists 4,500 HP motors under the same programme. Either the rating was corrected or
  these are different motors; it is not resolved.
- **Aguirre breaker scope.** The 2021 plan names four 230 kV oil breakers at Aguirre. LUMA's
  current project covers nineteen breakers there. The 2021 lines are a subset whose
  individual status is not reported.
- **"Cancel" is not "not needed".** The report defines Cancel as withdrawn "but expected to be
  reissued later". The two cancelled boiler feed pump items remain open needs.

## Confidence

| Statement | Confidence | Basis |
|---|---|---|
| Yauco 1's turbine needs reverse engineering | Medium | Operator statement to the regulator; no engineering report retrieved |
| Woodward governor and HSQ 2500 RTU are obsolete | Low | The source describes missing functions, not discontinued products |
| Critical-component awards as listed | High | Operator's table with procurement numbers and dates, consistent with the October 2026 budget figures |
| Most 2021 Aguirre breakers are still in service | Medium | "On hold" after three emergency replacements; positions not identified |
| AAA has an obsolescence problem | Not assessed | No component-level source |

## Likelihood

Analyst estimates, not measured base rates.

| Lead | Estimated chance of obtaining it |
|---|---|
| Current 71-component list for PW 10710 via PREB or COR3 | 60–75% |
| Reason for the sole-source designations (justification memos) via PREB information requirement | 30–45% |
| Yauco 1 rehabilitation scope (package 1966) via COR3 | 45–60% |
| Positions of the replaced Aguirre and Costa Sur breakers via LUMA | 35–50% |
| AAA pump-station equipment inventory | 30–45% |

## Blind spots

- The 2024 component list (`PREB-MI20210002-PW10710-SOW-2024`, Table 2) was located but not
  transcribed row by row.
- Plant labels in the February 2026 table wrap across columns. Rows were matched by
  procurement number and description; the Aguirre CC condenser circulating water pumps row
  could not be matched with confidence and was left out.
- The Black & Veatch hydro study (105 pages) was read at one page only.
- `senado.pr.gov` refused plain HTTP (503); the reports were retrieved over HTTPS.

## Vector status

Active vector: `PR-IOM-001`. Not exhausted.

- Phase 00: taxonomy done; the rest partial.
- Phase 01: PREB records, Genera inventories and rehabilitation scopes partial. PRASA sources
  are now located, but none holds component data.
- Phase 02: step 15 (reconcile historical replacements) is now partial through
  `replacement_status.json`. Steps 11–14 are open.
- Phases 03–05: open.

Of 62 sources: 16 exhausted, 32 partial, 2 superseded, 1 unavailable, 2 holding nothing on
the question, 3 blocked, 6 not attempted.

## Queued

- Transcribe the 2024 PW 10710 component list and link each line to a registry record.
- Ask PREB (or read later filings) for the sole-source justifications.
- Retrieve COR3 / FEMA package 1966 (hydro) and the Yauco 1 scope.
- Spiderweb-PR binding; AAA equipment records request.
