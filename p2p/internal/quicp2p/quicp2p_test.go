package quicp2p

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

type testClientCallbacks struct {
	mu           sync.Mutex
	onSignal     func(string)
	connectedCh  chan string
	carrierCh    chan string
	suspectCh    chan struct{}
	closedCh     chan string
	invalidation chan string
}

func newTestCallbacks(onSignal func(string)) *testClientCallbacks {
	return &testClientCallbacks{
		onSignal:     onSignal,
		connectedCh:  make(chan string, 4),
		carrierCh:    make(chan string, 8),
		suspectCh:    make(chan struct{}, 4),
		closedCh:     make(chan string, 4),
		invalidation: make(chan string, 16),
	}
}

func (c *testClientCallbacks) OnOutboundSignal(jsonMsg string) {
	if c.onSignal != nil {
		c.onSignal(jsonMsg)
	}
}
func (c *testClientCallbacks) OnConnected(carrier string)      { c.connectedCh <- carrier }
func (c *testClientCallbacks) OnCarrierChanged(carrier string) { c.carrierCh <- carrier }
func (c *testClientCallbacks) OnSuspect()                      { c.suspectCh <- struct{}{} }
func (c *testClientCallbacks) OnClosed(reason string)          { c.closedCh <- reason }
func (c *testClientCallbacks) OnInvalidation(payload string)   { c.invalidation <- payload }

type loopbackHarness struct {
	t      *testing.T
	client *ClientSession
	host   *HostSession
	cb     *testClientCallbacks
	events chan map[string]any
}

func startLoopbackHarness(t *testing.T, upstreamURL string, tamperHostCert bool) *loopbackHarness {
	t.Helper()
	h := &loopbackHarness{
		t:      t,
		events: make(chan map[string]any, 64),
	}

	var hostMu sync.Mutex
	var host *HostSession
	var pendingClientCandidates []string

	emitFromHost := func(ev any) {
		raw, err := json.Marshal(ev)
		if err != nil {
			return
		}
		var m map[string]any
		_ = json.Unmarshal(raw, &m)
		select {
		case h.events <- m:
		default:
		}
		typ, _ := m["type"].(string)
		switch typ {
		case "quic_answer":
			if tamperHostCert {
				m["certSha256"] = strings.Repeat("0", 64)
				raw, _ = json.Marshal(m)
			}
			go func() {
				if h.client != nil {
					_ = h.client.HandleSignal(string(raw))
				}
			}()
		case "quic_candidate", "quic_restart_answer":
			go func() {
				if h.client != nil {
					_ = h.client.HandleSignal(string(raw))
				}
			}()
		}
	}

	h.cb = newTestCallbacks(func(jsonMsg string) {
		var sig SignalMessage
		if err := json.Unmarshal([]byte(jsonMsg), &sig); err != nil {
			return
		}
		switch sig.Type {
		case "quic_offer":
			go func() {
				started, err := StartHostSession(context.Background(), HostSessionConfig{
					LocalBase:       upstreamURL,
					IncludeLoopback: true,
					Emit:            emitFromHost,
				}, sig)
				if err != nil {
					t.Errorf("StartHostSession failed: %v", err)
					return
				}
				hostMu.Lock()
				host = started
				h.host = started
				queued := pendingClientCandidates
				pendingClientCandidates = nil
				hostMu.Unlock()
				for _, c := range queued {
					_ = started.AddRemoteCandidate(c)
				}
			}()
		case "quic_candidate":
			hostMu.Lock()
			target := host
			if target == nil {
				pendingClientCandidates = append(pendingClientCandidates, sig.Candidate)
				hostMu.Unlock()
				return
			}
			hostMu.Unlock()
			_ = target.AddRemoteCandidate(sig.Candidate)
		case "quic_restart_offer":
			go func() {
				hostMu.Lock()
				target := host
				hostMu.Unlock()
				if target != nil {
					if err := target.HandleRestartOffer(sig); err != nil {
						t.Errorf("HandleRestartOffer failed: %v", err)
					}
				}
			}()
		}
	})

	client, err := NewClientSession(ClientConfig{
		IncludeLoopback: true,
		ConnectTimeout:  15 * time.Second,
		Callbacks:       h.cb,
	})
	if err != nil {
		t.Fatal(err)
	}
	h.client = client

	if err := client.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = client.Close()
		hostMu.Lock()
		target := host
		hostMu.Unlock()
		if target != nil {
			_ = target.Close()
		}
	})
	return h
}

