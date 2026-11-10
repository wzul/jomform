# `e2e-core` — web gate detail

Command (what the table row runs): `cd web && npm run e2e:core`

Edit THIS file for what this gate catches, its spec counts and its history. The
row in [`GATE-INVENTORY.md`](../GATE-INVENTORY.md) is an index entry: it changes
only when the gate is added, removed, renamed or its command changes — that split
is why two gates' edits never meet in one diff (see "Why the detail lives in one
file per gate" there).

## What it catches

every feature end-to-end spec under `web/e2e/` that is neither an `a11y*` spec (the
`a11y` gate) nor a `builder-*` spec (the `e2e-builder` gate) — playwright project
`feature-core`, **309 tests in 59 files**: sales, chat, forms, form settings,
settings/workspaces, products, media, templates, deliveries, activity, login,
session, profile, docs and the cross-page presentation specs.

It runs CONCURRENTLY with `e2e-builder` and `a11y`, each on its own claimed port with
its own `next start` (card `t_ec2aac42`; see `gate-inventory/e2e-builder.md` for the
measurement that motivated the split). The three share the host-wide suite lock for
the GROUP, so one run's three suites overlap while two lane runs still serialise —
the property card `t_d0c0981d` added the lock for.

## The scope map: a `--for-diff` run narrows this gate

A full run of the feature family is the most expensive thing in the preflight
(measured 2026-11-10: 365 tests, 570s, 21% of a ~2,700s release run). A release
therefore runs this gate SCOPED to the diff since the previous release tag:

- `web/e2e/areas.tsv` is the DATA: one row per spec glob, naming the source paths
  whose change makes that spec necessary (`builder-*.spec.ts <-
  web/src/app/builder/**`, `sales-*.spec.ts <- web/src/app/sales/**`, …), with `*`
  rows for areas shared by the whole family.
- `web/scripts/e2e-scope.mjs` is the MATCHER. Narrowing is only ever allowed on a
  POSITIVE attribution. A changed path the map does not claim, a spec with no row, a
  change to `playwright.config.ts` / `web/e2e/*` helpers / the map itself, an empty
  diff, or a decision that selects ZERO specs all widen the run to the WHOLE family.
- the gate PRINTS its decision (`e2e-core: subset — 4/76 specs (matched
  web/src/app/sales/**)`, or `full — 76/76 specs (...)`), so a narrowed run can
  never be read as a full sweep. That is the same discipline as the
  full/scoped/reused labels the rest of the runner uses.
- `PREFLIGHT_E2E=full` forces every spec on any run. That is the on-demand full
  sweep, and it is the only run whose result may be quoted as "the whole suite".

THE BLIND SPOT, NAMED: a narrowed run does not exercise a spec whose area the diff
never touches. That is the trade the scope map makes, it is why the decision line is
printed, and it is why the full sweep is on demand rather than removed. See the PR
body for the bite proof in both directions (a regression in an area the diff claims
reds the scoped run; the same regression in an area it does not claim is caught by
the full run and by nothing else).

## History

**309 tests in 59 files** on the split's tree (2026-11-10), read with
`cd web && ./node_modules/.bin/playwright test --project=feature-core --list`.

The figure before the split was the whole family: **365 tests in 76 files** (the
`e2e` gate's figure, re-measured 2026-11-10 on `origin/main` `7defcceb2` with
`--project=feature-e2e --list`). 56 + 309 = 365 and 17 + 59 = 76: the split moved
no test, it only put half of them on a second server. The `speccounts` gate re-reads
both figures on every run (`scripts/spec-counts.sh`), and `selftest` check 39 proves
every spec belongs to exactly one project.

The family's earlier history (what grew it from 134 to 365 and which card added
each spec) is in this file's predecessor, the `e2e` gate detail; the figures quoted
there are the WHOLE family's, i.e. this half plus `e2e-builder`'s.
