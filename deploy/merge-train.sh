#!/usr/bin/env bash
# merge-train — gate a BATCH once, on the exact tree that will land on main.
#
# Why this exists: a gate run costs ~27 host-minutes (median 1638 s across 1,305
# recorded runs in 30 days = 634 host-hours/month). Today every card pays that for
# its own branch, and no run ever sees the COMBINATION of branches that main ships.
# The train pays it once per group, on the merged candidate — so the run sees the
# combination, not just the parts.
#
# SCOPE: the batch is gated DIFF-MAPPED by default (`--for-diff <base>`), because the
# full inventory measures ~72 min for a one-PR batch while a diff-mapped run of the
# same batch measures ~5–25 min — and the FULL inventory is owed once per RELEASE
# (AGENTS.md), where build-and-ship.sh runs it on the shipping bytes. A batch that
# touches a path where a scoped run would be blind is escalated to FULL automatically:
# api/, payments, migrations, auth/session, deploy/ and the image build inputs.
#
# Usage:
#   deploy/merge-train.sh --base origin/main <ref>...            # gate the batch (diff-mapped)
#   deploy/merge-train.sh --base origin/main --full <ref>...     # force the FULL inventory
#   deploy/merge-train.sh --base origin/main --only gofmt web <ref>...   # fast, selftest only
#   deploy/merge-train.sh --base origin/main --land <pr>:<ref>...        # land, then prove the tree
#
#   --base <ref>     base to merge onto (default: origin/main)
#   --full           run the whole inventory even when the diff would allow a mapped run
#   --only <gates>   forward a narrowed selection to preflight (SELFTEST ONLY — never a merge)
#   --land           after green, merge each PR with `gh pr merge --squash --author-email` in
#                    order, then assert origin/main's tree equals the tested candidate tree AND
#                    that every landed commit carries $MERGE_AUTHOR_EMAIL
#   --keep           leave the candidate worktree behind for inspection
#   --bisect-mode    linear (default) | none
#   --check-authors <range>
#                    only assert the author identity of <range> (no gate; the selftest seam)
#
# Exit: 0 green, 1 red (a culprit ref is named), 2 usage, 3 conflict,
#       4 main moved under us / landed tree != tested tree,
#       5 the BASE was already red — nothing was attributed to this batch,
#       6 a landed commit is authored by something other than $MERGE_AUTHOR_EMAIL
set -o pipefail

PROG=${0##*/}
die() { printf '%s: %s\n' "$PROG" "$*" >&2; exit 2; }
say() { printf '%s\n' "$PROG: $*"; }

# ---------------------------------------------------------------- author identity
# The repo rule: the private repo seeds a public OSS repo, so the PERSONAL address must never
# enter a commit. A checkout's git config CANNOT deliver that on this path — `gh pr merge` has
# GitHub create the squash commit, and GitHub authors it from the MERGING ACCOUNT. That is why
# every squash on main carried the personal gmail while its committer read
# `GitHub <noreply@github.com>`. `--author-email` is the supported seam (GraphQL
# MergePullRequestInput.authorEmail), and --land verifies it took effect instead of trusting it.
#
# The address must be the ID-PREFIXED form, and that is not a style choice. Measured 2026-11-04
# against the merge API on a throwaway repo: `user63@example.com` — the legacy form
# this repo's git config uses, and one GitHub does accept on a PUSHED commit — is REFUSED here
# with `GraphQL: Invalid email address (mergePullRequest)`, while
# `user4@example.com` (the account id `gh api user` reports) lands the
# squash as `A:Wan Zulkarnain <user4@example.com> C:GitHub <noreply@github.com>`.
# So `git config user.email` (legacy, for commits a checkout authors) and this variable (the ID
# form, for commits GitHub authors) are deliberately two spellings of the same identity.
#
# `${VAR-default}` and not `${VAR:-default}`: an EXPLICITLY empty value is a mistake worth
# refusing below, not a silent fall back to the default.
MERGE_AUTHOR_EMAIL=${MERGE_AUTHOR_EMAIL-user4@example.com}

# Authors in a range that are NOT $MERGE_AUTHOR_EMAIL, one per line.
foreign_authors() {   # $1 = rev range
  git log --format='%ae' "$1" 2>/dev/null | sort -u | grep -v -x -F -- "$MERGE_AUTHOR_EMAIL"
}

# Certify that every commit in the range carries the repo identity.
# 0 clean; 2 when the range cannot be read (never certify what was not read);
# 6 when a foreign author is present.
assert_merge_authors() {   # $1 = rev range
  local n bad
  if ! n=$(git rev-list --count "$1" 2>/dev/null); then
    say "cannot read '$1' — refusing to certify an author identity it never read"
    return 2
  fi
  bad=$(foreign_authors "$1") || bad=""
  if [ -n "$bad" ]; then
    say "AUTHOR MISMATCH in '$1': $(printf '%s ' "$bad" | tr '\n' ' ')— want $MERGE_AUTHOR_EMAIL"
    say "the merge landed, but not under the repo identity; fix the merge path before the next one"
    return 6
  fi
  say "author identity $MERGE_AUTHOR_EMAIL on all $n commit(s) of '$1'"
  return 0
}

BASE=origin/main
ONLY=""
FULL=0
LAND=0
KEEP=0
CHECK_AUTHORS=""
BISECT_MODE=linear
REFS=()

while [ $# -gt 0 ]; do
  case "$1" in
    --base)        BASE=${2:?--base needs a ref}; shift 2 ;;
    --only)        ONLY=$2; shift 2 ;;
    --full)        FULL=1; shift ;;
    --land)        LAND=1; shift ;;
    --keep)        KEEP=1; shift ;;
    --bisect-mode) BISECT_MODE=${2:?}; shift 2 ;;
    --check-authors) CHECK_AUTHORS=${2:?--check-authors needs a rev range}; shift 2 ;;
    -h|--help)     sed -n '2,41p' "$0"; exit 0 ;;
    --)            shift; REFS+=("$@"); break ;;
    -*)            die "unknown flag: $1" ;;
    *)             REFS+=("$1"); shift ;;
  esac
