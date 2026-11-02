// Trusted-device key NAMESPACE tests (card t_ca742515).
//
// The shared test Valkey accumulated `jf:trust:*`, `jf:trustset:*` and
// `jf:trustmeta:*` keys with the PRODUCTION 30-day TTL: every test fixture that
// minted a trust token wrote the production key name and the process that wrote
// it exited seconds later, so nothing deleted it. Measured on a DB index that
// started empty, one `go test ./internal/httpapi -count=1` run added 11-16 of
// them; db 9 held 151 / 114 / 114 at filing time.
//
// `TrustedDevices` rides on the same client (and therefore the same
// WithKeyNamespace) as sessions, but it is a different store with three key
// families, so the scoping rule has to be pinned for all three:
//
//  1. the namespace is part of every family's PREFIX, so a sweep built from it
//     cannot reach a peer's keys or production-layout keys (a whole-prefix
//     sweep deletes a live API's trusted devices);
//  2. an unscoped store REFUSES to sweep at all; and
//  3. the SET (`jf:trustset:`) is deleted as a whole, so it cannot linger as an
//     empty set after its member token keys are gone.
//
// The Valkey-backed half skips without JOMFORM_TEST_VALKEY_URL, matching the
// convention in this package. Every key it writes is under a per-test namespace
// and is deleted in the test's cleanup.
package auth

import (
	"context"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	goredis "github.com/redis/go-redis/v9"
)

// scanPattern returns every key under pattern. SCAN, not KEYS: the shared test
// DB is being served while this runs.
func scanPattern(t *testing.T, c *goredis.Client, pattern string) []string {
	t.Helper()
	var out []string
	var cursor uint64
	for {
		keys, next, err := c.Scan(context.Background(), cursor, pattern, 500).Result()
		if err != nil {
			t.Fatalf("scan %q: %v", pattern, err)
		}
		out = append(out, keys...)
		cursor = next
		if cursor == 0 {
			return out
		}
	}
}

// TestTrustKeyPrefixesAreUnchangedInProduction pins that the namespacing change
// is invisible to a running API: with no namespace the three key builders emit
// exactly the production names they always did.
func TestTrustKeyPrefixesAreUnchangedInProduction(t *testing.T) {
	td := &TrustedDevices{}
	if got, want := td.trustKeyPrefix(), TrustKeyPrefix; got != want {
		t.Errorf("production trust key prefix = %q, want %q", got, want)
	}
	if got, want := td.trustSetPrefix(), TrustSetKeyPrefix; got != want {
		t.Errorf("production trust set prefix = %q, want %q", got, want)
	}
	if got, want := td.trustMetaPrefix(), TrustMetaKeyPrefix; got != want {
		t.Errorf("production trust meta prefix = %q, want %q", got, want)
	}
	if got, want := td.trustTTL(), TrustTTL; got != want {
		t.Errorf("production trust TTL = %v, want %v", got, want)
	}
	// A zero/negative override must never mint an immortal or already-expired
	// entry.
	if got := (&TrustedDevices{ttl: -time.Minute}).trustTTL(); got != TrustTTL {
		t.Errorf("negative trust TTL override = %v, want the TrustTTL fallback", got)
	}

	// And a namespaced store puts the namespace after EACH family prefix, so the
	// three families never collide with one another.
	ns := "jftest:p1"
	scoped := &TrustedDevices{namespace: ns}
	for fam, got := range map[string]string{
		"token": scoped.trustKeyPrefix(),
		"set":   scoped.trustSetPrefix(),
		"meta":  scoped.trustMetaPrefix(),
	} {
		if !strings.HasSuffix(got, ns+":") {
			t.Errorf("%s prefix %q does not carry the namespace %q", fam, got, ns)
		}
	}
	if scoped.trustKeyPrefix() == scoped.trustSetPrefix() {
		t.Errorf("the token and set prefixes are identical (%q); a sweep of one would eat the other", scoped.trustKeyPrefix())
	}
}

