package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestServiceControlGrantBindsExactOperation(t *testing.T) {
	public, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	now := time.UnixMilli(1800000000000).UTC()
	grant := serviceControlGrant{Version: 1, KeyID: "key", BrokerInstallationID: "broker", PolicyGeneration: 3, RequestID: "request", SessionID: "session", RunID: "run", TurnID: "turn", ActionID: "action", Nonce: "0123456789abcdefghijklmn", ServiceName: "服务 示例 & one", Action: "restart-service", DefinitionHash: strings.Repeat("a", 64), Authorization: "owner", IssuedMS: uint64(now.UnixMilli()), ExpiresMS: uint64(now.Add(time.Minute).UnixMilli())}
	if got := fmt.Sprintf("%x", sha256.Sum256(serviceControlSigningBytes(grant))); got != "d7db1e9d7244ead223e88378eaa25b2f85986b31952ba81d51601b8b292bc94a" {
		t.Fatalf("cross-language signing bytes differ: %s", got)
	}
	if got := fmt.Sprintf("%x", sha256.Sum256(serviceControlOwnerSigningBytes(grant))); got != "7e4faa3815e3e5dcff5ffc8d64f6b87f25b963b7283afe17b773e279fb4e196e" {
		t.Fatalf("owner proof bytes differ: %s", got)
	}
	if got := fmt.Sprintf("%x", sha256.Sum256(serviceControlOwnerDenialSigningBytes(grant))); got != "490b56bfcdc6f1f162210c6b5a4570bc6bc9d4ebfa1ec019aa3ba375dd48f772" {
		t.Fatalf("owner denial bytes differ: %s", got)
	}
	if got := fmt.Sprintf("%x", sha256.Sum256(serviceControlBrokerSigningBytes(grant))); got != "268dee47a1e902e048a7fe1ef04ba916f7ee01f16a7ffde3f5530b243fa0f72e" {
		t.Fatalf("review bytes differ: %s", got)
	}
	signature := base64.RawURLEncoding.EncodeToString(ed25519.Sign(private, serviceControlSigningBytes(grant)))
	verify := func(g serviceControlGrant) error {
		return verifyServiceControlGrant(g, signature, public, "key", "broker", 3, now)
	}
	if err := verify(grant); err != nil {
		t.Fatal(err)
	}
	mutations := []func(*serviceControlGrant){func(g *serviceControlGrant) { g.ServiceName = "Other" }, func(g *serviceControlGrant) { g.Action = "stop-service" }, func(g *serviceControlGrant) { g.DefinitionHash = strings.Repeat("b", 64) }, func(g *serviceControlGrant) { g.Nonce = "other0123456789abcdefghijkl" }, func(g *serviceControlGrant) { g.RunID = "other" }, func(g *serviceControlGrant) { g.Authorization = "policy-auto" }}
	for _, mutate := range mutations {
		changed := grant
		mutate(&changed)
		if verify(changed) == nil {
			t.Fatal("changed grant accepted")
		}
	}
	if verifyServiceControlGrant(grant, signature, public, "key", "broker", 4, now) == nil || verifyServiceControlGrant(grant, signature, public, "key", "broker", 3, now.Add(time.Minute)) == nil {
		t.Fatal("stale grant accepted")
	}
}