done

# Identity-only mode: assert a range's authors and exit — no refs, no candidate, no gate.
# This is the seam the selftest drives, so the guard is proven to bite rather than trusted.
if [ -n "$CHECK_AUTHORS" ]; then
  ROOT=$(git rev-parse --show-toplevel) || die "not in a git repo"
  cd "$ROOT" || die "cannot cd $ROOT"
  assert_merge_authors "$CHECK_AUTHORS"
  exit $?
fi

# `--land` takes `<pr>:<ref>` per entry, and the SAME argv must also build the candidate.
# Split them once here: the build uses the ref, the landing uses the PR number. (Without
# this, `--land 1545:pr1545` could gate nothing — `git rev-parse 1545:pr1545` does not
# resolve a refname, so the only working spelling was a ref-only batch that never landed.)
PRS=()
_split=()
for _e in "${REFS[@]}"; do
  case "$_e" in
    [0-9]*:*) PRS+=("${_e%%:*}"); _split+=("${_e#*:}") ;;
    *)        PRS+=("");           _split+=("$_e") ;;
  esac
done
REFS=("${_split[@]}")

[ ${#REFS[@]} -gt 0 ] || die "no refs given (nothing to test)"
[ "$LAND" = 1 ] && [ -n "$ONLY" ] && \
  die "--land refuses a narrowed selection: --only exists for self-tests, never for a landing"
[ "$LAND" = 1 ] && [ -z "$MERGE_AUTHOR_EMAIL" ] && \
  die "--land refuses an empty MERGE_AUTHOR_EMAIL: landing under an unknown identity is the bug"
# The repo rule, in code: a landing may only carry a GitHub no-reply identity. A personal or
# corporate address here would put it on main AND in the public mirror — the defect this seam
# exists to prevent. (The API rejects a spelling it does not accept; this rejects a CLASS of
# address we must never land at all, and does it before the gate is paid for.)
case "$MERGE_AUTHOR_EMAIL" in
  *@users.noreply.github.com) ;;
  *) die "--land refuses '$MERGE_AUTHOR_EMAIL': the merge author must be a *@users.noreply.github.com identity" ;;
esac

# The repo root is the one that owns this script's tree.
ROOT=$(git rev-parse --show-toplevel) || die "not in a git repo"
cd "$ROOT" || die "cannot cd $ROOT"

