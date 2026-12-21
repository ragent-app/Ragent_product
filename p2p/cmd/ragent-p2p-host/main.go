package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	cryptorand "crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"math/big"
	"math/rand"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pion/webrtc/v4"

	"ragent/p2p/internal/quicp2p"
)

const maxRequestBodyBytes = 25 << 20
const maxResponseBodyBytes = 8 << 20

type controlMessage struct {
	Type          string          `json:"type"`
	SDP           string          `json:"sdp,omitempty"`
	Candidate     string          `json:"candidate,omitempty"`
	SDPMid        *string         `json:"sdpMid,omitempty"`
	SDPMLineIndex *uint16         `json:"sdpMLineIndex,omitempty"`
	Ufrag         string          `json:"ufrag,omitempty"`
	Pwd           string          `json:"pwd,omitempty"`
	CertSha256    string          `json:"certSha256,omitempty"`
	Alpn          string          `json:"alpn,omitempty"`
	HandoffID     string          `json:"handoffId,omitempty"`
	Payload       json.RawMessage `json:"payload,omitempty"`
}

type iceServerConfig struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

type httpRequest struct {
	ID                   string            `json:"id"`
	Type                 string            `json:"type"`
	Method               string            `json:"method"`
	Path                 string            `json:"path"`
	Headers              map[string]string `json:"headers"`
	BodyBase64           string            `json:"bodyBase64"`
	AcceptResponseStream bool              `json:"acceptResponseStream,omitempty"`
	AcceptBinaryResponse bool              `json:"acceptBinaryResponse,omitempty"`
}

type browserGrantPublicKey struct {
	Kty string `json:"kty"`
	Alg string `json:"alg"`
	Crv string `json:"crv"`
	X   string `json:"x"`
	Y   string `json:"y"`
}

type browserGrant struct {
	Version            int                   `json:"version"`
	Iss                string                `json:"iss"`
	Kid                string                `json:"kid"`
	Aud                string                `json:"aud"`
	Sub                string                `json:"sub"`
	AccountID          string                `json:"accountId"`
	InstanceID         string                `json:"instanceId"`
	ClientID           string                `json:"clientId"`
	ConnectionID       string                `json:"connectionId"`
	EphemeralPublicKey browserGrantPublicKey `json:"ephemeralPublicKey"`
	Permissions        []string              `json:"permissions"`
	JTI                string                `json:"jti"`
	NBF                int64                 `json:"nbf"`
	EXP                int64                 `json:"exp"`
}

type browserPrincipal struct {
	AccountID    string
	InstanceID   string
	ClientID     string
	ConnectionID string
	GrantJTI     string
	Permissions  []string
}

type browserAuthConfig struct {
	issuer     string
	instanceID string
	publicKeys map[string]ed25519.PublicKey
	mu         sync.Mutex
	replayed   map[string]int64
}

type browserAuthSession struct {
	mu         sync.Mutex
	phase      string
	grantToken string
	grant      *browserGrant
	nonce      string
	principal  *browserPrincipal
	timer      *time.Timer
}

type browserAuthMessage struct {
	Type            string `json:"type"`
	Version         int    `json:"version"`
	ConnectionGrant string `json:"connectionGrant"`
	Proof           struct {
		Algorithm string `json:"algorithm"`
		Signature string `json:"signature"`
	} `json:"proof"`
}

func decodeBrowserAuthMessage(data []byte, isString bool, phase string) (browserAuthMessage, error) {
	var message browserAuthMessage
	if !isString {
		if phase != "AUTHENTICATED" {
			return message, errors.New("binary message before authentication")
		}
		return message, nil
	}
	err := json.Unmarshal(data, &message)
	return message, err
}

const browserAuthTimeout = 10 * time.Second
const browserAuthReplayLimit = 4096

func loadBrowserAuthConfig() (*browserAuthConfig, error) {
	if os.Getenv("RAGENT_P2P_BROWSER_AUTH_REQUIRED") != "1" {
		return nil, nil
	}
	publicKeys := map[string]ed25519.PublicKey{}
	if encoded := os.Getenv("RAGENT_P2P_BROWSER_GRANT_TRUSTED_KEYS_JSON"); encoded != "" {
		var keySet map[string]string
		if err := json.Unmarshal([]byte(encoded), &keySet); err != nil {
			return nil, fmt.Errorf("browser grant trusted key set is invalid")
		}
		for keyID, value := range keySet {
			block, _ := pem.Decode([]byte(value))
			if block == nil {
				return nil, fmt.Errorf("browser grant trusted key %s is invalid", keyID)
			}
			parsed, err := x509.ParsePKIXPublicKey(block.Bytes)
			if err != nil {
				return nil, fmt.Errorf("browser grant trusted key %s is invalid: %w", keyID, err)
			}
			key, ok := parsed.(ed25519.PublicKey)
			if !ok {
				return nil, fmt.Errorf("browser grant trusted key %s must be Ed25519", keyID)
			}
			publicKeys[keyID] = key
		}
	} else {
		block, _ := pem.Decode([]byte(os.Getenv("RAGENT_P2P_BROWSER_GRANT_PUBLIC_KEY_PEM")))
		if block == nil {
			return nil, fmt.Errorf("browser grant public key is missing")
		}
		parsed, err := x509.ParsePKIXPublicKey(block.Bytes)
		if err != nil {
			return nil, fmt.Errorf("browser grant public key is invalid: %w", err)
		}
		key, ok := parsed.(ed25519.PublicKey)
		if !ok {
			return nil, fmt.Errorf("browser grant issuer key must be Ed25519")
		}
		keyID := os.Getenv("RAGENT_P2P_BROWSER_GRANT_KEY_ID")
		if keyID == "" {
			return nil, fmt.Errorf("browser grant key id is required")
		}
		publicKeys[keyID] = key
	}
	if len(publicKeys) == 0 {
		return nil, fmt.Errorf("browser grant trusted key set is empty")
	}
	config := &browserAuthConfig{
		issuer:     os.Getenv("RAGENT_P2P_BROWSER_GRANT_ISSUER"),
		instanceID: os.Getenv("RAGENT_P2P_BROWSER_INSTANCE_ID"),
		publicKeys: publicKeys,
		replayed:   map[string]int64{},
	}
	if config.issuer == "" || config.instanceID == "" {
		return nil, fmt.Errorf("browser auth issuer and instance id are required")
	}
	return config, nil
}

