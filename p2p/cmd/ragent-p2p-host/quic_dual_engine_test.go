package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/pion/webrtc/v4"

	"ragent/p2p/internal/quicp2p"
)

type dualEngineTestCallbacks struct {
	onSignal     func(string)
	invalidation chan string
}

func (c *dualEngineTestCallbacks) OnOutboundSignal(msg string) {
	if c.onSignal != nil {
		c.onSignal(msg)
	}
}
func (c *dualEngineTestCallbacks) OnConnected(string)      {}
func (c *dualEngineTestCallbacks) OnCarrierChanged(string) {}
func (c *dualEngineTestCallbacks) OnSuspect()              {}
func (c *dualEngineTestCallbacks) OnClosed(string)         {}
func (c *dualEngineTestCallbacks) OnInvalidation(p string) { c.invalidation <- p }

func TestBrowserAuthRejectsQuicOfferAndKeepsWebRTCIntact(t *testing.T) {
	pub, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	browserAuth := &browserAuthConfig{
		issuer:     "https://issuer.test",
		instanceID: "ins_dual_test",
		publicKeys: map[string]ed25519.PublicKey{"k1": pub},
		replayed:   map[string]int64{},
	}

	pr, pw := io.Pipe()
	emitted := make(chan map[string]any, 32)
	done := make(chan struct{})
	go func() {
		defer close(done)
		runHostSignalLoop(pr, "http://127.0.0.1:1", nil, nil, true, browserAuth, true, func(v any) {
			raw, _ := json.Marshal(v)
			var m map[string]any
			_ = json.Unmarshal(raw, &m)
			emitted <- m
		})
	}()

	writeLine := func(v any) {
		raw, _ := json.Marshal(v)
		_, _ = fmt.Fprintln(pw, string(raw))
	}

	// Send quic_offer while browserAuth is active -> must be ignored without quic_answer
	writeLine(controlMessage{
		Type:       "quic_offer",
		Ufrag:      "abcd",
		Pwd:        "1234567890abcdef12345678",
		CertSha256: strings.Repeat("a", 64),
		Alpn:       quicp2p.ALPN,
	})
	writeLine(controlMessage{
		Type:  "quic_restart_offer",
		Ufrag: "efgh",
		Pwd:   "1234567890abcdef12345678",
	})
	writeLine(controlMessage{
		Type:      "quic_candidate",
		Candidate: "candidate:1 1 udp 2130706431 127.0.0.1 50000 typ host",
	})

	// WebRTC browser path must still work cleanly
	browserPeer, err := webrtc.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	defer browserPeer.Close()
	if _, err := browserPeer.CreateDataChannel("ragent-http", nil); err != nil {
		t.Fatal(err)
	}
	offer, err := browserPeer.CreateOffer(nil)
	if err != nil {
		t.Fatal(err)
	}
	writeLine(controlMessage{Type: "offer", SDP: offer.SDP})

	deadline := time.After(8 * time.Second)
	gotWebRTCAnswer := false
	for !gotWebRTCAnswer {
		select {
		case ev := <-emitted:
			typ, _ := ev["type"].(string)
			if typ == "quic_answer" || typ == "quic_restart_answer" || typ == "quic_candidate" {
				t.Fatalf("unexpected QUIC signal emitted under browserAuth: %#v", ev)
			}
			if typ == "answer" && ev["sdp"] != "" {
				gotWebRTCAnswer = true
			}
		case <-deadline:
			t.Fatal("timed out waiting for WebRTC answer under browserAuth")
		}
	}

	_ = pw.Close()
	<-done
}

