// A BUDGET DERIVED FROM THE HOST'S MEASURED LOAD, sampled WHEN IT APPLIES, not once
// at suite start (cards t_7d74e128, t_acf579fa).
//
// THE DEFECT THIS REPLACES, MEASURED. `e2e-core` went RED twice on ONE tree that
// differed from a whole-inventory-green base by a single Markdown file, and a
// DIFFERENT arm failed in each run:
//
//   * `affiliate-row.spec.ts:342` "affiliate row is usable: zh @ 1024px" —
//     `Test timeout of 60000ms exceeded`, while the SAME arm takes 40-51s on the
//     same gate when the host is otherwise healthy (the sibling arms' timings in
//     that run's own log);
//   * `chat-ux.spec.ts:176` — `getByRole('button', { name: 'Stop' })`
//     `toBeVisible` failed at `Timeout: 5000ms`; the button only exists during a
//     1500ms stubbed in-flight window, another fixed number that shrinks in real
//     terms when the page is starved;
//   * `feedback-notify-marker.spec.ts:531` (the CONTROL arm's `openThread`) — the
//     thread row `toBeVisible` failed at `Timeout: 5000ms`;
//   * `chat-stream.spec.ts:531` — the 24-fragment answer's frame schedule (~8.3s of
//     wall clock) ran out before the reader reached the scroll-up step, so
//     "no further fragment reached the transcript" was true of a page that never
//     got the chance to show one;
//   * `stale-workspace-slug.spec.ts:241` — `page.waitForTimeout(2000)` was a bet
//     that hydration plus the first scoped fetch finish inside 2s. It lost:
//     `Error: / never sent workspace=ws-gone, so this run reproduced nothing: []`.
//
// Every one of those numbers measures the HOST, not the product. The `a11y` project
// already documents the same lesson with `A11Y_TEST_TIMEOUT` in
// `web/playwright.config.ts`; this module is that rule for the feature family, and
// for the arm-local windows (an in-flight stub, a stream's frame cadence) that a
// project-wide timeout cannot reach.
//
// WHAT IT MEASURES. `os.loadavg()[0]` is the kernel's own count of runnable threads
// over the last minute; divided by the CPU count it is "how many times over this
// machine is committed". On this 6-core host the merge train measures 20-50, i.e.
// 3-8x. The scale is:
//
//   * FLOORED at 1.0, so an IDLE host keeps exactly the budgets it had before —
//     this changes nothing on a quiet machine, it only stops a loaded one from
//     reporting host starvation as a product defect;
//   * CEILINGED at 8.0, so a wedged host cannot manufacture an hour-long budget and
//     turn a genuinely hung page into a slow pass.
//
// WHEN IT MEASURES — THE BUG THE FIRST VERSION HAD (card t_acf579fa). This module
// used to read `os.loadavg()[0]` ONCE, at import, and freeze the result in a module
// constant. `scripts/preflight.sh` runs `a11y` + `e2e-builder` + `e2e-core`
// CONCURRENTLY (9 playwright workers and 3 `next start` servers on 6 cores), and at
// import time those siblings are still booting: load1 read 1.8 / 2.95, i.e.
// scale=1, so every budget was BYTE-IDENTICAL to pre-change precisely during the
// contention the run itself creates. Two gate runs on the PR died that way, on two
// different arms, both printing `scale=1`. A one-minute average also cannot see load
// that started 10 seconds ago, so "read it at import" can never be right here.
//
// It now measures at the point of use, and takes the WORSE of two readings:
//
//   1. `load1 / ncpu` sampled on EVERY `budget()` call (cached for 1s, because the
//      kernel only recomputes load1 every 5s) — so an arm that runs 8 minutes into a
//      starved suite is judged by the load it actually ran under;
//   2. `E2E_GROUP_WORKERS / ncpu`, exported by `scripts/preflight.sh`'s browser
//      group as the sum of the selected suites' playwright workers — the load this
//      run is ABOUT TO create, which loadavg cannot report until it has already
//      been starving the page for a minute.
//
// `E2E_LOAD_SCALE=<n>` overrides both, for a deterministic rerun or for a lane that
// knows the CPU quota it was given. Whatever it decides is PRINTED once per run
// (`budgetLine`, called from `playwright.config.ts`) so a red can be read against
// the budget it was judged with — a timeout nobody can attribute is the thing these
// cards exist to remove.
import os from "node:os";

/** Below this the host is not loaded and the original budgets stand. */
const FLOOR = 1;
/** Above this the measurement says more about the host than about the suite. */
const CEILING = 8;
/** How long one loadavg reading is reused. The kernel updates load1 every 5s. */
const SAMPLE_TTL_MS = 1_000;

export type ScaleSource = "E2E_LOAD_SCALE" | "group-workers" | "loadavg";