git rev-parse --verify --quiet "$BASE" >/dev/null || die "base ref not found: $BASE"
BASE_SHA=$(git rev-parse "$BASE")
BASE_TREE=$(git rev-parse "$BASE^{tree}")

# Wan's standing rule: no stage may draw more than 300% CPU (3 of the 6 cores), so half
# the host stays free for other apps. Same knob name the release script uses.
# systemd's CPUQuota counts CORES; `nice` would not help (it changes who runs, not how
# many threads stay runnable, so the load average is untouched).
TRAIN_CPU_QUOTA="${TRAIN_CPU_QUOTA:-300%}"
LAUNCH=()
if [ -n "$TRAIN_CPU_QUOTA" ]; then
  if command -v systemd-run >/dev/null 2>&1; then
    LAUNCH=(systemd-run --scope -q -p "CPUQuota=$TRAIN_CPU_QUOTA")
  else
    say "WARNING: systemd-run not found — the train gates UNCAPPED"
  fi
fi

WORK=$(mktemp -d "${TMPDIR:-/tmp}/merge-train.XXXXXX") || die "mktemp failed"
CAND="$WORK/candidate"
cleanup() {
  if [ "$KEEP" = 1 ]; then
    say "candidate kept at $CAND (last gated tree ${CAND_TREE:-none}; bisect may have rebuilt it)"
  else
    git worktree remove --force "$CAND" >/dev/null 2>&1
    rm -rf "$WORK"
  fi
}
trap cleanup EXIT

# ---------------------------------------------------------------- gate runner
# The `web` gate refuses to pretend it built anything without node_modules (it reds
# with "next is missing" rather than exiting 0 having built nothing). A fresh candidate
# worktree has none, so seed it before gating. `npm ci` per candidate is deliberate:
# hardlinking from another worktree would share `node_modules/.cache` between two
# concurrent builds, which is exactly the kind of shared mutable state that produces
# FALSE gate results.
seed_web_modules() {
  [ -x "$CAND/web/node_modules/.bin/next" ] && return 0
  # Bisect rebuilds the candidate per prefix; keep ONE copy for the whole train run so
  # each rebuild costs a local copy (~20 s) instead of another `npm ci` (~81 s).
  if [ -x "$WORK/web_modules/.bin/next" ]; then
    say "seeding web/node_modules from the train cache"
    cp -a "$WORK/web_modules" "$CAND/web/node_modules" && return 0
  fi
  local tpl=${TRAIN_NODE_MODULES:-}
  if [ -n "$tpl" ] && [ -x "$tpl/.bin/next" ]; then
    say "seeding web/node_modules from $tpl (copy)"
    cp -a "$tpl" "$CAND/web/node_modules" && return 0
  fi
  say "seeding web/node_modules (npm ci, ~81s)"
  ( cd "$CAND/web" && "${LAUNCH[@]}" npm ci --no-audit --no-fund ) >"$WORK/npm.log" 2>&1 \
    || { tail -3 "$WORK/npm.log" | sed 's/^/    | /'; return 1; }
  [ -x "$CAND/web/node_modules/.bin/next" ] || return 1
  cp -a "$CAND/web/node_modules" "$WORK/web_modules" 2>/dev/null || true
  return 0
}

# Only the web-side gates read `web/node_modules` (the shell suites, next build, the specs).
# A narrowed run that selects none of them must not pay ~81 s of `npm ci` for nothing — that
# is the difference between a 40 s self-test and a 5 min one.
needs_seed=1
if [ -n "$ONLY" ]; then
  needs_seed=0
  for _g in $ONLY; do
    case "$_g" in
      web|webimage|selftest|e2e|a11y|lint|speccounts|design) needs_seed=1 ;;
    esac
  done
fi
# A stub gate (self-test hook) reads no node_modules, so seeding would be pure cost.
[ -n "${TRAIN_GATE_CMD:-}" ] && needs_seed=0