func canonicalPayload(value any) ([]byte, error) {
	// encoding/json sorts map keys recursively. The browser grant issuer uses
	// the same lexicographic canonical object ordering.
	var output bytes.Buffer
	encoder := json.NewEncoder(&output)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(value); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(output.Bytes(), []byte{'\n'}), nil
}

func verifyBrowserGrantToken(token string, config *browserAuthConfig) (*browserGrant, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 || parts[0] != "bca1" {
		return nil, fmt.Errorf("malformed browser connection grant")
	}
	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, fmt.Errorf("grant payload encoding is invalid")
	}
	var raw map[string]any
	if err := json.Unmarshal(payloadBytes, &raw); err != nil {
		return nil, fmt.Errorf("grant payload is invalid")
	}
	canonical, err := canonicalPayload(raw)
	if err != nil || !bytes.Equal(canonical, payloadBytes) {
		return nil, fmt.Errorf("grant payload is not canonical")
	}
	var grant browserGrant
	if err := json.Unmarshal(payloadBytes, &grant); err != nil {
		return nil, fmt.Errorf("grant claims are invalid")
	}
	signature, err := base64.RawURLEncoding.DecodeString(parts[2])
	publicKey, ok := config.publicKeys[grant.Kid]
	if err != nil || !ok || !ed25519.Verify(publicKey, []byte("ragent-browser-connection-grant-v1\n"+parts[1]), signature) {
		return nil, fmt.Errorf("grant signature invalid")
	}
	now := time.Now().UnixMilli()
	if grant.Version != 1 || grant.Iss != config.issuer || grant.Aud != "instance:"+config.instanceID ||
		grant.InstanceID != config.instanceID {
		return nil, fmt.Errorf("grant binding invalid")
	}
	if grant.AccountID == "" || grant.ClientID == "" || grant.ConnectionID == "" || grant.JTI == "" ||
		grant.Sub != "account:"+grant.AccountID || len(grant.Permissions) == 0 {
		return nil, fmt.Errorf("grant claims incomplete")
	}
	if grant.EphemeralPublicKey.Kty != "EC" || grant.EphemeralPublicKey.Alg != "P-256" ||
		grant.EphemeralPublicKey.Crv != "P-256" || grant.EphemeralPublicKey.X == "" || grant.EphemeralPublicKey.Y == "" {
		return nil, fmt.Errorf("grant ephemeral key invalid")
	}
	if grant.NBF > now {
		return nil, fmt.Errorf("grant not yet valid")
	}
	if grant.EXP <= now || grant.EXP <= grant.NBF {
		return nil, fmt.Errorf("grant expired")
	}
	return &grant, nil
}

func (config *browserAuthConfig) consumeGrant(jti string, expiresAt int64) bool {
	now := time.Now().UnixMilli()
	config.mu.Lock()
	defer config.mu.Unlock()
	for key, expiry := range config.replayed {
		if expiry <= now {
			delete(config.replayed, key)
		}
	}
	if _, exists := config.replayed[jti]; exists || expiresAt <= now {
		return false
	}
	for len(config.replayed) >= browserAuthReplayLimit {
		for oldest := range config.replayed {
			delete(config.replayed, oldest)
			break
		}
	}
	config.replayed[jti] = expiresAt
	return true
}

func verifyBrowserProof(grant *browserGrant, nonce, encodedSignature string) error {
	signature, err := base64.RawURLEncoding.DecodeString(encodedSignature)
	if err != nil || len(signature) != 64 {
		return fmt.Errorf("browser proof encoding invalid")
	}
	xBytes, err := base64.RawURLEncoding.DecodeString(grant.EphemeralPublicKey.X)
	if err != nil {
		return fmt.Errorf("browser proof public key invalid")
	}
	yBytes, err := base64.RawURLEncoding.DecodeString(grant.EphemeralPublicKey.Y)
	if err != nil {
		return fmt.Errorf("browser proof public key invalid")
	}
	if len(xBytes) != 32 || len(yBytes) != 32 {
		return fmt.Errorf("browser proof public key invalid")
	}
	publicX, publicY := elliptic.Unmarshal(elliptic.P256(), append([]byte{4}, append(xBytes, yBytes...)...))
	if publicX == nil || publicY == nil {
		return fmt.Errorf("browser proof public key invalid")
	}
	publicKey := ecdsa.PublicKey{Curve: elliptic.P256(), X: publicX, Y: publicY}
	hash := sha256.Sum256([]byte(strings.Join([]string{
		"ragent-browser-auth-v1", grant.ConnectionID, grant.InstanceID, grant.JTI, nonce,
	}, "\n")))
	r := new(big.Int).SetBytes(signature[:32])
	s := new(big.Int).SetBytes(signature[32:])
	if !ecdsa.Verify(&publicKey, hash[:], r, s) {
		return fmt.Errorf("browser proof rejected")
	}
	return nil
}

func hashGrantJTI(jti string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(jti)))[:12]
}

func (config *browserAuthConfig) authenticateInit(token string) (*browserGrant, string, error) {
	grant, err := verifyBrowserGrantToken(token, config)
	if err != nil {
		return nil, "", err
	}
	nonceBytes := make([]byte, 24)
	if _, err := cryptorand.Read(nonceBytes); err != nil {
		return nil, "", fmt.Errorf("challenge nonce generation failed")
	}
	return grant, base64.RawURLEncoding.EncodeToString(nonceBytes), nil
}

func (config *browserAuthConfig) authenticateProof(grant *browserGrant, nonce, signature string) (*browserPrincipal, error) {
	if err := verifyBrowserProof(grant, nonce, signature); err != nil {
		return nil, err
	}
	if !config.consumeGrant(grant.JTI, grant.EXP) {
		return nil, fmt.Errorf("grant replayed")
	}
	permissions := append([]string(nil), grant.Permissions...)
	return &browserPrincipal{
		AccountID: grant.AccountID, InstanceID: grant.InstanceID, ClientID: grant.ClientID,
		ConnectionID: grant.ConnectionID, GrantJTI: grant.JTI, Permissions: permissions,
	}, nil
}

