//go:build windows

package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"path/filepath"
	"testing"
	"time"
)

func TestOwnerSessionHostIPCAndProtocol(t *testing.T) {
	pub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	der, err := x509.MarshalPKIXPublicKey(pub)
	if err != nil {
		t.Fatal(err)
	}
	pubB64 := base64.RawURLEncoding.EncodeToString(der)

	dir := t.TempDir()
	store, err := openBrokerStore(filepath.Join(dir, "broker.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := store.ConfigureAutoInstallSigner("inst_0123456789abcdef0123456789abcdef", pubB64, time.Now().UTC()); err != nil {
		t.Fatal(err)
	}

	// Valid protocol frame decodes cleanly; extra fields fail closed.
	reqBytes, _ := json.Marshal(brokerRequest{Version: protocolVersion, Type: "owner_session.ensure_host"})
	req, err := decodeBrokerRequest(reqBytes)
	if err != nil || req.Type != "owner_session.ensure_host" {
		t.Fatalf("expected valid ensure_host request, got err=%v", err)
	}
	badBytes, _ := json.Marshal(brokerRequest{Version: protocolVersion, Type: "owner_session.ensure_host", OwnerID: "bad"})
	if _, err := decodeBrokerRequest(badBytes); err == nil {
		t.Fatal("expected extra fields on owner_session.ensure_host to be rejected")
	}

	server := &brokerIPCServer{
		store:        store,
		executionCtx: context.Background(),
		ownerPolicy: func() (ownerInstallPolicy, error) {
			return ownerInstallPolicy{InstanceID: "inst_0123456789abcdef0123456789abcdef", OwnerSID: "S-1-5-21-1-2-3-1001"}, nil
		},
		ownerAvailable: func(sid string) bool { return false },
		ownerHostEnsurer: func(context.Context, string) (*ownerSessionHostInfo, error) {
			t.Fatal("ownerHostEnsurer must not run when no interactive owner session is active")
			return nil, nil
		},
	}

	// Missing owner desktop session must fail explicitly without fallback.
	resp := server.handleRequest(reqBytes, false)
	if resp.Type != "error" || resp.Code != "OWNER_SESSION_UNAVAILABLE" {
		t.Fatalf("expected OWNER_SESSION_UNAVAILABLE, got %+v", resp)
	}

	// Active owner desktop session returns host info without privilege escalation.
	server.ownerAvailable = func(sid string) bool { return sid == "S-1-5-21-1-2-3-1001" }
	server.ownerHostEnsurer = func(ctx context.Context, sid string) (*ownerSessionHostInfo, error) {
		return &ownerSessionHostInfo{
			PipeName:  "ragent-owner-host-0123456789abcdef0123456789abcdef",
			PID:       4321,
			SessionID: 1,
			OwnerSID:  sid,
			AuthToken: "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
		}, nil
	}
	resp = server.handleRequest(reqBytes, false)
	if resp.Type != "owner_session_host" || resp.OwnerHost == nil {
		t.Fatalf("expected owner_session_host response, got %+v", resp)
	}
	if resp.OwnerHost.PID != 4321 || resp.OwnerHost.SessionID != 1 || resp.OwnerHost.OwnerSID != "S-1-5-21-1-2-3-1001" {
		t.Fatalf("unexpected host info: %+v", resp.OwnerHost)
	}
}