# One gate invocation, on the candidate worktree, exactly as a release would run it.
gate_candidate() {   # -> 0 green, 1 red
  if [ "$needs_seed" = 1 ]; then
    seed_web_modules || { say "cannot seed web/node_modules — refusing to gate"; return 1; }
  fi
  local args=()
  if [ -n "$ONLY" ]; then
    args=(--only "$ONLY")
  elif [ "$MODE" = scoped ]; then
    # The batch is gated against the base it will land on: preflight maps the changed
    # paths to the gates that can see them, and names the ones it did not run.
    args=(--for-diff "$BASE_SHA")
  fi
  # The same overridable durable default every other site names (preflight.sh emits this
  # exact advice, and its self-test reds on a durable site that quotes a different path).
  local env_file="${TEST_ENV_FILE:-${JOMFORM_ENV:-$HOME/.config/jomform/test-env.sh}}"
  if [ -f "$env_file" ]; then
    # shellcheck disable=SC1090
    set -a; . "$env_file"; set +a
  fi
  local cmd=(./scripts/preflight.sh)
  # Self-test hook: prove WHICH argv the train would run without paying for a real gate.
  [ -n "${TRAIN_GATE_CMD:-}" ] && read -r -a cmd <<<"$TRAIN_GATE_CMD"
  ( cd "$CAND" && "${LAUNCH[@]}" "${cmd[@]}" "${args[@]}" ) >"$WORK/gate.log" 2>&1
  local rc=$?
  tail -3 "$WORK/gate.log" | sed 's/^/    | /'
  return $(( rc == 0 ? 0 : 1 ))
}

# Is the BASE itself already red? The record store is keyed on the tree, so a batch that
# reds on a gate main already fails would otherwise be attributed to the first ref in it —
# a false BISECT and a rework card for work that is innocent. Absence of a record proves
# nothing (a scoped run skips gates), so only a RECORDED RED blocks bisection.
base_is_red() {   # -> 0 and prints the failing gates when the store already says BASE is red
  local dir=${PREFLIGHT_RESULT_DIR:-/var/lib/jomform/gate}
  local f="$dir/$BASE_TREE.json"
  [ -f "$f" ] || return 1
  python3 - "$f" <<'PY'
import json, sys
try:
    d = json.load(open(sys.argv[1]))
except Exception:
    sys.exit(1)
if int(d.get("failed") or 0) > 0:
    bad = sorted(k for k, v in (d.get("gates") or {}).items()
                 if str((v or {}).get("status")) != "pass")
    print(" ".join(bad) or "unknown")
    sys.exit(0)
sys.exit(1)
PY
}

# ------------------------------------------------------------------- build it
# Rebuild a candidate holding the first $1 refs. Squash-per-ref mirrors what
# `gh pr merge --squash` produces, so the tested tree is the tree that lands.
build_candidate() {   # $1 = count, rest ignored -> 0 ok, 3 conflict
  local n=$1 i
  git worktree remove --force "$CAND" >/dev/null 2>&1
  git worktree add -q --detach "$CAND" "$BASE_SHA" || die "cannot create candidate worktree"
  for (( i = 0; i < n; i++ )); do
    local ref=${REFS[$i]}
    local sha
    sha=$(git rev-parse --verify --quiet "$ref") || die "ref not found: $ref"
    if ! git -C "$CAND" merge --squash "$sha" >"$WORK/merge.log" 2>&1; then
      say "CONFLICT $ref"
      grep -E '^CONFLICT|^error:|both modified' "$WORK/merge.log" | head -5 | sed 's/^/    | /'
      return 3
    fi
    if git -C "$CAND" diff --cached --quiet; then
      say "empty $ref (already in $BASE) — skipped"
      continue
    fi
    git -C "$CAND" commit -q -m "train: $ref" -m "batched by deploy/merge-train.sh on $BASE_SHA"
  done
  return 0
}