func TestICEConfigAndCarrierResolution(t *testing.T) {
	cfg, err := BuildAgentConfig([]ICEServerConfig{
		{URLs: []string{"stun:stun.example.test:3478"}},
		{URLs: []string{"turn:turn.example.test:3478?transport=udp"}, Username: "u1", Credential: "p1"},
	}, false, "ufrag1", "pwd1")
	if err != nil {
		t.Fatalf("BuildAgentConfig failed: %v", err)
	}
	if len(cfg.Urls) != 2 {
		t.Fatalf("expected 2 ICE URLs, got %d", len(cfg.Urls))
	}
	if *cfg.DisconnectedTimeout != 45*time.Second || *cfg.FailedTimeout != 120*time.Second || *cfg.KeepaliveInterval != 10*time.Second {
		t.Fatalf("unexpected ICE timeouts: disc=%v fail=%v keep=%v", *cfg.DisconnectedTimeout, *cfg.FailedTimeout, *cfg.KeepaliveInterval)
	}
	if len(cfg.CandidateTypes) != 3 {
		t.Fatalf("expected 3 candidate types for non-relayOnly, got %v", cfg.CandidateTypes)
	}

	relayCfg, err := BuildAgentConfig([]ICEServerConfig{
		{URLs: []string{"turns:turn.example.test:5349"}, Username: "u1", Credential: "p1"},
	}, true, "", "")
	if err != nil {
		t.Fatalf("BuildAgentConfig relayOnly failed: %v", err)
	}
	if len(relayCfg.CandidateTypes) != 1 || relayCfg.CandidateTypes[0].String() != "relay" {
		t.Fatalf("expected relay-only candidate types, got %v", relayCfg.CandidateTypes)
	}
	if ct, err := ParseICECandidateType("srflx"); err != nil || ct.String() != "srflx" {
		t.Fatalf("ParseICECandidateType failed: %v, %v", ct, err)
	}
	if ResolveCarrier(nil) != "unknown" {
		t.Fatal("nil agent should resolve unknown carrier")
	}
}

