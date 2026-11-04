// Per-process TRUSTED-DEVICE key namespace for the httpapi test binary (card
// t_ca742515).
//
// The same suite that leaked `jf:session:*` keys (t_e4c8ea65) also left
// `jf:trust:*`, `jf:trustset:*` and `jf:trustmeta:*` behind, with the
// PRODUCTION 30-day TTL. Measured on a DB index that started empty, one
// `go test ./internal/httpapi -count=1` run added 11-16 of them and removed
// none: the fixtures mint a trust token (directly through TrustedDevices, or
// through a login with TOTPRemember), the process exits, and the keys live on
// for a month.
//
// The ownership rule is the one the session keyspace already uses: this process
// writes its trust keys under `jf:trust:<ns>:`, `jf:trustset:<ns>:` and
// `jf:trustmeta:<ns>:` — the namespace derived from testdb.Prefix() — and
// TestMain deletes exactly that slice. The store REFUSES to sweep without a
// namespace, which is the property that keeps this from ever becoming a
// whole-keyspace delete of a live API's trusted devices.
package httpapi

import (
	"context"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	goredis "github.com/redis/go-redis/v9"
	"github.com/wzul/jomform/api/internal/auth"
	"github.com/wzul/jomform/api/internal/testdb"
)

// countKeys counts the keys under pattern with SCAN (never KEYS: the shared test
// DB is being served while this runs).
func countKeys(t *testing.T, c *goredis.Client, pattern string) int {
	t.Helper()
	n := 0
	var cursor uint64
	for {
		keys, next, err := c.Scan(context.Background(), cursor, pattern, 500).Result()
		if err != nil {
			t.Fatalf("scan %q: %v", pattern, err)
		}
		n += len(keys)
		cursor = next
		if cursor == 0 {
			return n
		}
	}
}

// sweepTestTrustKeys deletes every trusted-device key this process minted and
// reports how many it removed. It is a no-op when the test Valkey is not
// configured (a unit-only run minted nothing) and it never touches a key outside
// the namespace — including the per-user SETs and metadata hashes, which are
// separate key families from the token keys.
func sweepTestTrustKeys(ctx context.Context) error {
	url := strings.TrimSpace(os.Getenv(testdb.ValkeyEnv))
	if url == "" {
		return nil
	}
	s, err := auth.NewSessions(url, auth.WithKeyNamespace(testSessionKeyNamespace))
	if err != nil {
		return err
	}
	defer func() { _ = s.Close() }()

	ctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	deleted, err := s.TrustedDevices().DeleteNamespaceKeys(ctx)
	if err != nil {
		return err
	}
	fmt.Fprintf(os.Stderr, "httpapi: reclaimed %d trusted-device key(s) from namespace %q on %s\n",
		deleted, testSessionKeyNamespace, testdb.ValkeyEnv)
	return nil
}