// TestTrustedDevicesSweepRefusesTheUnscopedStore is the safety property: a store
// with no namespace would sweep `jf:trust*`, which on a live DB is every
// trusted device the API is serving. It must refuse, and it must refuse BEFORE
// touching the client (the client here is nil on purpose).
func TestTrustedDevicesSweepRefusesTheUnscopedStore(t *testing.T) {
	var td TrustedDevices
	n, err := td.DeleteNamespaceKeys(context.Background())
	if err == nil {
		t.Fatalf("TrustedDevices.DeleteNamespaceKeys on an unscoped store deleted %d key(s) with no error; it must refuse", n)
	}
	if n != 0 {
		t.Errorf("refused sweep reported %d deleted key(s), want 0", n)
	}
	if !strings.Contains(err.Error(), "namespace") {
		t.Errorf("refusal %q does not say a namespace is required", err)
	}
}

// TestTrustedDeviceKeysAreNamespacedAndTheSweepIsScoped is the decisive test:
// a namespaced store mints all THREE key families under its namespace, the
// sweep removes exactly those, and NEITHER a peer namespace's keys NOR
// production-layout keys are touched.
func TestTrustedDeviceKeysAreNamespacedAndTheSweepIsScoped(t *testing.T) {
	ctx := context.Background()
	mine := probeStore(t, "trust-mine", WithTrustTTL(2*time.Minute))
	peer := probeStore(t, "trust-peer", WithTrustTTL(2*time.Minute))
	// The probeStore cleanup sweeps SESSION keys only; these two own trust keys
	// too, so clean them up here rather than leave the very residue the card is
	// about.
	t.Cleanup(func() {
		_, _ = peer.TrustedDevices().DeleteNamespaceKeys(context.Background())
	})

	url := os.Getenv("JOMFORM_TEST_VALKEY_URL")
	prod, err := NewSessions(url)
	if err != nil {
		t.Fatalf("production-layout store: %v", err)
	}
	t.Cleanup(func() { _ = prod.Close() })

	mineTD, peerTD, prodTD := mine.TrustedDevices(), peer.TrustedDevices(), prod.TrustedDevices()
	mineNS, peerNS := mine.KeyNamespace(), peer.KeyNamespace()

	users := map[string]string{
		"mine": fmt.Sprintf("probe-trust-mine-%d", os.Getpid()),
		"peer": fmt.Sprintf("probe-trust-peer-%d", os.Getpid()),
		"prod": fmt.Sprintf("probe-trust-prod-%d", os.Getpid()),
	}
	stores := map[string]*TrustedDevices{"mine": mineTD, "peer": peerTD, "prod": prodTD}
	tokens := map[string]string{}
	for label, td := range stores {
		tok, err := td.IssueDevice(ctx, users[label], "probe-ua", "10.0.0.1")
		if err != nil {
			t.Fatalf("issue %s trust token: %v", label, err)
		}
		tokens[label] = tok
	}
	// The production store writes production-layout keys; the test stores must
	// not, and they must be removed even when the sweep below fails.
	t.Cleanup(func() { _ = prodTD.RevokeAll(context.Background(), users["prod"]) })

	// Every store wrote all three families where its key builder says it did.
	for label, td := range stores {
		h := td.HashFor(tokens[label])
		if n, err := mine.Client().Exists(ctx, td.trustKey(h)).Result(); err != nil || n != 1 {
			t.Fatalf("setup: %s token key %q missing (exists=%d err=%v)", label, td.trustKey(h), n, err)
		}
		if n, err := mine.Client().Exists(ctx, td.trustSetKey(users[label])).Result(); err != nil || n != 1 {
			t.Fatalf("setup: %s set key missing (exists=%d err=%v)", label, n, err)
		}
		if n, err := mine.Client().Exists(ctx, td.trustMetaKey(users[label])).Result(); err != nil || n != 1 {
			t.Fatalf("setup: %s meta key missing (exists=%d err=%v)", label, n, err)
		}
	}

	// The test stores are under their namespace...
	for _, label := range []string{"mine", "peer"} {
		td := stores[label]
		h := td.HashFor(tokens[label])
		if !strings.HasPrefix(td.trustKey(h), TrustKeyPrefix+td.namespace+":") {
			t.Errorf("%s trust token key %q is not under the namespace %q", label, td.trustKey(h), td.namespace)
		}
	}
	// ...and the production store is under the bare layout, unchanged.
	if got, want := prodTD.trustKey(prodTD.HashFor(tokens["prod"])), TrustKeyPrefix+prodTD.HashFor(tokens["prod"]); got != want {
		t.Errorf("production trust key = %q, want the bare %q", got, want)
	}

	deleted, err := mineTD.DeleteNamespaceKeys(ctx)
	if err != nil {
		t.Fatalf("sweep: %v", err)
	}
	if deleted != 3 {
		t.Errorf("sweep deleted %d key(s), want exactly the 3 (token + set + meta) this namespace owned", deleted)
	}
	if left := scanPattern(t, mine.Client(), "jf:trust:"+mineNS+":*"); len(left) != 0 {
		t.Errorf("token keys survived their own namespace sweep: %v", left)
	}
	if left := scanPattern(t, mine.Client(), "jf:trustset:"+mineNS+":*"); len(left) != 0 {
		t.Errorf("the SET survived its own namespace sweep (an empty set is still a leaked key): %v", left)
	}
	if left := scanPattern(t, mine.Client(), "jf:trustmeta:"+mineNS+":*"); len(left) != 0 {
		t.Errorf("metadata hashes survived their own namespace sweep: %v", left)
	}
	for _, pattern := range []string{
		"jf:trust:" + peerNS + ":*",
		"jf:trustset:" + peerNS + ":*",
		"jf:trustmeta:" + peerNS + ":*",
	} {
		if got := scanPattern(t, mine.Client(), pattern); len(got) != 1 {
			t.Errorf("a PEER namespace lost keys under %q (%d left) — a test must never delete a key it did not write", pattern, len(got))
		}
	}
	prodHash := prodTD.HashFor(tokens["prod"])
	for _, k := range []string{TrustKeyPrefix + prodHash, TrustSetKeyPrefix + users["prod"], TrustMetaKeyPrefix + users["prod"]} {
		if n, err := mine.Client().Exists(ctx, k).Result(); err != nil || n != 1 {
			t.Errorf("a PRODUCTION-layout trust key %q was swept (exists=%d err=%v) — that is a live API's trusted device", k, n, err)
		}
	}
}

// TestTrustedDeviceKeysHonourTheShortTestTTL is the belt to the sweep's braces:
// a run KILLED before TestMain (gate timeout, SIGKILL) must leave keys that
// expire in minutes, not a month.
func TestTrustedDeviceKeysHonourTheShortTestTTL(t *testing.T) {
	ctx := context.Background()
	s := probeStore(t, "trust-ttl", WithTrustTTL(time.Minute))
	td := s.TrustedDevices()
	t.Cleanup(func() { _, _ = td.DeleteNamespaceKeys(context.Background()) })

	userID := fmt.Sprintf("probe-trust-ttl-%d", os.Getpid())
	tok, err := td.Issue(ctx, userID)
	if err != nil {
		t.Fatalf("issue: %v", err)
	}
	for _, key := range []string{td.trustKey(td.HashFor(tok)), td.trustSetKey(userID), td.trustMetaKey(userID)} {
		ttl, err := s.Client().TTL(ctx, key).Result()
		if err != nil {
			t.Fatalf("read TTL of %q: %v", key, err)
		}
		if ttl <= 0 || ttl > 61*time.Second {
			t.Errorf("%q carries TTL %v, want ~1m (the test override), not the production %v", key, ttl, TrustTTL)
		}
	}
}
