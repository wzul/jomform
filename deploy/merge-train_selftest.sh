#!/usr/bin/env bash
# Bite proof for deploy/merge-train.sh.
#
# Proves all four behaviours on throwaway refs in a local clone (never the real repo,
# never the shared gate record store):
#   A. a clean batch            -> exit 0, candidate tree printed, tree != base
#   B. a batch with one bad ref -> exit 1 and BISECT names THAT ref (attribution works)
#   C. a batch whose refs clash -> exit 3 (conflict = eject, never a silent merge)
#   D. a batch that adds nothing-> exit 0, "identical to $BASE"
#
# And the author-identity guard, on local commits only (no network, no landing):
#   L. a range holding a foreign author -> exit 6, AUTHOR MISMATCH naming that address; the
#      repo identity -> exit 0 with the count it read; an unreadable range -> exit 2.
#   M. --land with a personal/corporate or empty identity -> exit 2 BEFORE the gate is paid
#      for, because a landing may only ever carry a *@users.noreply.github.com identity.
#
# The gate is narrowed to `gofmt` (2 s) because this proves the TRAIN's decision
# logic, not gate coverage. A batch may only LAND on a full green — the script
# refuses `--land --only`.
set -o pipefail
PROG=${0##*/}
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$(git -C "$HERE" rev-parse --show-toplevel)
S=${SELF_TEST_DIR:-$(mktemp -d "${TMPDIR:-/tmp}/merge-train-selftest.XXXXXX")}
CLONE=$S/repo
pass=0; fail=0
ok()   { printf '  ok   %s\n' "$*"; pass=$((pass+1)); }
bad()  { printf '  FAIL %s\n' "$*"; fail=$((fail+1)); }

git clone -q --no-hardlinks "$ROOT" "$CLONE" || { echo "$PROG: clone failed" >&2; exit 1; }
cd "$CLONE" || exit 1
# The identity the train demands, READ FROM THE TRAIN so this file cannot drift from the default
# it is testing — and not a personal address: this file ships with the repo.
IDENTITY=$(sed -n 's/^MERGE_AUTHOR_EMAIL=${MERGE_AUTHOR_EMAIL-\(.*\)}$/\1/p' "$HERE/merge-train.sh")
[ -n "$IDENTITY" ] || {
  echo "$PROG: cannot read the MERGE_AUTHOR_EMAIL default from merge-train.sh" >&2; exit 1; }
git config user.email "$IDENTITY"
git config user.name  "Wan Zulkarnain"
# The gate must not touch the shared record store or the host lock.
export PREFLIGHT_RESULT_DIR=$S/gate PREFLIGHT_LOCK_FILE=$S/gate.lock PREFLIGHT_LOCK_WAIT=60
mkdir -p "$PREFLIGHT_RESULT_DIR"
BASE=$(git rev-parse HEAD)

# --- fixtures -----------------------------------------------------------------
# good: a doc-only change. bad: a .go file gofmt will red. clash: same line as good.
mk() { git checkout -q -B "$1" "$BASE"; }

mk train-good1
printf 'train selftest one %s\n' "$RANDOM" > selftest_good1.txt
git add -A && git commit -q -m "selftest: harmless change one"

mk train-bad
printf 'package version\n\nfunc  Unformatted( )  {   }\n' > api/internal/version/zz_train_selftest.go
git add -A && git commit -q -m "selftest: breaks gofmt"

mk train-good2
printf 'train selftest two %s\n' "$RANDOM" > selftest_good2.txt
git add -A && git commit -q -m "selftest: harmless change two"

mk train-clash
printf 'CONFLICT MARKER A\n' > selftest_clash.txt
git add -A && git commit -q -m "selftest: clash A"

mk train-clash2
git checkout -q -B train-clash2 "$BASE"
printf 'CONFLICT MARKER B\n' > selftest_clash.txt
git add -A && git commit -q -m "selftest: clash B"

run() { local t rc; t=$(mktemp); "$HERE/merge-train.sh" "$@" >"$t" 2>&1; rc=$?; cat "$t"; return $rc; }

echo "== A. clean batch (one ref)"
OUT=$(run --base "$BASE" --only gofmt train-good1); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 0 ] && ok "exit 0 on a clean batch" || bad "expected exit 0, got $RC"
grep -q '^merge-train\.sh: GREEN candidate tree ' <<<"$OUT" && ok "prints GREEN candidate tree" || bad "no GREEN line"
CTREE=$(sed -n 's/^merge-train\.sh: GREEN candidate tree \([0-9a-f]*\).*/\1/p' <<<"$OUT")
[ -n "$CTREE" ] && [ "$CTREE" != "$(git rev-parse "$BASE^{tree}")" ] && ok "candidate tree differs from base" || bad "candidate tree == base"