// TestTestTrustKeysLiveInTheProcessNamespaceAndTheSweepIsScoped is the guard for
// the mechanism above: without it a fixture could go back to minting the
// production trust keys and the TestMain sweep would still "pass" by deleting
// nothing.
//
// Two halves:
//
//  1. a trust token minted through the package fixture (authTestValkey, the real
//     wiring the login and 2FA tests use) lands under THIS process's namespace,
//     not the bare production layout; and
//  2. TrustedDevices.DeleteNamespaceKeys — the call TestMain makes — removes
//     only the namespace it was given: a peer namespace's keys and
//     production-layout keys all survive.
func TestTestTrustKeysLiveInTheProcessNamespaceAndTheSweepIsScoped(t *testing.T) {
	ctx := context.Background()
	sess := authTestValkey(t)

	// ── 1. the fixture's trust entries are namespaced ────────────────────────
	userID := fmt.Sprintf("trust-namespace-probe-%d", os.Getpid())
	token, err := sess.TrustedDevices().IssueDevice(ctx, userID, "probe-ua", "10.0.0.1")
	if err != nil {
		t.Fatalf("issue trust token through the fixture: %v", err)
	}
	hash := sess.TrustedDevices().HashFor(token)

	nsPrefixes := []string{
		"jf:trust:" + testSessionKeyNamespace + ":" + hash,
		"jf:trustset:" + testSessionKeyNamespace + ":" + userID,
		"jf:trustmeta:" + testSessionKeyNamespace + ":" + userID,
	}
	barePrefixes := []string{"jf:trust:" + hash, "jf:trustset:" + userID, "jf:trustmeta:" + userID}
	for _, k := range nsPrefixes {
		if n, err := sess.Client().Exists(ctx, k).Result(); err != nil || n != 1 {
			t.Fatalf("the fixture's trust key %q is missing (exists=%d err=%v); it must live under the process "+
				"namespace %q — a key under the production layout is the leak (t_ca742515): it outlives this "+
				"process by %v and no run can tell it apart from another run's",
				k, n, err, testSessionKeyNamespace, auth.TrustTTL)
		}
	}
	for _, k := range barePrefixes {
		if n, err := sess.Client().Exists(ctx, k).Result(); err != nil || n != 0 {
			t.Errorf("the fixture wrote a PRODUCTION-layout trust key %q (exists=%d err=%v)", k, n, err)
		}
	}

	// ── 2. the sweep is scoped ───────────────────────────────────────────────
	probeNS := fmt.Sprintf("jftest:p%d:nsprobe-trust-httpapi", os.Getpid())
	probe, err := auth.NewSessions(os.Getenv(testdb.ValkeyEnv), auth.WithKeyNamespace(probeNS), auth.WithTrustTTL(time.Minute))
	if err != nil {
		t.Fatalf("probe store: %v", err)
	}
	t.Cleanup(func() { _ = probe.Close() })

	probeTD := probe.TrustedDevices()
	// A peer namespace's key and a production-layout key, one of each family:
	// the production names are what a live API serves, and deleting one would
	// silently drop a real user's trusted device.
	//
	// Every name carries this process's pid. JOMFORM_TEST_VALKEY_URL is ONE
	// database for the whole host and scripts/preflight.sh gates two lanes at a
	// time, so a fixed name makes two concurrent runs plant and then DELETE each
	// other's probes: the loser's Exists loop reads exists=0 for keys nobody in
	// its own process touched and the gate reds on the innocent ref (card
	// t_4331ef33, measured 11 of 16 concurrent runs red). The "peer"/"prod" split
	// is preserved: the prod entries stay OUTSIDE every `jftest:` namespace, so a
	// sweep widened to a bare `jf:trust*` scan still deletes them and this arm
	// still bites.
	pid := os.Getpid()
	planted := map[string]string{
		"peer":  fmt.Sprintf("jf:trust:jftest:p%d:peer-trust-probe", pid),
		"prod":  "jf:trust:" + strings.Repeat("cd", 32) + fmt.Sprintf("-%d", pid),
		"peerS": fmt.Sprintf("jf:trustset:jftest:p%d:peer-set-probe", pid),
		"prodS": fmt.Sprintf("jf:trustset:prod-set-probe-%d", pid),
		"peerM": fmt.Sprintf("jf:trustmeta:jftest:p%d:peer-meta-probe", pid),
		"prodM": fmt.Sprintf("jf:trustmeta:prod-meta-probe-%d", pid),
	}
	for label, k := range planted {
		if err := probe.Client().Set(ctx, k, "probe", time.Hour).Err(); err != nil {
			t.Fatalf("plant %s key %q: %v", label, k, err)
		}
		t.Cleanup(func() { _ = probe.Client().Del(context.Background(), k) })
	}

	ownUser := fmt.Sprintf("trust-sweep-probe-%d", os.Getpid())
	if _, err := probeTD.Issue(ctx, ownUser); err != nil {
		t.Fatalf("create probe trust entry: %v", err)
	}
	// The probe's own keys, named by PATTERN rather than by rebuilding auth's
	// key layout: the point of the namespace is that auth owns the names.
	ownPatterns := []string{
		"jf:trust:" + probeNS + ":*",
		"jf:trustset:" + probeNS + ":*",
		"jf:trustmeta:" + probeNS + ":*",
	}
	for _, pattern := range ownPatterns {
		if n := countKeys(t, probe.Client(), pattern); n != 1 {
			t.Fatalf("setup: %q holds %d key(s), want exactly the one the probe minted", pattern, n)
		}
	}

	deleted, err := probeTD.DeleteNamespaceKeys(ctx)
	if err != nil {
		t.Fatalf("sweep probe namespace: %v", err)
	}
	if deleted < 3 {
		t.Errorf("the sweep deleted %d key(s) from its own namespace, want at least the token, set and meta it minted", deleted)
	}
	for _, pattern := range ownPatterns {
		if n := countKeys(t, probe.Client(), pattern); n != 0 {
			t.Errorf("%q still holds %d key(s) after its namespace sweep — the SET and metadata hash are separate "+
				"families and a token-only sweep leaves them behind", pattern, n)
		}
	}
	for label, k := range planted {
		if n, err := probe.Client().Exists(ctx, k).Result(); err != nil || n != 1 {
			t.Errorf("a %s trust key (%q) was swept (exists=%d err=%v) — the sweep must stay inside its own namespace", label, k, n, err)
		}
	}
}