say "base $BASE ($BASE_SHA), ${#REFS[@]} ref(s): ${REFS[*]}"
build_candidate ${#REFS[@]} || exit 3

CAND_TREE=$(git -C "$CAND" rev-parse HEAD^{tree})
say "candidate tree $CAND_TREE"
if [ "$CAND_TREE" = "$BASE_TREE" ]; then
  say "candidate is identical to $BASE — nothing to test"
  exit 0
fi

# ------------------------------------------------------------------- decide scope
# The FULL inventory is owed once per RELEASE (AGENTS.md), not once per merge: a
# diff-mapped run of a batch measures ~5–25 min against ~72 min for the full one, and
# the release gate still runs the full inventory on the bytes that ship. But a mapped
# run is only honest where a mapping exists, so a batch that moves a path whose blast
# radius reaches past its own files escalates to FULL. Fail safe, not fail fast.
ESCALATE_RE='^(api/|deploy/|Dockerfile)|migrat|payment|chip|billing|settle|refund|auth|session|oauth|passkey|totp|2fa|credential'
ESCALATED=""
MODE=full
WHY="--full (forced)"
if [ -n "$ONLY" ]; then
  MODE=narrowed; WHY="[$ONLY] (selftest)"
elif [ "$FULL" = 0 ]; then
  ESCALATED=$(git -C "$CAND" diff --name-only "$BASE_SHA" HEAD | grep -Ei "$ESCALATE_RE" | head -5)
  if [ -n "$ESCALATED" ]; then
    MODE=full; WHY="escalated (${ESCALATED//$'\n'/ })"
  else
    MODE=scoped; WHY="diff-mapped vs $BASE_SHA"
  fi
fi

say "gate: $WHY $([ ${#LAUNCH[@]} -gt 0 ] && echo "under CPUQuota=$TRAIN_CPU_QUOTA" || echo 'UNCAPPED')"
if gate_candidate; then
  if [ "$MODE" = full ]; then
    say "GREEN candidate tree $CAND_TREE (full inventory)"
  else
    say "GREEN candidate tree $CAND_TREE ($MODE — NOT full coverage; the RELEASE owes the full inventory)"
  fi
else
  say "RED on the batch"
  # Before blaming a ref, make sure the base it was merged onto was not already red. A
  # skipped gate is not a passing gate, but neither is an innocent ref a culprit.
  if _base_fails=$(base_is_red); then
    say "BASE-RED base tree $BASE_TREE was already red (${_base_fails}) before this batch"
    say "  refusing to bisect: prefix attribution would name an innocent ref"
    say "  fix the base (file a jf-dev card for ${_base_fails}) and re-run the train"
    exit 5
  fi
  if [ "$BISECT_MODE" = none ]; then exit 1; fi
  # Prefix bisect: smallest prefix that reds names the culprit (refs are in queue order).
  local_bad=""
  for (( k = 1; k < ${#REFS[@]}; k++ )); do
    say "bisect: testing first $k ref(s)"
    build_candidate $k || { say "bisect: prefix $k conflicted — cannot attribute"; exit 1; }
    if ! gate_candidate; then
      local_bad=${REFS[$((k-1))]}
      break
    fi
  done
  if [ -z "$local_bad" ]; then
    local_bad=${REFS[$(( ${#REFS[@]} - 1 ))]}
    say "every prefix is green on its own — the breakage needs the COMBINATION"
    say "BISECT=combination (eject any one of: ${REFS[*]})"
  else
    say "BISECT=$local_bad"
  fi
  exit 1
fi

# --------------------------------------------------------------------- landing
if [ "$LAND" = 1 ]; then
  [ -n "$ONLY" ] && die "--land refuses a narrowed selection: --only exists for self-tests, never for a landing"
  cur=$(git ls-remote origin main | awk '{print $1}')
  [ "$cur" = "$BASE_SHA" ] || die "main moved under us ($cur != $BASE_SHA) — re-run the train"
  for i in "${!REFS[@]}"; do
    pr=${PRS[$i]}
    head=${REFS[$i]}
    [ -n "$pr" ] || die "--land needs <pr>:<ref> entries, got a bare ref: $head"
    say "landing #$pr ($head)"
    gh pr merge "$pr" -R wzul/jomform --squash --author-email "$MERGE_AUTHOR_EMAIL" \
      --match-head-commit "$(git rev-parse "$head")" \
      || die "gh pr merge $pr failed — candidate tree is NOT on main; re-run the train"
  done
  git fetch -q origin main
  LANDED_TREE=$(git rev-parse "origin/main^{tree}")
  if [ "$LANDED_TREE" != "$CAND_TREE" ]; then
    say "MISMATCH: landed tree $LANDED_TREE != tested tree $CAND_TREE"
    say "the gate did not vouch for what is on main — re-run the train on the landed tree"
    exit 4
  fi
  say "LANDED tree $LANDED_TREE == tested candidate tree"
  # The identity is the other half of "what actually landed": the tree can match while the
  # author does not. Assert it here rather than trusting --author-email to have been honoured.
  assert_merge_authors "$BASE_SHA..origin/main" || exit 6
fi
exit 0