echo "== B. one bad ref in a batch of three (attribution)"
OUT=$(run --base "$BASE" --only gofmt train-good1 train-bad train-good2); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 1 ] && ok "exit 1 when the batch is red" || bad "expected exit 1, got $RC"
grep -q '^merge-train\.sh: BISECT=train-bad$' <<<"$OUT" && ok "BISECT names train-bad (not the whole batch)" || bad "BISECT did not name train-bad"

echo "== C. conflicting refs"
OUT=$(run --base "$BASE" --only gofmt train-clash train-clash2); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 3 ] && ok "exit 3 on conflict (eject, never silent)" || bad "expected exit 3, got $RC"
grep -q '^merge-train\.sh: CONFLICT train-clash2' <<<"$OUT" && ok "names the conflicting ref" || bad "conflict ref not named"

echo "== D. an empty batch (ref already in base)"
OUT=$(run --base "$BASE" --only gofmt "$BASE"); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 0 ] && ok "exit 0 when the candidate equals base" || bad "expected exit 0, got $RC"
grep -q 'identical to' <<<"$OUT" && ok "says nothing to test" || bad "no 'identical to' line"

echo "== E. --land refuses a narrowed selection"
OUT=$(run --base "$BASE" --only gofmt --land 1:train-good1); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 2 ] && ok "a batch can only land on a FULL green" || bad "expected exit 2, got $RC"
grep -q 'refuses a narrowed selection' <<<"$OUT" && ok "says why" || bad "no refusal message"

echo "== F. --land splits <pr>:<ref> before the build"
OUT=$(run --base "$BASE" --land 1:no-such-ref-anywhere); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 2 ] && ok "exit 2 for an unresolvable ref" || bad "expected exit 2, got $RC"
grep -q 'ref not found: no-such-ref-anywhere$' <<<"$OUT" && ok "the PR prefix was stripped before rev-parse (it would read '1:no-such-...' otherwise)" || bad "pr: prefix not split — the build saw the whole entry"

echo "== G. the batch is gated DIFF-MAPPED by default (not the full inventory)"
# A stub gate records the argv the train would have used, so this asserts the SCOPE
# decision without paying ~72 min for a real full inventory.
STUB="$S/gate-stub.sh"
# heredoc, not printf: a printf FORMAT containing %s silently ate the stub's own %s and
# made every argv assertion below vacuously true (the stub printed an empty line).
cat > "$STUB" <<'STUBEOF'
#!/usr/bin/env bash
printf 'STUB-ARGV: %s\n' "$*"
STUBEOF
chmod +x "$STUB"
OUT=$(TRAIN_GATE_CMD="bash $STUB" run --base "$BASE" train-good1); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 0 ] && ok "exit 0 with a green stub gate" || bad "expected exit 0, got $RC"
grep -q "diff-mapped vs $(git rev-parse "$BASE")" <<<"$OUT" && ok "says it is diff-mapped against the base it lands on" || bad "no diff-mapped line"
grep -q -- "--for-diff $(git rev-parse "$BASE")" <<<"$OUT" && ok "preflight was handed --for-diff <base>" || bad "preflight did not get --for-diff"
grep -q 'NOT full coverage' <<<"$OUT" && ok "the verdict refuses to read as full coverage" || bad "verdict did not disclaim full coverage"

echo "== H. a batch that moves api/ escalates to the FULL inventory"
mk train-api
printf 'package selftest\n' > api/internal/version/zz_train_api_touch.go
git add -A && git commit -q -m "selftest: touches api/"
OUT=$(TRAIN_GATE_CMD="bash $STUB" run --base "$BASE" train-api); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 0 ] && ok "exit 0 when the escalated run is green" || bad "expected exit 0, got $RC"
grep -q 'escalated' <<<"$OUT" && ok "names the escalation and its path" || bad "no escalation line"
grep -q -- '--for-diff' <<<"$OUT" && bad "escalated run still passed --for-diff (blind run)" || ok "escalated run passes no --for-diff (full inventory)"
grep -q 'full inventory' <<<"$OUT" && ok "verdict says full inventory" || bad "verdict did not say full inventory"

echo "== I. --full forces the inventory even when the diff would allow a mapped run"
OUT=$(TRAIN_GATE_CMD="bash $STUB" run --base "$BASE" --full train-good1); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 0 ] && ok "exit 0" || bad "expected exit 0, got $RC"
grep -q -- '--for-diff' <<<"$OUT" && bad "--full still passed --for-diff" || ok "--full passes no --for-diff"

