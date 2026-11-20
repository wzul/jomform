// THE BUDGET IS SAMPLED WHEN IT APPLIES, NOT ONCE AT SUITE START (card t_acf579fa).
//
// THE DEFECT. `web/e2e/budget.ts` used to read `os.loadavg()[0]` at module import and
// freeze the scale in a constant. `scripts/preflight.sh` runs `a11y` + `e2e-builder`
// + `e2e-core` CONCURRENTLY; at import the two siblings are still booting, load1 read
// 1.8 / 2.95 on 6 CPUs, the scale landed on the floor 1.0, and every budget was
// byte-identical to the pre-change stopwatches precisely during the contention the
// run creates. `e2e-core` red-ed twice that way on PR #1784 — `settings-save-reflects-
// status.spec.ts` (a 5000ms default `toHaveText`) and then `chat-stream.spec.ts` (a
// 20000ms poll) — both runs printing `scale=1`.
//
// WHAT THIS FILE PINS, and why each half is needed:
//
//   1. TWO `budget()` CALLS IN ONE PROCESS SEE TWO DIFFERENT HOSTS. That is the whole
//      defect: a value frozen at import returns the first number for both calls, and
//      an assertion written against a constant cannot fail this test while passing
//      the bug.
//   2. THE BROWSER GROUP'S OWN WORKER COUNT SEEDS THE SCALE. `loadavg` is a one-minute
//      average, so it cannot report load the group has not created yet; the group
//      knows how many playwright workers it is about to start, and that number is a
//      floor on the load it will impose.
//   3. THE FLOOR, THE CEILING AND `E2E_LOAD_SCALE` still behave as documented — the
//      card forbids "raise the base numbers", so the derivation must stay a function
//      of the host and the run, never a bigger constant.
//
// The sampler seam exists so this file can change "the host" between calls without a
// second machine: `setLoadSamplerForTest` is the only way in, and it is restored in
// `afterEach`.
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  budget,
  budgetLine,
  deriveScale,
  expectTimeoutMs,
  setLoadSamplerForTest,
  testTimeoutMs,
} from "../../e2e/budget.ts";

const SAVED = {
  scale: process.env.E2E_LOAD_SCALE,
  group: process.env.E2E_GROUP_WORKERS,
};

test.beforeEach(() => {
  delete process.env.E2E_LOAD_SCALE;
  delete process.env.E2E_GROUP_WORKERS;
  setLoadSamplerForTest(null);
});

test.afterEach(() => {
  if (SAVED.scale === undefined) delete process.env.E2E_LOAD_SCALE;
  else process.env.E2E_LOAD_SCALE = SAVED.scale;
  if (SAVED.group === undefined) delete process.env.E2E_GROUP_WORKERS;
  else process.env.E2E_GROUP_WORKERS = SAVED.group;
  setLoadSamplerForTest(null);
});

test("a budget is measured at the point of use, not frozen when the module is imported", () => {
  // The gate's first seconds: the siblings have not ramped, the host looks idle.
  setLoadSamplerForTest(() => ({ load1: 0.6, ncpu: 6 }));
  assert.equal(
    budget(5_000),
    5_000,
    "on an IDLE host the budgets must be exactly the pre-change ones — the floor is what keeps this change from weakening anything on a quiet machine",
  );

  // The same process, later in the same suite: three gate suites and three `next
  // start` servers are up and load1 reads 30 on 6 CPUs. This second call is the one
  // the old module could not make — it returned 5000 here and the arm red-ed.
  setLoadSamplerForTest(() => ({ load1: 30, ncpu: 6 }));
  assert.equal(
    budget(5_000),
    25_000,
    "the SECOND budget() call must be judged by the host as it is now; a scale frozen at import returns 5000 forever, which is exactly the `scale=1` red on PR #1784",
  );
  assert.equal(
    expectTimeoutMs(),
    25_000,
    "expectTimeoutMs() is a function for that reason: as a constant it carried the import-time scale into every assertion that used it",
  );
  assert.equal(testTimeoutMs(), 600_000, "and the per-test budget is sampled the same way");
});

