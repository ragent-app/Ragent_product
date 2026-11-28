package mobile

import (
	"strings"
	"testing"
)

type stubListener struct{}

func (stubListener) OnOutboundSignal(string) {}
func (stubListener) OnConnected(string)      {}
func (stubListener) OnCarrierChanged(string) {}
func (stubListener) OnSuspect()              {}
func (stubListener) OnClosed(string)         {}
func (stubListener) OnInvalidation(string)   {}

func TestNewSessionValidation(t *testing.T) {
	if _, err := NewSession(`{}`, nil); err == nil {
		t.Fatal("expected error when listener is nil")
	}
	for _, bad := range []string{
		"",
		"   ",
		"null",
		"[]",
		"{invalid",
		`{"connectTimeoutMs": -1}`,
		`{"relayOnly": true, "iceServers": []}`,
		`{"iceServers": [{"urls": []}]}`,
		`{"iceServers": [{"urls": ["turn:turn.example.test:3478"]}]}`, // missing TURN credentials
		`{"iceServers": [{"urls": ["http://invalid.example.test"]}]}`,
	} {
		if _, err := NewSession(bad, stubListener{}); err == nil {
			t.Fatalf("expected error for invalid config %q", bad)
		}
	}
}

func TestNewSessionValidShapes(t *testing.T) {
	// Standard list-shaped ICE servers + handoffId + timeout
	s1, err := NewSession(`{
		"iceServers": [
			{"urls": ["stun:stun.example.test:3478"]},
			{"urls": ["turn:turn.example.test:3478?transport=udp"], "username": "u1", "credential": "p1"}
		],
		"relayOnly": true,
		"handoffId": "0123456789abcdef0123456789abcdef",
		"connectTimeoutMs": 12000
	}`, stubListener{})
	if err != nil {
		t.Fatalf("NewSession valid list config failed: %v", err)
	}
	if s1.Carrier() != "unknown" || s1.BridgePort() != 0 || s1.BridgeBaseURL() != "" {
		t.Fatalf("unexpected pre-start state: carrier=%q port=%d url=%q", s1.Carrier(), s1.BridgePort(), s1.BridgeBaseURL())
	}
	if err := s1.Close(); err != nil {
		t.Fatalf("Close before Start failed: %v", err)
	}

	// Scalar urls string + password alias (legacy broker shape)
	s2, err := NewSession(`{
		"iceServers": [
			{"urls": "turn:turn.example.test:3478?transport=udp", "username": "u2", "password": "p2"}
		],
		"relayOnly": false
	}`, stubListener{})
	if err != nil {
		t.Fatalf("NewSession valid scalar config failed: %v", err)
	}
	_ = s2.Close()

	// Empty object allows local host candidates when relayOnly=false
	s3, err := NewSession(`{}`, stubListener{})
	if err != nil {
		t.Fatalf("NewSession empty object failed: %v", err)
	}
	if err := s3.Start(); err != nil {
		t.Fatalf("Start failed: %v", err)
	}
	if s3.BridgePort() <= 0 || !strings.HasPrefix(s3.BridgeBaseURL(), "http://127.0.0.1:") || len(s3.BridgeToken()) != 64 {
		t.Fatalf("unexpected bridge state after Start: port=%d url=%q tokenLen=%d", s3.BridgePort(), s3.BridgeBaseURL(), len(s3.BridgeToken()))
	}
	_ = s3.Close()
}
