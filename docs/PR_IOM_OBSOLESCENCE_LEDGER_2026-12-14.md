# PR-IOM: obsolescence ledger addendum (2026-12-14)

A dated addendum to the ledgers of
[2026-11-25](PR_IOM_OBSOLESCENCE_LEDGER_2026-11-25.md),
[2026-12-01](PR_IOM_OBSOLESCENCE_LEDGER_2026-12-01.md) and
[2026-12-08](PR_IOM_OBSOLESCENCE_LEDGER_2026-12-08.md), all left unchanged. This pass worked
through the six leads queued on 2026-12-08:

- transcribe the 2024 PW 10710 component list;
- the sole-source justifications;
- the Yauco 1 and hydro scopes (package 1966);
- the Spiderweb-PR binding;
- AAA equipment records;
- Phase 02 manufacturer identity.

The package in `research/pr_iom_v0_1/` now holds:
- 66 sources;
- 47 candidate component records;
- 28 replacement-status observations;
- three new files: the PW 10710 list, manufacturer candidates and a spatial binding request.

**Still no component is classified as obsolete.**

## Finding

- **The hydro retrofit that included Yauco 1 was denied.** PREPA's December 2025 funding
  report says FEMA denied on appeal, on 15 June 2025, the 15-project hydroelectric turbine
  retrofit ($320,790,000). It gives the reason as "mitigation alignment". A second appeal
  (CDBG/PRDOH) is pending and PREPA is "seeking new funding through DOE". The only named
  reverse-engineering case in the registry, the Yauco 1 turbine, therefore has no approved
  funding.
- **The 2024 component list is now transcribed: 69 lines, $123,716,610.** Fifteen lines link
  to registry records, $56,711,410 or 46% of the list. Each linked line has the same item
  number and description as the December 2024 annex row the record came from. The other 54
  lines were not named as end of life or obsolete in that annex.
- **The boiler feed pump contradiction is resolved.** The February 2024 list says "Boiler Feed
  Pump Horizontal Motor 4500HP", the same as the February 2026 table. The December 2024
  annex's 5,000 HP is the outlier.
- **No public record gives the reason for the two sole-source purchases.** The regulator
  approved the list and its costs on 4 April 2024 without saying how any line is to be
  sourced. The August 2025 joint report is the earliest retrieved that lists the turbine
  section and the Mayagüez control system as sole source, and it gives no reason either. The
  same reports list several Cambalache, San Juan and Mayagüez items as sole source too.
- **Unit-level manufacturers are known for 15 records; component makers for none.** Genera's
  June 2023 inventory names the unit OEM:
  - GE for Costa Sur, Aguirre and San Juan steam units and the Aguirre combined cycle;
  - Alstom for Cambalache;
  - Pratt & Whitney FT8 for Mayagüez.

  These are recorded as candidates, not as each component's maker.

## What is published

| Claim | Source | Page | Tier |
|---|---|---|---|
| PW 10710 Table 2: 69 lines, total $123,716,610.00; line 5 "Boiler Feed Pump Horizontal Motor 4500HP" | Genera, 12 Feb 2024 | 8–11 | T2 |
| The regulator approves the critical-component list and costs; total $123,716,610; nothing on sourcing | PREB Resolution and Order, 4 Apr 2024 | 5–6 | T1 |
| "404-TBD-1 Retrofit projects on hydroelectric turbines (15 Projects)", $320,790,000; "FEMA response on Appeal received June 15, 2025. Project denied due mitigation alignment." | PREPA, 30 Dec 2025 | 5 | T2 |
| "FAAST Caonillas Hydroelectric Power Plant I" (728260), $3,611,152, "Pending FEMA Approval" | PREPA, 30 Dec 2025 | 5 | T2 |
| Aguirre CC 2-3 turbine section and Mayagüez DCS: "Sole Source", "Legal Division" | Joint monthly reports, Aug and Sep 2025 | 27–28; 30 | T2 |
| Unit OEMs: GE, Alstom, Pratt & Whitney (FT8), Siemens/Ansaldo (501FC, San Juan 5 and 6) | Genera inventory, June 2023 | sheet "Summary Totals" | T2 |

## What is not published

- The reason for any sole-source designation.
- The PW 10710 lists for versions 8 and 10. Only their totals and the Version 10 changes are
  public.
