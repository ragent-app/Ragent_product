package mobile

import (
	"encoding/json"
	"errors"
	"strings"
	"time"

	"ragent/p2p/internal/quicp2p"
)

// SessionListener receives lifecycle, signaling, and push invalidation callbacks
// from a mobile QUIC-over-ICE Session. All parameter types are gomobile-compatible.
type SessionListener interface {
	OnOutboundSignal(jsonMsg string)
	OnConnected(carrier string)
	OnCarrierChanged(carrier string)
	OnSuspect()
	OnClosed(reason string)
	OnInvalidation(jsonPayload string)
}

type sessionConfig struct {
	IceServers       []quicp2p.ICEServerConfig `json:"iceServers"`
	RelayOnly        bool                      `json:"relayOnly"`
	HandoffID        string                    `json:"handoffId,omitempty"`
	ConnectTimeoutMs int64                     `json:"connectTimeoutMs,omitempty"`
}

// Session wraps quicp2p.ClientSession with a strictly gomobile-bind-compatible API.
type Session struct {
	inner *quicp2p.ClientSession
}

// NewSession validates configJson and constructs a QUIC-over-ICE client session.
func NewSession(configJson string, listener SessionListener) (*Session, error) {
	if listener == nil {
		return nil, errors.New("mobile: listener must not be nil")
	}
	trimmed := strings.TrimSpace(configJson)
	if !strings.HasPrefix(trimmed, "{") {
		return nil, errors.New("mobile: configJson must be a JSON object")
	}
	var parsed sessionConfig
	if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
		return nil, err
	}
	if parsed.ConnectTimeoutMs < 0 {
		return nil, errors.New("mobile: connectTimeoutMs must not be negative")
	}
	if parsed.RelayOnly && len(parsed.IceServers) == 0 {
		return nil, errors.New("mobile: relayOnly requires at least one ICE server")
	}
	client, err := quicp2p.NewClientSession(quicp2p.ClientConfig{
		IceServers:     parsed.IceServers,
		RelayOnly:      parsed.RelayOnly,
		HandoffID:      strings.TrimSpace(parsed.HandoffID),
		ConnectTimeout: time.Duration(parsed.ConnectTimeoutMs) * time.Millisecond,
		Callbacks:      listener,
	})
	if err != nil {
		return nil, err
	}
	return &Session{inner: client}, nil
}

// Start opens the loopback HTTP bridge, creates the ICE agent, emits quic_offer,
// and starts dialing in the background.
func (s *Session) Start() error {
	if s == nil || s.inner == nil {
		return errors.New("mobile: session is nil")
	}
	return s.inner.Start()
}

// HandleSignal delivers an inbound signaling JSON envelope (quic_answer,
// quic_candidate, or quic_restart_answer) to the active session.
func (s *Session) HandleSignal(signalJson string) error {
	if s == nil || s.inner == nil {
		return errors.New("mobile: session is nil")
	}
	return s.inner.HandleSignal(signalJson)
}

// BridgePort returns the local loopback TCP port for the HTTP bridge.
func (s *Session) BridgePort() int64 {
	if s == nil || s.inner == nil {
		return 0
	}
	return s.inner.BridgePort()
}

// BridgeBaseURL returns the http://127.0.0.1:<port> base URL of the HTTP bridge.
func (s *Session) BridgeBaseURL() string {
	if s == nil || s.inner == nil {
		return ""
	}
	return s.inner.BridgeBaseURL()
}

// BridgeToken returns the random hex token required in X-Ragent-Bridge-Token.
func (s *Session) BridgeToken() string {
	if s == nil || s.inner == nil {
		return ""
	}
	return s.inner.BridgeToken()
}

// Carrier returns "p2p", "turn", or "unknown".
func (s *Session) Carrier() string {
	if s == nil || s.inner == nil {
		return "unknown"
	}
	return s.inner.Carrier()
}

// ProbeLiveness sends a dc_ping over QUIC stream 0x02 and waits for dc_pong.
func (s *Session) ProbeLiveness(timeoutMs int64) bool {
	if s == nil || s.inner == nil {
		return false
	}
	return s.inner.ProbeLiveness(timeoutMs)
}

// RestartICE performs an in-place ICE restart and verifies QUIC liveness.
func (s *Session) RestartICE(timeoutMs int64) bool {
	if s == nil || s.inner == nil {
		return false
	}
	return s.inner.RestartICE(timeoutMs)
}

// Close closes the session and all underlying ICE/QUIC/bridge resources.
func (s *Session) Close() error {
	if s == nil || s.inner == nil {
		return nil
	}
	return s.inner.Close()
}