test("the browser group's own concurrency seeds the scale before loadavg can report it", () => {
  process.env.E2E_GROUP_WORKERS = "9"; // 3 (a11y) + 2 (builder) + 4 (core)
  setLoadSamplerForTest(() => ({ load1: 1.8, ncpu: 6 })); // 0.3 -> floor without the seed

  const d = deriveScale({ load1: 1.8, ncpu: 6, groupWorkers: "9" });
  assert.equal(d.from, "group-workers", "the binding input must be named, or a red cannot be attributed");
  assert.equal(d.scale, 1.5, "9 workers on 6 CPUs is 1.5x the machine, whether or not loadavg has noticed");

  assert.equal(budget(5_000), 7_500, "the assertion budget the gate starts with carries the group's own concurrency");
  assert.equal(budget(350), 525, "and so do the arm-local windows (chat-stream's frame cadence)");
  assert.equal(budget(120_000), 180_000, "and the per-test budget playwright reads once, at config load");
});

test("a loaded host is never talked DOWN by a small group, and a big one is never talked UP by a quiet host", () => {
  // loadavg says 5x, the group is small: the load wins.
  const loaded = deriveScale({ load1: 30, ncpu: 6, groupWorkers: "2" });
  assert.deepEqual(loaded, { scale: 5, from: "loadavg" });

  // The group is larger than the current load: the group wins.
  const ramping = deriveScale({ load1: 1.8, ncpu: 6, groupWorkers: "9" });
  assert.deepEqual(ramping, { scale: 1.5, from: "group-workers" });

  // Neither can exceed the ceiling, and neither can drop below the floor.
  assert.equal(deriveScale({ load1: 600, ncpu: 6 }).scale, 8, "a wedged host must not manufacture an hour-long budget");
  assert.equal(deriveScale({ load1: 0, ncpu: 6 }).scale, 1, "an idle host must keep the budgets it always had");
});

test("E2E_LOAD_SCALE still overrides both inputs, and a nonsense value falls back to the measurement", () => {
  assert.deepEqual(deriveScale({ load1: 30, ncpu: 6, override: "4" }), { scale: 4, from: "E2E_LOAD_SCALE" });
  assert.deepEqual(deriveScale({ load1: 1, ncpu: 6, groupWorkers: "9", override: "12" }), { scale: 8, from: "E2E_LOAD_SCALE" });
  assert.deepEqual(deriveScale({ load1: 30, ncpu: 6, override: "0.2" }), { scale: 1, from: "E2E_LOAD_SCALE" });

  // Not numbers, zero, negative: the measurement decides, exactly as documented.
  for (const bad of ["abc", "0", "-3", ""]) {
    assert.deepEqual(
      deriveScale({ load1: 18, ncpu: 6, override: bad }),
      { scale: 3, from: "loadavg" },
      `E2E_LOAD_SCALE=${JSON.stringify(bad)} must not be read as a scale`,
    );
  }
});

test("the printed line names the seed, its source and the group it came from", () => {
  process.env.E2E_GROUP_WORKERS = "9";
  setLoadSamplerForTest(() => ({ load1: 1.8, ncpu: 6 }));
  assert.equal(
    budgetLine(),
    "[e2e-budget] cpu=6 load1=1.8 scale=1.5 (group-workers) expect=7500ms test=180000ms group=9",
    "a red must say which number judged it, and whether that number came from the host or from the group",
  );

  // A standalone suite declares no group; the line says so rather than inventing one.
  delete process.env.E2E_GROUP_WORKERS;
  setLoadSamplerForTest(() => ({ load1: 0, ncpu: 6 }));
  assert.equal(
    budgetLine(),
    "[e2e-budget] cpu=6 load1=0 scale=1 (loadavg) expect=5000ms test=120000ms group=0",
  );
});