func TestDualEngineQuicOfferAndPushInvalidation(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"ok":true,"engine":"quic"}`))
	}))
	defer upstream.Close()

	pr, pw := io.Pipe()
	var writeMu sync.Mutex
	writeLine := func(v any) {
		raw, _ := json.Marshal(v)
		writeMu.Lock()
		_, _ = fmt.Fprintln(pw, string(raw))
		writeMu.Unlock()
	}

	emitted := make(chan map[string]any, 64)
	var client *quicp2p.ClientSession
	var clientMu sync.Mutex

	loopDone := make(chan struct{})
	go func() {
		defer close(loopDone)
		runHostSignalLoop(pr, upstream.URL, nil, nil, false, nil, true, func(v any) {
			raw, _ := json.Marshal(v)
			var m map[string]any
			_ = json.Unmarshal(raw, &m)
			select {
			case emitted <- m:
			default:
			}
			typ, _ := m["type"].(string)
			if typ == "quic_answer" || typ == "quic_candidate" || typ == "quic_restart_answer" {
				clientMu.Lock()
				c := client
				clientMu.Unlock()
				if c != nil {
					_ = c.HandleSignal(string(raw))
				}
			}
		})
	}()

	cb := &dualEngineTestCallbacks{
		invalidation: make(chan string, 4),
		onSignal: func(jsonMsg string) {
			var raw map[string]any
			if json.Unmarshal([]byte(jsonMsg), &raw) == nil {
				writeLine(raw)
			}
		},
	}
	cs, err := quicp2p.NewClientSession(quicp2p.ClientConfig{
		IncludeLoopback: true,
		ConnectTimeout:  15 * time.Second,
		Callbacks:       cb,
	})
	if err != nil {
		t.Fatal(err)
	}
	clientMu.Lock()
	client = cs
	clientMu.Unlock()
	defer cs.Close()

	if err := cs.Start(); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := cs.WaitConnected(ctx); err != nil {
		t.Fatalf("WaitConnected failed: %v", err)
	}

	req, _ := http.NewRequest(http.MethodGet, cs.BridgeBaseURL()+"/connectivity-health", nil)
	req.Header.Set("X-Ragent-Bridge-Token", cs.BridgeToken())
	resp, err := (&http.Client{Timeout: 5 * time.Second}).Do(req)
	if err != nil {
		t.Fatalf("HTTP GET over dual-engine QUIC failed: %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK || string(body) != `{"ok":true,"engine":"quic"}` {
		t.Fatalf("unexpected HTTP response: status=%d body=%q", resp.StatusCode, string(body))
	}

	// Verify datachannel_open label="ragent-quic" was emitted
	gotOpen := false
	drainDeadline := time.After(2 * time.Second)
	for !gotOpen {
		select {
		case ev := <-emitted:
			if ev["type"] == "datachannel_open" && ev["label"] == "ragent-quic" {
				gotOpen = true
			}
		case <-drainDeadline:
			t.Fatal("missing datachannel_open for ragent-quic")
		}
	}

	// Verify push_invalidation routes to active quicSession
	writeLine(controlMessage{
		Type:    "push_invalidation",
		Payload: json.RawMessage(`{"type":"sessions_invalidated"}`),
	})
	select {
	case got := <-cb.invalidation:
		if got != `{"type":"sessions_invalidated"}` {
			t.Fatalf("unexpected invalidation payload: %q", got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for push_invalidation over QUIC")
	}

	// Verify switching back to a WebRTC offer cleanly replaces the QUIC session
	// without emitting stale QUIC datachannel_close into the new WebRTC session.
	for len(emitted) > 0 {
		<-emitted
	}
	rtcPeer, err := webrtc.NewPeerConnection(webrtc.Configuration{})
	if err != nil {
		t.Fatal(err)
	}
	defer rtcPeer.Close()
	if _, err := rtcPeer.CreateDataChannel("ragent-http", nil); err != nil {
		t.Fatal(err)
	}
	rtcOffer, err := rtcPeer.CreateOffer(nil)
	if err != nil {
		t.Fatal(err)
	}
	writeLine(controlMessage{Type: "offer", SDP: rtcOffer.SDP})

	gotRtcAnswer := false
	switchDeadline := time.After(5 * time.Second)
	for !gotRtcAnswer {
		select {
		case ev := <-emitted:
			if ev["type"] == "datachannel_close" {
				t.Fatalf("stale QUIC datachannel_close leaked across WebRTC session replacement: %#v", ev)
			}
			if ev["type"] == "answer" && ev["sdp"] != "" {
				gotRtcAnswer = true
			}
		case <-switchDeadline:
			t.Fatal("timed out waiting for WebRTC answer after QUIC session")
		}
	}

	_ = pw.Close()
	<-loopDone
}