func TestLoopbackHTTPGetAndStreamingUpload(t *testing.T) {
	const uploadSize = 2*1024*1024 + 131072 // > 2 MiB binary
	payload := make([]byte, uploadSize)
	for i := range payload {
		payload[i] = byte((i*31 + 7) & 0xff)
	}
	expectedSum := sha256.Sum256(payload)
	expectedHex := hex.EncodeToString(expectedSum[:])

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("X-Ragent-Bridge-Token"); got != "" {
			t.Errorf("X-Ragent-Bridge-Token leaked to upstream: %q", got)
		}
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/info" && r.URL.Query().Get("v") == "1":
			w.Header().Set("Content-Type", "application/json")
			w.Header().Add("Set-Cookie", "sid=abc; HttpOnly")
			w.Header().Add("Set-Cookie", "pref=dark; Path=/")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"ok":true,"transport":"quic"}`))
		case r.Method == http.MethodPost && r.URL.Path == "/api/upload":
			body, err := io.ReadAll(r.Body)
			if err != nil {
				t.Errorf("upstream read error: %v", err)
				http.Error(w, err.Error(), 500)
				return
			}
			sum := sha256.Sum256(body)
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"bytes":  len(body),
				"sha256": hex.EncodeToString(sum[:]),
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()

	h := startLoopbackHarness(t, upstream.URL, false)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := h.client.WaitConnected(ctx); err != nil {
		t.Fatalf("WaitConnected failed: %v", err)
	}
	if carrier := <-h.cb.connectedCh; carrier != "p2p" {
		t.Fatalf("expected p2p carrier, got %q", carrier)
	}

	httpClient := &http.Client{Timeout: 15 * time.Second}

	// 1. GET JSON + Set-Cookie preservation
	req, _ := http.NewRequest(http.MethodGet, h.client.BridgeBaseURL()+"/api/info?v=1", nil)
	req.Header.Set("X-Ragent-Bridge-Token", h.client.BridgeToken())
	resp, err := httpClient.Do(req)
	if err != nil {
		t.Fatalf("GET failed: %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK || string(body) != `{"ok":true,"transport":"quic"}` {
		t.Fatalf("unexpected GET response: status=%d body=%q", resp.StatusCode, string(body))
	}
	cookies := resp.Header.Values("Set-Cookie")
	if len(cookies) != 2 || cookies[0] != "sid=abc; HttpOnly" || cookies[1] != "pref=dark; Path=/" {
		t.Fatalf("Set-Cookie headers not preserved: %#v", cookies)
	}

	// 2. POST >2 MiB binary streaming upload
	postReq, _ := http.NewRequest(http.MethodPost, h.client.BridgeBaseURL()+"/api/upload", bytes.NewReader(payload))
	postReq.Header.Set("X-Ragent-Bridge-Token", h.client.BridgeToken())
	postReq.Header.Set("Content-Type", "application/octet-stream")
	postResp, err := httpClient.Do(postReq)
	if err != nil {
		t.Fatalf("POST upload failed: %v", err)
	}
	var uploadResult struct {
		Bytes  int    `json:"bytes"`
		SHA256 string `json:"sha256"`
	}
	if err := json.NewDecoder(postResp.Body).Decode(&uploadResult); err != nil {
		_ = postResp.Body.Close()
		t.Fatalf("decode upload response failed: %v", err)
	}
	_ = postResp.Body.Close()
	if postResp.StatusCode != http.StatusCreated || uploadResult.Bytes != uploadSize || uploadResult.SHA256 != expectedHex {
		t.Fatalf("upload mismatch: status=%d got=(%d, %s) want=(%d, %s)",
			postResp.StatusCode, uploadResult.Bytes, uploadResult.SHA256, uploadSize, expectedHex)
	}
}

func TestLoopbackAcceptEncodingGzipAndBrotliPreserved(t *testing.T) {
	var gzBuf bytes.Buffer
	gw := gzip.NewWriter(&gzBuf)
	_, _ = gw.Write([]byte("hello compressed quic payload"))
	_ = gw.Close()
	rawGzip := gzBuf.Bytes()
	rawBrotli := []byte{0x1b, 0x0b, 0x00, 0x00, 0xa4, 0xb0, 0xb2, 0xea, 0x81, 0x47, 0x02, 0x8a}

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ae := r.Header.Get("Accept-Encoding")
		switch r.URL.Path {
		case "/gzip":
			if !strings.Contains(ae, "gzip") {
				t.Errorf("expected Accept-Encoding gzip, got %q", ae)
			}
			w.Header().Set("Content-Type", "text/plain")
			w.Header().Set("Content-Encoding", "gzip")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(rawGzip)
		case "/br":
			if !strings.Contains(ae, "br") {
				t.Errorf("expected Accept-Encoding br, got %q", ae)
			}
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Content-Encoding", "br")
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(rawBrotli)
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()

	h := startLoopbackHarness(t, upstream.URL, false)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := h.client.WaitConnected(ctx); err != nil {
		t.Fatalf("WaitConnected failed: %v", err)
	}

	rawClient := &http.Client{
		Timeout:   10 * time.Second,
		Transport: &http.Transport{DisableCompression: true},
	}

	reqGz, _ := http.NewRequest(http.MethodGet, h.client.BridgeBaseURL()+"/gzip", nil)
	reqGz.Header.Set("X-Ragent-Bridge-Token", h.client.BridgeToken())
	reqGz.Header.Set("Accept-Encoding", "gzip")
	respGz, err := rawClient.Do(reqGz)
	if err != nil {
		t.Fatalf("gzip GET failed: %v", err)
	}
	gotGz, _ := io.ReadAll(respGz.Body)
	_ = respGz.Body.Close()
	if respGz.Header.Get("Content-Encoding") != "gzip" || !bytes.Equal(gotGz, rawGzip) {
		t.Fatalf("gzip response modified: ce=%q len=%d wantLen=%d", respGz.Header.Get("Content-Encoding"), len(gotGz), len(rawGzip))
	}

	reqBr, _ := http.NewRequest(http.MethodGet, h.client.BridgeBaseURL()+"/br", nil)
	reqBr.Header.Set("X-Ragent-Bridge-Token", h.client.BridgeToken())
	reqBr.Header.Set("Accept-Encoding", "br")
	respBr, err := rawClient.Do(reqBr)
	if err != nil {
		t.Fatalf("br GET failed: %v", err)
	}
	gotBr, _ := io.ReadAll(respBr.Body)
	_ = respBr.Body.Close()
	if respBr.Header.Get("Content-Encoding") != "br" || !bytes.Equal(gotBr, rawBrotli) {
		t.Fatalf("br response modified: ce=%q bytes=%x want=%x", respBr.Header.Get("Content-Encoding"), gotBr, rawBrotli)
	}
}

func TestProbeLivenessPushInvalidationAndBridgeAuth(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	}))
	defer upstream.Close()

	h := startLoopbackHarness(t, upstream.URL, false)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := h.client.WaitConnected(ctx); err != nil {
		t.Fatalf("WaitConnected failed: %v", err)
	}

	// Missing / wrong bridge token must return 403
	httpClient := &http.Client{Timeout: 5 * time.Second}
	noTokResp, err := httpClient.Get(h.client.BridgeBaseURL() + "/ping")
	if err != nil {
		t.Fatalf("missing token GET failed: %v", err)
	}
	_ = noTokResp.Body.Close()
	if noTokResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for missing token, got %d", noTokResp.StatusCode)
	}

	wrongReq, _ := http.NewRequest(http.MethodGet, h.client.BridgeBaseURL()+"/ping", nil)
	wrongReq.Header.Set("X-Ragent-Bridge-Token", strings.Repeat("f", 64))
	wrongResp, err := httpClient.Do(wrongReq)
	if err != nil {
		t.Fatalf("wrong token GET failed: %v", err)
	}
	_ = wrongResp.Body.Close()
	if wrongResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for wrong token, got %d", wrongResp.StatusCode)
	}

	// ProbeLiveness true when open
	if !h.client.ProbeLiveness(5000) {
		t.Fatal("ProbeLiveness expected true when tunnel is open")
	}

	// Push invalidation uni stream (0x03)
	wantPayload := `{"type":"session_invalidated","sessionId":"sess_1","latestSeq":42}`
	if err := h.host.SendPushInvalidation(json.RawMessage(wantPayload)); err != nil {
		t.Fatalf("SendPushInvalidation failed: %v", err)
	}
	select {
	case got := <-h.cb.invalidation:
		if got != wantPayload {
			t.Fatalf("invalidation payload mismatch: got %q want %q", got, wantPayload)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for invalidation callback")
	}

	// ProbeLiveness false after close
	_ = h.client.Close()
	if h.client.ProbeLiveness(1000) {
		t.Fatal("ProbeLiveness expected false after close")
	}
}

func TestWrongCertSha256RejectedAtTLSHandshake(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	h := startLoopbackHarness(t, upstream.URL, true)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	err := h.client.WaitConnected(ctx)
	if err == nil {
		t.Fatal("expected TLS handshake rejection for mismatched certSha256, got nil")
	}
	select {
	case reason := <-h.cb.closedCh:
		if reason == "" {
			t.Fatal("expected non-empty OnClosed reason")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("expected OnClosed callback after TLS pin rejection")
	}
}

func TestRestartICESucceedsInPlaceWithoutDroppingHTTP(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("pong:" + r.URL.Path))
	}))
	defer upstream.Close()

	h := startLoopbackHarness(t, upstream.URL, false)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := h.client.WaitConnected(ctx); err != nil {
		t.Fatalf("WaitConnected failed: %v", err)
	}

	httpClient := &http.Client{Timeout: 10 * time.Second}
	doGet := func(path string) string {
		req, _ := http.NewRequest(http.MethodGet, h.client.BridgeBaseURL()+path, nil)
		req.Header.Set("X-Ragent-Bridge-Token", h.client.BridgeToken())
		resp, err := httpClient.Do(req)
		if err != nil {
			t.Fatalf("GET %s failed: %v", path, err)
		}
		defer resp.Body.Close()
		b, _ := io.ReadAll(resp.Body)
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("GET %s unexpected status %d", path, resp.StatusCode)
		}
		return string(b)
	}

	if got := doGet("/before"); got != "pong:/before" {
		t.Fatalf("unexpected pre-restart response: %q", got)
	}

	if !h.client.RestartICE(10_000) {
		t.Fatal("RestartICE returned false")
	}

	if got := doGet("/after"); got != "pong:/after" {
		t.Fatalf("unexpected post-restart response: %q", got)
	}
}