echo "== J. a batch that reds on a BASE that is already red is not attributed to the batch"
# The record store is keyed on the tree, so a recorded RED for the base tree is proof the
# batch did not cause it. Without this guard the prefix bisect names the first ref — a
# rework card for innocent work.
REDSTUB="$S/gate-stub-red.sh"
cat > "$REDSTUB" <<'STUBEOF'
#!/usr/bin/env bash
echo "STUB: this gate is red on purpose"
exit 1
STUBEOF
chmod +x "$REDSTUB"
BASE_TREE=$(git rev-parse "$BASE^{tree}")
python3 - "$PREFLIGHT_RESULT_DIR/$BASE_TREE.json" <<'PY'
import json, sys
json.dump({"format": 1, "tree": sys.argv[1].split("/")[-1][:-5], "passed": 0, "failed": 1,
           "skipped": 0, "gates": {"prunewt": {"status": "fail"}, "gofmt": {"status": "pass"}}},
          open(sys.argv[1], "w"))
PY
OUT=$(TRAIN_GATE_CMD="bash $REDSTUB" run --base "$BASE" train-good1); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 5 ] && ok "exit 5 (base red) rather than 1 (batch red)" || bad "expected exit 5, got $RC"
grep -q 'BASE-RED .*prunewt' <<<"$OUT" && ok "names the base and the gate that was already failing" || bad "base red not named with its gate"
grep -q 'BISECT=' <<<"$OUT" && bad "bisect ran anyway — an innocent ref would be blamed" || ok "no BISECT line: nothing was attributed to the batch"
rm -f "$PREFLIGHT_RESULT_DIR/$BASE_TREE.json"

echo "== K. with no recorded red for the base, a red batch still names its culprit"
OUT=$(TRAIN_GATE_CMD="bash $REDSTUB" run --base "$BASE" train-good1); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 1 ] && ok "exit 1 when the base has no recorded red" || bad "expected exit 1, got $RC"
# A batch of one cannot be narrowed further, so the train names the whole combination.
grep -qE 'BISECT=(train-good1|combination .*train-good1)' <<<"$OUT" \
  && ok "the batch's own ref is named (as the combination when there is nothing to narrow)" \
  || bad "culprit not named"

echo "== L. the author-identity guard BITES on a foreign author"
# The defect this guards: every squash on main was authored by the personal gmail because
# `gh pr merge` lets GitHub author the commit from the MERGING ACCOUNT, so a checkout's git
# config never reaches that path. A green landing must therefore also prove WHO wrote it.
mk train-foreign
printf 'train selftest foreign %s\n' "$RANDOM" > selftest_foreign.txt
git add -A
git -c user.name='Somebody Else' -c user.email='somebody@example.com' \
  commit -q --author='Somebody Else <somebody@example.com>' -m "selftest: foreign author"
OUT=$(run --check-authors "$BASE..train-foreign"); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 6 ] && ok "exit 6 when a commit is not the repo identity" || bad "expected exit 6, got $RC"
grep -q '^merge-train\.sh: AUTHOR MISMATCH' <<<"$OUT" && ok "says AUTHOR MISMATCH" || bad "no AUTHOR MISMATCH line"
grep -q 'somebody@example\.com' <<<"$OUT" && ok "names the foreign address" || bad "foreign address not named"

OUT=$(run --check-authors "$BASE..train-good1"); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 0 ] && ok "exit 0 when every commit is the repo identity" || bad "expected exit 0, got $RC"
grep -q "author identity $IDENTITY on all 1 commit(s)" <<<"$OUT" \
  && ok "names the identity and the count it actually read" || bad "identity/count line missing"
OUT=$(run --check-authors no-such-range-anywhere); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 2 ] && ok "exit 2 rather than certify a range it could not read" || bad "expected exit 2, got $RC"
grep -q 'refusing to certify' <<<"$OUT" && ok "says why" || bad "no refusal message"

echo "== M. --land refuses an identity that is not a GitHub no-reply (before paying for a gate)"
OUT=$(MERGE_AUTHOR_EMAIL=user43@example.com run --land 1:train-good1); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 2 ] && ok "exit 2 for a personal address" || bad "expected exit 2, got $RC"
grep -q "refuses 'user43@example.com'" <<<"$OUT" && ok "names the address it refused" || bad "refused address not named"
grep -q 'must be a \*@users\.noreply\.github\.com identity' <<<"$OUT" && ok "names the rule" || bad "rule not named"
grep -q 'GREEN candidate tree\|landing #' <<<"$OUT" && bad "refused AFTER gating/landing" \
  || ok "refused before any gate or landing happened"
OUT=$(MERGE_AUTHOR_EMAIL= run --land 1:train-good1); RC=$?
printf '%s\n' "$OUT" | sed 's/^/    /'
[ $RC -eq 2 ] && ok "exit 2 for an explicitly empty identity" || bad "expected exit 2, got $RC"
grep -q 'refuses an empty MERGE_AUTHOR_EMAIL' <<<"$OUT" && ok "says why an empty one is refused" || bad "empty-identity refusal not explained"
unset MERGE_AUTHOR_EMAIL

printf '\nmerge-train selftest: %d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ] || exit 1