export interface ScaleInputs {
  /** The kernel's 1-minute load average. */
  load1: number;
  /** CPUs this host presents to the run. */
  ncpu: number;
  /** Raw `E2E_LOAD_SCALE`, when a lane pinned one. */
  override?: string;
  /** Raw `E2E_GROUP_WORKERS`, when preflight's browser group set one. */
  groupWorkers?: string;
}

export interface ScaleReading {
  scale: number;
  from: ScaleSource;
  load1: number;
  ncpu: number;
  /** The group's worker count, 0 when no group declared one. */
  groupWorkers: number;
}

function positive(raw: string | undefined): number | null {
  const n = Number.parseFloat(raw ?? "");
  return Number.isFinite(n) && n > 0 ? n : null;
}

function clamp(n: number): number {
  return Math.min(CEILING, Math.max(FLOOR, n));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * The whole derivation, pure: given what the host reports and what the run declared,
 * the number every `budget()` multiplies by. Exported so the unit test can drive the
 * table (`web/src/lib/e2eBudget.test.ts`) without a real load average.
 */
export function deriveScale(i: ScaleInputs): { scale: number; from: ScaleSource } {
  const override = positive(i.override);
  if (override !== null) return { scale: clamp(override), from: "E2E_LOAD_SCALE" };
  const ncpu = i.ncpu > 0 ? i.ncpu : 1;
  const fromLoad = (Number.isFinite(i.load1) ? i.load1 : 0) / ncpu;
  const workers = positive(i.groupWorkers);
  const fromGroup = workers === null ? 0 : workers / ncpu;
  return { scale: clamp(Math.max(fromLoad, fromGroup)), from: fromGroup > fromLoad ? "group-workers" : "loadavg" };
}

type Sample = { load1: number; ncpu: number };

function readOs(): Sample {
  const ncpu = os.cpus().length;
  return { load1: os.loadavg()[0], ncpu: ncpu > 0 ? ncpu : 1 };
}

/**
 * TEST SEAM ONLY. Replaces the OS reading, with the cache disabled, so a unit test
 * can change the host between two `budget()` calls and prove the value is re-read
 * at the point of use. `null` restores the real sampler.
 */
let customSampler: (() => Sample) | null = null;
let cached: { at: number; sample: Sample } | null = null;

export function setLoadSamplerForTest(fn: (() => Sample) | null): void {
  customSampler = fn;
  cached = null;
}

function sample(): Sample {
  if (customSampler) return customSampler();
  const now = Date.now();
  if (cached && now - cached.at < SAMPLE_TTL_MS) return cached.sample;
  const s = readOs();
  cached = { at: now, sample: s };
  return s;
}

/** What this run's budgets are derived from, RIGHT NOW. */
export function reading(): ScaleReading {
  const s = sample();
  const override = process.env.E2E_LOAD_SCALE;
  const groupWorkers = process.env.E2E_GROUP_WORKERS;
  const { scale, from } = deriveScale({ load1: s.load1, ncpu: s.ncpu, override, groupWorkers });
  return { scale, from, load1: s.load1, ncpu: s.ncpu, groupWorkers: positive(groupWorkers) ?? 0 };
}

/** The scale this host is committing at, sampled now. */
export function loadScale(): number {
  return reading().scale;
}

/** `baseMs` scaled by the load measured AT THIS CALL. The budget, not a target. */
export function budget(baseMs: number): number {
  return Math.round(baseMs * loadScale());
}

/**
 * The default budget for one `expect(...)` assertion (Playwright's own default is
 * 5000ms, which is what the 5s reds above were judged with). A FUNCTION, not a
 * constant: a constant is read once, and that is the defect this card fixes.
 */
export function expectTimeoutMs(): number {
  return budget(5_000);
}

/**
 * The per-test budget for a `feature-*` arm. The slowest feature arm measured
 * 50.9s on the LOADED run that red-ed (`affiliate-row.spec.ts` zh @ 1024px is 40-51s
 * of honest work), and the 60s global timeout was 18% of headroom above that — which
 * is why it blew. 120s is 2.4x the slowest measured arm on an idle host, scaled by
 * the run's load, which is the same shape as the a11y project's 240s.
 */
export function testTimeoutMs(): number {
  return budget(120_000);
}

/** One line for the gate log: the budget a red in THIS run was seeded with. */
export function budgetLine(): string {
  const r = reading();
  return (
    `[e2e-budget] cpu=${r.ncpu} load1=${round2(r.load1)} scale=${round2(r.scale)} (${r.from}) ` +
    `expect=${Math.round(5_000 * r.scale)}ms test=${Math.round(120_000 * r.scale)}ms ` +
    `group=${r.groupWorkers}`
  );
}