- FEMA's appeal decision, and the hydro package's scope for each site.
- Whether the Caonillas 1 project (728260) covers the step-up transformers.
- Any component nameplate, manual or OEM discontinuation notice.
- Any AAA equipment record with make, model, age or condition.

## Contradictions

- **Package identity.** September 2024 calls the hydro package "application package 1966"
  (15 sites, $320.79M). December 2025 calls it "404-TBD-1" (15 projects, $320,790,000). They
  are matched by amount and count only.
- **Status wording.** The December 2025 row still reads "Pending FEMA Approval" while its own
  note says the project was denied on appeal. The note is the later and more specific
  statement, so this ledger follows it.
- **One line does not multiply out.** Line 5 is $477,265 × 8 = $3,818,120, printed as
  $3,818,122. The printed total is consistent with the printed line, so it is kept.

## Confidence

| Statement | Confidence | Basis |
|---|---|---|
| The hydro retrofit including Yauco 1 was denied on appeal | Medium-high | Operator's report to the regulator; FEMA's letter not retrieved; package identity matched by amount and count |
| The 2024 list as transcribed | High | Lines sum exactly to the printed total; the regulator's order repeats the total |
| The 4,500 HP rating is correct | Medium-high | Two independent Genera tables agree; one annex disagrees |
| Sole-source reasons are not public | Medium | Regulator's order and four reports read; later filings not exhausted |
| Unit OEM candidates | High for the unit, none for the component | Operator's inventory; unit level only |

## Records requests drafted, not sent

Both drafts are in Spanish and marked "BORRADOR. No se ha enviado". Sending them is the
requester's decision.

| Draft | To | Asks for |
|---|---|---|
| [`docs/pr_iom/solicitud_aaa_inventario_equipos_v0.1.md`](pr_iom/solicitud_aaa_inventario_equipos_v0.1.md) | AAA | Equipment register with make, model, year and condition; items without manufacturer support; condition assessments |
| [`docs/pr_iom/solicitud_aee_fuente_unica_hidro_v0.1.md`](pr_iom/solicitud_aee_fuente_unica_hidro_v0.1.md) | AEE (PREPA) | Sole-source justifications; PW 10710 versions 8 and 10; the FEMA appeal decision; the hydro scope per site, Yauco 1 in particular |

## Likelihood

These are analyst estimates, not measured base rates.

| Lead | Estimated chance of obtaining it |
|---|---|
| PW 10710 versions 8 and 10 (AEE request, item 2) | 60–75% |
| FEMA appeal decision (AEE request, item 3; or federal FOIA to FEMA) | 55–70% |
| Hydro scope per site, Yauco 1 (AEE request, item 4) | 45–60% |
| Sole-source justifications (AEE request, item 1) | 30–45% |
| AAA equipment register with make and model (AAA request, item 1) | 30–45% |
| AAA condition assessments (AAA request, item 3) | 40–55% |

## Blind spots

- Unit-to-component inference. A unit OEM (for example GE) says nothing about who made a
  pump motor or a control system in that unit.
- The Aguirre combined cycle is "CC 2-3" in Genera's lists and "Stag 1,2" in the inventory.
  Unit OEM candidates for it are matched by plant only.
- Joint reports after September 2025 were read only for February and July 2026. A sole-source
  reason may appear in a report not retrieved.
- The Spiderweb-PR contract change that the binding request needs is proposed separately in
  spiderweb-pr. No facility is bound yet.

## Vector status

Active vector: `PR-IOM-001`. Not exhausted.

- **Phase 00:** the taxonomy is done; the rest is partial.
- **Phase 01:**
  - Step 9 (rehabilitation scopes) is partial: the 2024 list is transcribed, and the hydro
    scopes are blocked by the denial and are not public.
  - Step 10 (manufacturer documentation) is now partial.
- **Phase 02:**
  - Step 11 (manufacturer identity) is now partial, at unit level only.
  - Step 15 is partial.
  - Steps 12–14 are open.
- **Phases 03–05:** open.

Of 66 sources:

| Terminal state | Count |
|---|---|
| Exhausted | 19 |
| Partial | 33 |
| Superseded | 2 |
| Unavailable | 1 |
| Holding nothing on the question | 2 |
| Blocked | 3 |
| Not attempted | 6 |

## Queued

- Send the two drafts. This is the requester's act.
- A Spiderweb-PR binding lane, once facilities have verified identities.
- Component-level manufacturer identification from documents (Phase 02 steps 12–14).