func browserAuthMustGate(phase, messageType string) bool {
	return phase != "AUTHENTICATED" && (messageType == "http_request" ||
		strings.HasPrefix(messageType, "http_request_stream_"))
}

type httpResponse struct {
	ID         string            `json:"id"`
	Type       string            `json:"type"`
	Status     int               `json:"status"`
	Headers    map[string]string `json:"headers,omitempty"`
	BodyBase64 string            `json:"bodyBase64,omitempty"`
	Error      string            `json:"error,omitempty"`
	rawBody    []byte
}

type dcKeepaliveFrame struct {
	Type string `json:"type"`
	ID   string `json:"id"`
}

type clientReadyFrame struct {
	Type     string   `json:"type"`
	Version  int      `json:"version"`
	Features []string `json:"features"`
}

type peerPushState struct {
	mu                          sync.Mutex
	isCurrent                   func() bool
	primaryChannel              *webrtc.DataChannel
	primaryResponseSender       *responseSender
	pushInvalidationsNegotiated bool
}

func newPeerPushState(isCurrent func() bool) *peerPushState {
	return &peerPushState{isCurrent: isCurrent}
}

func (p *peerPushState) attachPrimary(channel *webrtc.DataChannel, sender *responseSender) {
	if p == nil || channel == nil || channel.Label() != "ragent-http" {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.primaryChannel = channel
	p.primaryResponseSender = sender
	p.pushInvalidationsNegotiated = false
}

func (p *peerPushState) detachPrimary(channel *webrtc.DataChannel) {
	if p == nil || channel == nil {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.primaryChannel == channel {
		p.primaryChannel = nil
		p.primaryResponseSender = nil
		p.pushInvalidationsNegotiated = false
	}
}

func (p *peerPushState) handleClientReady(channel *webrtc.DataChannel, browserAuth *browserAuthConfig, data []byte) bool {
	var frame clientReadyFrame
	if json.Unmarshal(data, &frame) != nil || frame.Type != "client_ready" {
		return false
	}
	if p == nil || browserAuth != nil || channel == nil || channel.Label() != "ragent-http" {
		return true
	}
	if frame.Version != 1 || !slices.Contains(frame.Features, "dc_push_invalidation_v1") {
		return true
	}
	p.mu.Lock()
	if p.isCurrent != nil && p.isCurrent() && p.primaryChannel == channel {
		p.pushInvalidationsNegotiated = true
	}
	p.mu.Unlock()
	return true
}

func (p *peerPushState) isPushNegotiated() bool {
	if p == nil {
		return false
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.pushInvalidationsNegotiated
}

func (p *peerPushState) sendPushInvalidation(payload json.RawMessage) bool {
	trimmed := bytes.TrimSpace(payload)
	if p == nil || len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) || !json.Valid(trimmed) {
		return false
	}
	p.mu.Lock()
	negotiated := p.pushInvalidationsNegotiated
	sender := p.primaryResponseSender
	isCurrent := p.isCurrent
	p.mu.Unlock()
	if !negotiated || sender == nil || isCurrent == nil || !isCurrent() {
		return false
	}
	frame, err := json.Marshal(struct {
		Type    string          `json:"type"`
		Payload json.RawMessage `json:"payload"`
	}{
		Type:    "dc_push_v1",
		Payload: payload,
	})
	if err != nil {
		return false
	}
	return sender.trySendPush(frame)
}

const maxActiveDataChannels = 6

func serverReadyFeatures(browserAuth ...*browserAuthConfig) []string {
	features := []string{
		"http_request_stream_v1",
		"http_request_stream_v2",
		"http_request_binary_chunks_v3",
		"http_response_stream_v1",
		"http_response_binary_v2",
		"http_bulk_channel_v1",
		"http_bg_channel_v1",
		"dc_keepalive_v1",
	}
	if len(browserAuth) == 0 || browserAuth[0] == nil {
		features = append(features, "dc_push_invalidation_v1")
	}
	return features
}

func handleKeepalivePing(data []byte, sendText func(string) error) (bool, error) {
	var ping dcKeepaliveFrame
	if err := json.Unmarshal(data, &ping); err != nil || ping.Type != "dc_ping" {
		return false, nil
	}
	if ping.ID == "" {
		return true, nil
	}
	encoded, err := json.Marshal(dcKeepaliveFrame{Type: "dc_pong", ID: ping.ID})
	if err != nil {
		return true, err
	}
	return true, sendText(string(encoded))
}

var outputMu sync.Mutex

func emit(value any) {
	outputMu.Lock()
	defer outputMu.Unlock()
	encoded, _ := json.Marshal(value)
	fmt.Println(string(encoded))
}

// peerConnectionConfiguration makes the network boundary explicit. Owner
// trusted_device connections with RAGENT_P2P_RELAY_ONLY=0 use
// ICETransportPolicyAll so local host/srflx and TURN relay candidates race in
// a single PeerConnection. Browser auth and relay-only policies force
// ICETransportPolicyRelay.
func peerConnectionConfiguration(iceServers []webrtc.ICEServer, relayOnly bool) webrtc.Configuration {
	config := webrtc.Configuration{
		ICEServers:         iceServers,
		ICETransportPolicy: webrtc.ICETransportPolicyAll,
	}
	if relayOnly {
		config.ICETransportPolicy = webrtc.ICETransportPolicyRelay
	}
	return config
}

// relayOnlyPolicy enforces TURN-only ICE when RAGENT_P2P_RELAY_ONLY=1 or
// browserAuth != nil (ephemeral browser sessions never expose host/WAN IPs).
// When RAGENT_P2P_RELAY_ONLY=0 and browserAuth == nil, ICETransportPolicyAll is
// preserved even when iceServers only contain turn:/turns: URLs. Legacy callers
// without RAGENT_P2P_RELAY_ONLY still stay on TURN when only TURN URLs exist.
func relayOnlyPolicy(iceServers []webrtc.ICEServer, flag string, browserAuth ...*browserAuthConfig) (bool, error) {
	if flag != "" && flag != "0" && flag != "1" {
		return false, fmt.Errorf("RAGENT_P2P_RELAY_ONLY is invalid")
	}
	if len(browserAuth) > 0 && browserAuth[0] != nil {
		return true, nil
	}
	if flag == "1" {
		return true, nil
	}
	if flag == "0" {
		return false, nil
	}
	hasURL := false
	for _, server := range iceServers {
		for _, value := range server.URLs {
			hasURL = true
			value = strings.ToLower(strings.TrimSpace(value))
			if !strings.HasPrefix(value, "turn:") && !strings.HasPrefix(value, "turns:") {
				return false, nil
			}
		}
	}
	return hasURL, nil
}

// Deterministic DataChannel fault injection (env-gated, off by default). These
// simulate packet loss / high latency on the WebRTC DataChannel path from the
// client's perspective: a dropped request is never answered (client times out);
// a delayed response arrives late.
type faultConfig struct {
	dropRate   float64 // [0,1] probabilistic drop rate
	dropFirstN int64   // deterministically drop the first N requests
	delayMs    int     // delay each response by this many ms
}

var (
	fault     = parseFaultConfig()
	dropCount atomic.Int64
)

func parseFaultConfig() faultConfig {
	cfg := faultConfig{}
	if v := os.Getenv("RAGENT_P2P_FAULT_DROP_RATE"); v != "" {
		if f, err := strconv.ParseFloat(v, 64); err == nil && f >= 0 && f <= 1 {
			cfg.dropRate = f
		}
	}
	if v := os.Getenv("RAGENT_P2P_FAULT_DROP_FIRST_N"); v != "" {
		if n, err := strconv.ParseInt(v, 10, 64); err == nil && n >= 0 {
			cfg.dropFirstN = n
		}
	}
	if v := os.Getenv("RAGENT_P2P_FAULT_DELAY_MS"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 0 {
			cfg.delayMs = n
		}
	}
	return cfg
}

// shouldDrop reports whether this inbound request should be dropped (simulating
// DataChannel packet loss). Thread-safe via atomic counter.
func (f *faultConfig) shouldDrop() bool {
	if f.dropFirstN > 0 {
		n := dropCount.Add(1)
		if n <= f.dropFirstN {
			return true
		}
	}
	if f.dropRate > 0 && rand.Float64() < f.dropRate {
		return true
	}
	return false
}

func proxyRequest(localBase string, request httpRequest, principals ...*browserPrincipal) httpResponse {
	return proxyRequestBody(localBase, request, nil, -1, principals...)
}

func proxyRequestBody(localBase string, request httpRequest, streamedBody io.Reader, streamedLength int64,
	principals ...*browserPrincipal) httpResponse {
	var principal *browserPrincipal
	if len(principals) > 0 {
		principal = principals[0]
	}
	method := strings.ToUpper(strings.TrimSpace(request.Method))
	if method == "" {
		method = http.MethodGet
	}
	path := request.Path
	if !strings.HasPrefix(path, "/") {
		return httpResponse{ID: request.ID, Type: "http_response", Error: "invalid path"}
	}
	var body io.Reader
	contentLength := int64(-1)
	if streamedBody != nil {
		if streamedLength < 0 || streamedLength > maxRequestBodyBytes {
			return httpResponse{ID: request.ID, Type: "http_response", Error: "invalid streamed request body"}
		}
		body = streamedBody
		contentLength = streamedLength
	} else {
		decoded, err := base64.StdEncoding.DecodeString(request.BodyBase64)
		if err != nil || len(decoded) > maxRequestBodyBytes {
			return httpResponse{ID: request.ID, Type: "http_response", Error: "invalid request body"}
		}
		body = bytes.NewReader(decoded)
		contentLength = int64(len(decoded))
	}
	req, err := http.NewRequest(method, strings.TrimRight(localBase, "/")+path, body)
	if err != nil {
		return httpResponse{ID: request.ID, Type: "http_response", Error: err.Error()}
	}
	req.ContentLength = contentLength
	manualAssetRedirect := false
	for key, value := range request.Headers {
		lower := strings.ToLower(key)
		if lower == "x-ragent-asset-redirect" && value == "manual" {
			manualAssetRedirect = true
		}
		if lower == "host" || lower == "connection" || lower == "upgrade" || lower == "x-ragent-asset-redirect" ||
			(principal != nil && (lower == "authorization" || strings.HasPrefix(lower, "x-ragent-browser-"))) {
			continue
		}
		req.Header.Set(key, value)
	}
	if principal != nil {
		req.Header.Set("X-Ragent-Browser-Principal", "browser")
		req.Header.Set("X-Ragent-Browser-Account-Id", principal.AccountID)
		req.Header.Set("X-Ragent-Browser-Instance-Id", principal.InstanceID)
		req.Header.Set("X-Ragent-Browser-Client-Id", principal.ClientID)
		req.Header.Set("X-Ragent-Browser-Connection-Id", principal.ConnectionID)
		req.Header.Set("X-Ragent-Browser-Grant-Jti", principal.GrantJTI)
		req.Header.Set("X-Ragent-Browser-Permissions", strings.Join(principal.Permissions, ","))
	}
	isUploadChunk := method == http.MethodPatch && strings.HasPrefix(path, "/api/assets/fasset_") && strings.HasSuffix(path, "/upload")
	isUploadCheckpoint := method == http.MethodGet && strings.HasPrefix(path, "/api/assets/fasset_") && strings.HasSuffix(path, "/upload-checkpoint")
	timeout := 60 * time.Second
	if isUploadChunk {
		// Exceed the control server's 150-second chunk deadline while staying
		// below the carrier's 180-second deadline, leaving time for a response.
		timeout = 165 * time.Second
	} else if tail, ok := strings.CutPrefix(req.URL.Path, "/api/responsibilities/voice/sessions/"); ok && method == http.MethodPost {
		// The original answer and its in-flight additions share this route.
		// Allow 90s of inference plus setup within the browser's 120s budget.
		if session, action, _ := strings.Cut(tail, "/"); session != "" && action == "turn" {
			timeout = 115 * time.Second
		}
	}
	client := &http.Client{Timeout: timeout}
	// Asset redirects contain signed storage URLs. Return them to the authenticated
	// client rather than forwarding local credentials or principal headers.
	if method == http.MethodGet && manualAssetRedirect && strings.HasPrefix(req.URL.Path, "/api/assets/fasset_") && strings.HasSuffix(req.URL.Path, "/download") {
		client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	}
	response, err := client.Do(req)
	if err != nil {
		if isUploadChunk || isUploadCheckpoint {
			if errors.Is(err, context.DeadlineExceeded) {
				return httpResponse{ID: request.ID, Type: "http_response", Error: "asset_upload_local_timeout"}
			}
			return httpResponse{ID: request.ID, Type: "http_response", Error: "asset_upload_local_transport"}
		}
		return httpResponse{ID: request.ID, Type: "http_response", Error: err.Error()}
	}
	defer response.Body.Close()
	limited := io.LimitReader(response.Body, maxResponseBodyBytes+1)
	responseBody, err := io.ReadAll(limited)
	if err != nil || len(responseBody) > maxResponseBodyBytes {
		return httpResponse{ID: request.ID, Type: "http_response", Error: "response body too large"}
	}
	headers := map[string]string{}
	for key, values := range response.Header {
		if len(values) > 0 {
			headers[key] = values[0]
		}
	}
	if request.AcceptBinaryResponse {
		return httpResponse{ID: request.ID, Type: "http_response", Status: response.StatusCode, Headers: headers, rawBody: responseBody}
	}
	return httpResponse{ID: request.ID, Type: "http_response", Status: response.StatusCode, Headers: headers, BodyBase64: base64.StdEncoding.EncodeToString(responseBody)}
}

func attachDataChannel(
	channel *webrtc.DataChannel,
	localBase string,
	browserAuth *browserAuthConfig,
	activeChannels *atomic.Int32,
	isCurrentPeer func() bool,
	emitEvent func(any),
	pushStates ...*peerPushState,
) {
	if !isCurrentPeer() {
		_ = channel.Close()
		return
	}
	var pushState *peerPushState
	if len(pushStates) > 0 {
		pushState = pushStates[0]
	}
	// Bound per-peer stream assemblers even when a peer opens channels with
	// arbitrary labels. Three channels (ragent-http, ragent-http-bulk,
	// ragent-http-bg) are normally used; extra slots allow secondary channels
	// to reconnect while their predecessors finish closing.
	if activeChannels.Add(1) > maxActiveDataChannels {
		activeChannels.Add(-1)
		_ = channel.Close()
		return
	}
	authSession := &browserAuthSession{phase: "AUTHENTICATING"}
	streamAssembler := newRequestStreamAssembler()
	bodyStreamAssembler := newRequestBodyStreamAssembler()
	responseSender := newResponseSender(channel, isCurrentPeer)
	pushState.attachPrimary(channel, responseSender)
	channel.OnClose(func() {
		if authSession.timer != nil {
			authSession.timer.Stop()
		}
		streamAssembler.close()
		bodyStreamAssembler.close()
		pushState.detachPrimary(channel)
		remaining := activeChannels.Add(-1)
		if isCurrentPeer() && emitEvent != nil {
			emitEvent(map[string]any{
				"type":           "datachannel_close",
				"label":          channel.Label(),
				"activeChannels": remaining,
			})
		}
	})
	if browserAuth != nil {
		fmt.Fprintf(os.Stderr, "browser_auth event=datachannel_open state=AUTHENTICATING\n")
		authSession.timer = time.AfterFunc(browserAuthTimeout, func() {
			if !isCurrentPeer() {
				return
			}
			authSession.mu.Lock()
			defer authSession.mu.Unlock()
			if authSession.phase != "AUTHENTICATED" {
				fmt.Fprintf(os.Stderr, "browser_auth event=auth_rejected reason=auth_timeout\n")
				_ = channel.Close()
			}
		})
	}
	channel.OnOpen(func() {
		if !isCurrentPeer() {
			return
		}
		if emitEvent != nil {
			emitEvent(map[string]any{
				"type":           "datachannel_open",
				"label":          channel.Label(),
				"activeChannels": activeChannels.Load(),
			})
		}
		fmt.Fprintf(os.Stderr, "[p2p-host] datachannel_open label=%s\n", channel.Label())
		ready := map[string]any{"type": "server_ready", "version": 1,
			"features": serverReadyFeatures(browserAuth)}
		if browserAuth != nil {
			ready["auth"] = "client_auth_v1"
			fmt.Fprintf(os.Stderr, "browser_auth event=auth_challenge_sent state=AUTHENTICATING\n")
		}
		encoded, _ := json.Marshal(ready)
		_ = channel.SendText(string(encoded))
	})
	channel.OnMessage(func(message webrtc.DataChannelMessage) {
		if !isCurrentPeer() {
			return
		}
		fmt.Fprintf(os.Stderr, "[p2p-host] datachannel_message bytes=%d binary=%t\n", len(message.Data), message.IsString == false)
		var frameType struct {
			Type string `json:"type"`
		}
		_ = json.Unmarshal(message.Data, &frameType)
		streamRequestID := ""
		if browserAuth != nil {
			authSession.mu.Lock()
			defer authSession.mu.Unlock()
			authMessage, err := decodeBrowserAuthMessage(message.Data, message.IsString, authSession.phase)
			if err != nil {
				fmt.Fprintf(os.Stderr, "browser_auth event=auth_rejected reason=malformed_message\n")
				_ = channel.Close()
				return
			}
			if authSession.phase != "AUTHENTICATED" {
				if browserAuthMustGate(authSession.phase, authMessage.Type) {
					fmt.Fprintf(os.Stderr, "browser_auth event=auth_rejected reason=http_before_auth\n")
					_ = channel.Close()
					return
				}
				switch authMessage.Type {
				case "client_auth_init_v1":
					if authMessage.Version != 1 || authMessage.ConnectionGrant == "" || authSession.grant != nil {
						fmt.Fprintf(os.Stderr, "browser_auth event=auth_rejected reason=unsupported_or_duplicate_init\n")
						_ = channel.Close()
						return
					}
					grant, nonce, err := browserAuth.authenticateInit(authMessage.ConnectionGrant)
					if err != nil {
						fmt.Fprintf(os.Stderr, "browser_auth event=auth_rejected reason=%s\n", err.Error())
						_ = channel.Close()
						return
					}
					authSession.grantToken, authSession.grant, authSession.nonce = authMessage.ConnectionGrant, grant, nonce
					challenge := map[string]any{"type": "server_challenge", "version": 1, "connectionId": grant.ConnectionID, "instanceId": grant.InstanceID, "grantJti": grant.JTI, "serverNonce": nonce}
					encoded, _ := json.Marshal(challenge)
					_ = channel.SendText(string(encoded))
					fmt.Fprintf(os.Stderr, "browser_auth event=auth_challenge_sent connectionId=%s grantJtiPrefix=%s\n", grant.ConnectionID, hashGrantJTI(grant.JTI))
					return
				case "client_auth_v1":
					if authMessage.Version != 1 || authSession.grant == nil || authMessage.ConnectionGrant != authSession.grantToken || authMessage.Proof.Algorithm != "ES256" {
						fmt.Fprintf(os.Stderr, "browser_auth event=auth_rejected reason=unsupported_auth_version\n")
						_ = channel.Close()
						return
					}
					principal, err := browserAuth.authenticateProof(authSession.grant, authSession.nonce, authMessage.Proof.Signature)
					if err != nil {
						fmt.Fprintf(os.Stderr, "browser_auth event=auth_rejected reason=%s\n", err.Error())
						_ = channel.Close()
						return
					}
					authSession.principal, authSession.phase = principal, "AUTHENTICATED"
					if authSession.timer != nil {
						authSession.timer.Stop()
					}
					_ = channel.SendText(`{"type":"auth_ok","version":1,"principal":{"type":"browser","scope":"remote.read.health"}}`)
					fmt.Fprintf(os.Stderr, "browser_auth event=browser_authenticated connectionId=%s grantJtiPrefix=%s\n", principal.ConnectionID, hashGrantJTI(principal.GrantJTI))
					return
				default:
					fmt.Fprintf(os.Stderr, "browser_auth event=auth_rejected reason=http_before_auth_or_unknown_message\n")
					_ = channel.Close()
					return
				}
			}
		}
		if !message.IsString {
			id, err := bodyStreamAssembler.addBinary(message.Data)
			if err != nil && id != "" {
				encoded, _ := json.Marshal(httpResponse{ID: id, Type: "http_response", Error: "invalid request stream chunk"})
				_ = channel.SendText(string(encoded))
			}
			return
		}
		if frameType.Type == "dc_ping" {
			_, _ = handleKeepalivePing(message.Data, channel.SendText)
			return
		}
		if frameType.Type == "client_ready" {
			_ = pushState.handleClientReady(channel, browserAuth, message.Data)
			return
		}
		switch frameType.Type {
		case "http_request_stream_v2_init":
			var frame httpRequestStreamV2Init
			if err := json.Unmarshal(message.Data, &frame); err != nil {
				return
			}
			if err := bodyStreamAssembler.begin(frame); err != nil {
				encoded, _ := json.Marshal(httpResponse{ID: frame.ID, Type: "http_response", Error: "invalid request stream metadata"})
				_ = channel.SendText(string(encoded))
			}
			return
		case "http_request_stream_v2_chunk":
			var frame httpRequestStreamV2Chunk
			if err := json.Unmarshal(message.Data, &frame); err != nil {
				return
			}
			if err := bodyStreamAssembler.add(frame); err != nil {
				encoded, _ := json.Marshal(httpResponse{ID: frame.ID, Type: "http_response", Error: "invalid request stream chunk"})
				_ = channel.SendText(string(encoded))
			}
			return
		case "http_request_stream_v2_abort":
			var frame struct {
				ID string `json:"id"`
			}
			if json.Unmarshal(message.Data, &frame) == nil {
				bodyStreamAssembler.abort(frame.ID)
			}
			return
		case "http_request_stream_v2_end":
			var frame httpRequestStreamV2End
			if err := json.Unmarshal(message.Data, &frame); err != nil {
				return
			}
			request, body, length, err := bodyStreamAssembler.finish(frame)
			if err != nil {
				encoded, _ := json.Marshal(httpResponse{ID: frame.ID, Type: "http_response", Error: "request stream verification failed"})
				_ = channel.SendText(string(encoded))
				return
			}
			if fault.shouldDrop() {
				_ = body.Close()
				return
			}
			go func() {
				defer body.Close()
				var principal *browserPrincipal
				if browserAuth != nil {
					authSession.mu.Lock()
					principal = authSession.principal
					authSession.mu.Unlock()
				}
				response := proxyRequestBody(localBase, request, body, length, principal)
				if fault.delayMs > 0 {
					time.Sleep(time.Duration(fault.delayMs) * time.Millisecond)
				}
				if isCurrentPeer() {
					if err := responseSender.send(request, response); err != nil {
						fmt.Fprintf(os.Stderr, "[p2p-host] response_send_failed category=stream_or_channel\n")
					}
				}
			}()
			return
		}
		if frameType.Type == "http_request_stream_v1" {
			var frame httpRequestStreamFrame
			if err := json.Unmarshal(message.Data, &frame); err != nil {
				return
			}
			payload, complete, err := streamAssembler.add(frame)
			if err != nil {
				encoded, _ := json.Marshal(httpResponse{ID: frame.ID, Type: "http_response", Error: "invalid request stream"})
				_ = channel.SendText(string(encoded))
				return
			}
			if !complete {
				return
			}
			streamRequestID = frame.ID
			message.Data = payload
		}
		var request httpRequest
		if err := json.Unmarshal(message.Data, &request); err != nil || request.Type != "http_request" || request.ID == "" {
			fmt.Fprintf(os.Stderr, "[p2p-host] datachannel_message_decode_failed err=%v type=%s id=%s\n", err, request.Type, request.ID)
			return
		}
		if streamRequestID != "" && request.ID != streamRequestID {
			encoded, _ := json.Marshal(httpResponse{ID: streamRequestID, Type: "http_response", Error: "request stream identity mismatch"})
			_ = channel.SendText(string(encoded))
			return
		}
		fmt.Fprintf(os.Stderr, "[p2p-host] http_request id=%s method=%s path=%s\n", request.ID, request.Method, request.Path)
		if fault.shouldDrop() {
			// Simulate DataChannel packet loss: the request is never answered.
			return
		}
		go func() {
			var principal *browserPrincipal
			if browserAuth != nil {
				authSession.mu.Lock()
				principal = authSession.principal
				authSession.mu.Unlock()
			}
			response := proxyRequest(localBase, request, principal)
			fmt.Fprintf(os.Stderr, "[p2p-host] http_response id=%s status=%d error=%s\n", response.ID, response.Status, response.Error)
			if fault.delayMs > 0 {
				time.Sleep(time.Duration(fault.delayMs) * time.Millisecond)
			}
			if isCurrentPeer() {
				if err := responseSender.send(request, response); err != nil {
					fmt.Fprintf(os.Stderr, "[p2p-host] response_send_failed category=stream_or_channel\n")
				}
			}
		}()
	})
}

func main() {
	if os.Getenv("RAGENT_P2P_PROVIDER_SYNC") == "1" {
		if err := runProviderSyncPeer(); err != nil {
			fmt.Fprintln(os.Stderr, "provider sync peer failed:", err)
			os.Exit(1)
		}
		return
	}
	localBase := os.Getenv("RAGENT_P2P_LOCAL_BASE_URL")
	if localBase == "" {
		localBase = "http://127.0.0.1:7690"
	}
	stunURL := os.Getenv("RAGENT_P2P_STUN_URL")
	if stunURL == "" {
		stunURL = "stun:stun.l.google.com:19302"
	}

	iceServers := []webrtc.ICEServer{{URLs: []string{stunURL}}}
	quicICEServers := []quicp2p.ICEServerConfig{{URLs: []string{stunURL}}}
	if encoded := os.Getenv("RAGENT_P2P_ICE_SERVERS_JSON"); encoded != "" {
		var configured []iceServerConfig
		if err := json.Unmarshal([]byte(encoded), &configured); err != nil || len(configured) == 0 {
			panic("RAGENT_P2P_ICE_SERVERS_JSON is invalid")
		}
		iceServers = make([]webrtc.ICEServer, 0, len(configured))
		quicICEServers = make([]quicp2p.ICEServerConfig, 0, len(configured))
		for _, server := range configured {
			if len(server.URLs) == 0 {
				panic("configured ICE server has no URLs")
			}
			iceServers = append(iceServers, webrtc.ICEServer{URLs: server.URLs, Username: server.Username, Credential: server.Credential})
			quicICEServers = append(quicICEServers, quicp2p.ICEServerConfig{URLs: server.URLs, Username: server.Username, Credential: server.Credential})
		}
	}
	browserAuth, err := loadBrowserAuthConfig()
	if err != nil {
		panic(err)
	}
	// Current agents forward the policy explicitly. Ephemeral browser auth and
	// legacy TURN-only callers remain locked to relay-only ICE.
	relayOnly, err := relayOnlyPolicy(iceServers, os.Getenv("RAGENT_P2P_RELAY_ONLY"), browserAuth)
	if err != nil {
		panic(err)
	}
	runHostSignalLoop(os.Stdin, localBase, iceServers, quicICEServers, relayOnly, browserAuth, false, emit)
}

func runHostSignalLoop(
	in io.Reader,
	localBase string,
	iceServers []webrtc.ICEServer,
	quicICEServers []quicp2p.ICEServerConfig,
	relayOnly bool,
	browserAuth *browserAuthConfig,
	includeLoopback bool,
	emitFn func(any),
) {
	if emitFn == nil {
		emitFn = emit
	}
	var webrtcSetting webrtc.SettingEngine
	webrtcSetting.SetICETimeouts(30*time.Second, 60*time.Second, 5*time.Second)
	if includeLoopback {
		webrtcSetting.SetIncludeLoopbackCandidate(true)
	}
	webrtcAPI := webrtc.NewAPI(webrtc.WithSettingEngine(webrtcSetting))
	config := peerConnectionConfiguration(iceServers, relayOnly)
	// A mobile app restart creates a new SDP offer. A Pion PeerConnection is
	// deliberately single-negotiation in this host: it cannot safely accept a
	// new remote offer after its previous data channel has closed. Keep the
	// current peer replaceable so reconnecting the app never leaves the host
	// adding fresh ICE candidates to a stale, closed connection.
	var peer *webrtc.PeerConnection
	var pushState *peerPushState
	var quicSession *quicp2p.HostSession
	var peerGeneration atomic.Uint64
	createPeer := func() (*webrtc.PeerConnection, *peerPushState, error) {
		createdPeer, err := webrtcAPI.NewPeerConnection(config)
		if err != nil {
			return nil, nil, err
		}
		generation := peerGeneration.Add(1)
		isCurrentPeer := func() bool { return peerGeneration.Load() == generation }
		var activeChannels atomic.Int32
		createdPushState := newPeerPushState(isCurrentPeer)

		createdPeer.OnICECandidate(func(candidate *webrtc.ICECandidate) {
			if !isCurrentPeer() {
				return
			}
			if candidate == nil {
				emitFn(controlMessage{Type: "ice_complete"})
				return
			}
			value := candidate.ToJSON()
			emitFn(controlMessage{Type: "candidate", Candidate: value.Candidate, SDPMid: value.SDPMid, SDPMLineIndex: value.SDPMLineIndex})
		})
		createdPeer.OnConnectionStateChange(func(state webrtc.PeerConnectionState) {
			if isCurrentPeer() {
				emitFn(map[string]any{"type": "state", "state": state.String()})
			}
		})
		createdPeer.OnICEConnectionStateChange(func(state webrtc.ICEConnectionState) {
			if isCurrentPeer() {
				fmt.Fprintf(os.Stderr, "[p2p-host] ice_connection_state=%s\n", state.String())
			}
		})
		createdPeer.OnDataChannel(func(channel *webrtc.DataChannel) {
			attachDataChannel(channel, localBase, browserAuth, &activeChannels, isCurrentPeer, emitFn, createdPushState)
		})
		return createdPeer, createdPushState, nil
	}
	defer func() {
		peerGeneration.Add(1)
		if peer != nil {
			_ = peer.Close()
		}
		if quicSession != nil {
			_ = quicSession.Close()
		}
	}()

	scanner := bufio.NewScanner(in)
	scanner.Buffer(make([]byte, 64*1024), 2<<20)
	for scanner.Scan() {
		var message controlMessage
		if json.Unmarshal(scanner.Bytes(), &message) != nil {
			continue
		}
		switch message.Type {
		case "offer":
			// A new offer always starts a new P2P session. Incrementing the
			// generation before closing the old peer prevents delayed callbacks
			// (notably stale ICE candidates) from being sent to the new mobile
			// session.
			nextPeer, nextPushState, err := createPeer()
			if err != nil {
				fmt.Fprintf(os.Stderr, "[p2p-host] peer rebuild failed err=%v\n", err)
				continue
			}
			previousPeer := peer
			previousQuic := quicSession
			peer = nextPeer
			pushState = nextPushState
			quicSession = nil
			if previousPeer != nil {
				_ = previousPeer.Close()
			}
			if previousQuic != nil {
				_ = previousQuic.Close()
			}
			if peer.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeOffer, SDP: message.SDP}) != nil {
				_ = peer.Close()
				peer = nil
				pushState = nil
				peerGeneration.Add(1)
				continue
			}
			answer, err := peer.CreateAnswer(nil)
			if err != nil {
				continue
			}
			if peer.SetLocalDescription(answer) != nil {
				continue
			}
			emitFn(controlMessage{Type: "answer", SDP: answer.SDP})
		case "ice_restart_offer":
			if peer == nil || peer.ConnectionState() == webrtc.PeerConnectionStateClosed || peer.ConnectionState() == webrtc.PeerConnectionStateFailed {
				fmt.Fprintf(os.Stderr, "[p2p-host] ice_restart_offer ignored: no active peer\n")
				continue
			}
			if err := peer.SetRemoteDescription(webrtc.SessionDescription{Type: webrtc.SDPTypeOffer, SDP: message.SDP}); err != nil {
				fmt.Fprintf(os.Stderr, "[p2p-host] ice_restart SetRemoteDescription failed: %v\n", err)
				continue
			}
			answer, err := peer.CreateAnswer(nil)
			if err != nil {
				fmt.Fprintf(os.Stderr, "[p2p-host] ice_restart CreateAnswer failed: %v\n", err)
				continue
			}
			if err := peer.SetLocalDescription(answer); err != nil {
				fmt.Fprintf(os.Stderr, "[p2p-host] ice_restart SetLocalDescription failed: %v\n", err)
				continue
			}
			emitFn(controlMessage{Type: "answer", SDP: answer.SDP})
		case "candidate":
			if peer != nil {
				if err := peer.AddICECandidate(webrtc.ICECandidateInit{Candidate: message.Candidate, SDPMid: message.SDPMid, SDPMLineIndex: message.SDPMLineIndex}); err != nil {
					fmt.Fprintf(os.Stderr, "[p2p-host] AddICECandidate error: %v\n", err)
				}
			}
		case "quic_offer":
			if browserAuth != nil {
				fmt.Fprintf(os.Stderr, "[p2p-host] quic_offer rejected: browser_auth active\n")
				continue
			}
			generation := peerGeneration.Add(1)
			isCurrent := func() bool { return peerGeneration.Load() == generation }
			if peer != nil {
				_ = peer.Close()
				peer = nil
				pushState = nil
			}
			if quicSession != nil {
				_ = quicSession.Close()
				quicSession = nil
			}
			nextQuic, err := quicp2p.StartHostSession(context.Background(), quicp2p.HostSessionConfig{
				LocalBase:       localBase,
				IceServers:      quicICEServers,
				RelayOnly:       relayOnly,
				IncludeLoopback: includeLoopback,
				Emit: func(value any) {
					if isCurrent() {
						emitFn(value)
					}
				},
			}, quicp2p.SignalMessage{
				Type:       message.Type,
				Ufrag:      message.Ufrag,
				Pwd:        message.Pwd,
				CertSha256: message.CertSha256,
				ALPN:       message.Alpn,
				HandoffID:  message.HandoffID,
			})
			if err != nil {
				fmt.Fprintf(os.Stderr, "[p2p-host] quic_offer start failed: %v\n", err)
				peerGeneration.Add(1)
				continue
			}
			quicSession = nextQuic
		case "quic_restart_offer":
			if browserAuth != nil {
				fmt.Fprintf(os.Stderr, "[p2p-host] quic_restart_offer rejected: browser_auth active\n")
				continue
			}
			if quicSession == nil {
				fmt.Fprintf(os.Stderr, "[p2p-host] quic_restart_offer ignored: no active quic session\n")
				continue
			}
			if err := quicSession.HandleRestartOffer(quicp2p.SignalMessage{
				Type:      message.Type,
				Ufrag:     message.Ufrag,
				Pwd:       message.Pwd,
				HandoffID: message.HandoffID,
			}); err != nil {
				fmt.Fprintf(os.Stderr, "[p2p-host] quic_restart_offer failed: %v\n", err)
			}
		case "quic_candidate":
			if browserAuth != nil || quicSession == nil {
				continue
			}
			if err := quicSession.AddRemoteCandidate(message.Candidate); err != nil {
				fmt.Fprintf(os.Stderr, "[p2p-host] quic AddRemoteCandidate error: %v\n", err)
			}
		case "push_invalidation":
			if browserAuth == nil {
				if pushState != nil {
					pushState.sendPushInvalidation(message.Payload)
				}
				if quicSession != nil {
					_ = quicSession.SendPushInvalidation(message.Payload)
				}
			}
		}
	}
}
