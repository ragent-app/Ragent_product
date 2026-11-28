package quicp2p

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pion/ice/v4"
	"github.com/quic-go/quic-go"
)

// HostSessionConfig configures a host-side QUIC-over-ICE session.
type HostSessionConfig struct {
	LocalBase       string
	IceServers      []ICEServerConfig
	RelayOnly       bool
	IncludeLoopback bool
	Emit            func(any)
}

// HostSession terminates one remote mobile QUIC-over-ICE session and proxies
// streams against LocalBase.
type HostSession struct {
	localBase       string
	identity        *PinnedIdentity
	agent           *ice.Agent
	includeLoopback bool
	emitFn          func(any)
	httpTransport   *http.Transport
	httpClient      *http.Client

	ctx    context.Context
	cancel context.CancelFunc

	mu         sync.Mutex
	restartMu  sync.Mutex
	pktConn    *icePacketConn
	transport  *quic.Transport
	listener   *quic.Listener
	qConn      *quic.Conn
	opened     atomic.Bool
	closed     atomic.Bool
	closeOnce  sync.Once
}

// StartHostSession validates offer, starts ICE gathering, emits quic_answer, and
// awaits the QUIC connection in the background.
func StartHostSession(ctx context.Context, cfg HostSessionConfig, offer SignalMessage) (*HostSession, error) {
	if offer.Type != "quic_offer" {
		return nil, errors.New("quicp2p: expected quic_offer")
	}
	if strings.TrimSpace(offer.Ufrag) == "" || strings.TrimSpace(offer.Pwd) == "" {
		return nil, errors.New("quicp2p: quic_offer missing ICE credentials")
	}
	if !IsValidSHA256Fingerprint(offer.CertSha256) {
		return nil, errors.New("quicp2p: quic_offer invalid certSha256 fingerprint")
	}
	if offer.ALPN != "" && offer.ALPN != ALPN {
		return nil, errors.New("quicp2p: quic_offer ALPN mismatch")
	}
	if strings.TrimSpace(cfg.LocalBase) == "" {
		return nil, errors.New("quicp2p: local base URL is required")
	}

	identity, err := NewPinnedIdentity()
	if err != nil {
		return nil, err
	}
	agentCfg, err := BuildAgentConfig(cfg.IceServers, cfg.RelayOnly, "", "")
	if err != nil {
		return nil, err
	}
	agentCfg.IncludeLoopback = cfg.IncludeLoopback

	agent, err := ice.NewAgent(agentCfg)
	if err != nil {
		return nil, err
	}
	localUfrag, localPwd, err := agent.GetLocalUserCredentials()
	if err != nil {
		_ = agent.Close()
		return nil, err
	}

	if ctx == nil {
		ctx = context.Background()
	}
	sessionCtx, cancel := context.WithCancel(ctx)
	httpTransport := &http.Transport{
		DisableCompression:    true,
		MaxIdleConns:          32,
		MaxIdleConnsPerHost:   32,
		IdleConnTimeout:       90 * time.Second,
		ResponseHeaderTimeout: 165 * time.Second,
	}
	httpClient := &http.Client{
		Transport: httpTransport,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}

	s := &HostSession{
		localBase:       strings.TrimRight(cfg.LocalBase, "/"),
		identity:        identity,
		agent:           agent,
		includeLoopback: cfg.IncludeLoopback,
		emitFn:          cfg.Emit,
		httpTransport:   httpTransport,
		httpClient:      httpClient,
		ctx:             sessionCtx,
		cancel:          cancel,
	}

	if err := agent.OnCandidate(func(cand ice.Candidate) {
		if cand == nil || s.closed.Load() {
			return
		}
		if ShouldFilterHostCandidate(cand, s.includeLoopback) {
			return
		}
		s.emit(SignalMessage{
			Type:      "quic_candidate",
			Candidate: cand.Marshal(),
		})
	}); err != nil {
		_ = s.Close()
		return nil, err
	}

	if err := agent.OnConnectionStateChange(func(state ice.ConnectionState) {
		if s.closed.Load() {
			return
		}
		switch state {
		case ice.ConnectionStateDisconnected:
			s.emit(map[string]any{"type": "state", "state": "disconnected"})
		case ice.ConnectionStateFailed:
			s.closeInternal("failed")
		case ice.ConnectionStateClosed:
			s.closeInternal("closed")
		}
	}); err != nil {
		_ = s.Close()
		return nil, err
	}

	s.emit(SignalMessage{
		Type:       "quic_answer",
		Ufrag:      localUfrag,
		Pwd:        localPwd,
		CertSha256: identity.FingerprintSHA256,
		ALPN:       ALPN,
	})

	if err := agent.GatherCandidates(); err != nil {
		_ = s.Close()
		return nil, err
	}

	go s.runAccept(offer.Ufrag, offer.Pwd, offer.CertSha256)
	return s, nil
}

func (s *HostSession) emit(v any) {
	if s.emitFn != nil {
		s.emitFn(v)
	}
}

func (s *HostSession) runAccept(remoteUfrag, remotePwd, remoteCertSha256 string) {
	iceConn, err := s.agent.Accept(s.ctx, remoteUfrag, remotePwd)
	if err != nil {
		s.closeInternal("failed")
		return
	}
	if s.closed.Load() {
		_ = iceConn.Close()
		return
	}

	pktConn := newICEPacketConn(iceConn)
	tr := &quic.Transport{Conn: pktConn}
	tlsConf := s.identity.ServerTLSConfig(remoteCertSha256)
	listener, err := tr.Listen(tlsConf, NewMobileQuicConfig())
	if err != nil {
		_ = pktConn.Close()
		s.closeInternal("failed")
		return
	}

	s.mu.Lock()
	if s.closed.Load() {
		s.mu.Unlock()
		_ = listener.Close()
		_ = tr.Close()
		_ = pktConn.Close()
		return
	}
	s.pktConn = pktConn
	s.transport = tr
	s.listener = listener
	s.mu.Unlock()

	qConn, err := listener.Accept(s.ctx)
	_ = listener.Close()
	if err != nil {
		s.closeInternal("failed")
		return
	}

	s.mu.Lock()
	if s.closed.Load() {
		s.mu.Unlock()
		_ = qConn.CloseWithError(0, "session closed")
		return
	}
	s.qConn = qConn
	s.mu.Unlock()

	s.opened.Store(true)
	s.emit(map[string]any{
		"type":           "datachannel_open",
		"label":          "ragent-quic",
		"activeChannels": 1,
	})
	s.emit(map[string]any{
		"type":  "state",
		"state": "connected",
	})

	go func() {
		<-qConn.Context().Done()
		s.closeInternal("closed")
	}()

	for {
		stream, err := qConn.AcceptStream(s.ctx)
		if err != nil {
			s.closeInternal("closed")
			return
		}
		go s.handleStream(stream)
	}
}

func (s *HostSession) handleStream(stream *quic.Stream) {
	var kind [1]byte
	if _, err := io.ReadFull(stream, kind[:]); err != nil {
		stream.CancelRead(1)
		_ = stream.Close()
		return
	}
	switch kind[0] {
	case StreamHTTP:
		s.handleHTTPStream(stream)
	case StreamKeepalive:
		s.handleKeepaliveStream(stream)
	default:
		stream.CancelRead(1)
		stream.CancelWrite(1)
	}
}

func (s *HostSession) handleKeepaliveStream(stream *quic.Stream) {
	defer func() { _ = stream.Close() }()
	for {
		var frame KeepaliveFrame
		if err := ReadLengthPrefixedJSON(stream, 64*1024, &frame); err != nil {
			return
		}
		if frame.Type == "dc_ping" && frame.ID != "" {
			if err := WriteLengthPrefixedJSON(stream, KeepaliveFrame{
				Type: "dc_pong",
				ID:   frame.ID,
			}); err != nil {
				return
			}
		}
	}
}

func (s *HostSession) handleHTTPStream(stream *quic.Stream) {
	defer func() { _ = stream.Close() }()

	var head HTTPRequestHead
	if err := ReadLengthPrefixedJSON(stream, MaxControlFrameBytes, &head); err != nil {
		stream.CancelRead(1)
		_ = WriteLengthPrefixedJSON(stream, HTTPResponseHead{
			Status: http.StatusBadRequest,
			Error:  "invalid request head",
		})
		return
	}
	if !strings.HasPrefix(head.Path, "/") {
		stream.CancelRead(1)
		_ = WriteLengthPrefixedJSON(stream, HTTPResponseHead{
			Status: http.StatusBadRequest,
			Error:  "invalid path",
		})
		return
	}

	method := strings.ToUpper(strings.TrimSpace(head.Method))
	if method == "" {
		method = http.MethodGet
	}

	var hasCL bool
	var cl int64
	for k, v := range head.Headers {
		if strings.EqualFold(k, "Content-Length") {
			parsed, err := strconv.ParseInt(strings.TrimSpace(v), 10, 64)
			if err != nil || parsed < 0 {
				stream.CancelRead(1)
				_ = WriteLengthPrefixedJSON(stream, HTTPResponseHead{
					Status: http.StatusBadRequest,
					Error:  "invalid content-length",
				})
				return
			}
			hasCL = true
			cl = parsed
			break
		}
	}

	var reqBody io.Reader
	var reqContentLength int64
	if hasCL && cl == 0 {
		reqBody = nil
		reqContentLength = 0
	} else if hasCL && cl > 0 {
		// Wrap stream in io.NopCloser so http.Client.Do never calls stream.Close()
		// asynchronously before we write the HTTP response back on the same stream.
		reqBody = io.NopCloser(stream)
		reqContentLength = cl
	} else if method == http.MethodGet || method == http.MethodHead || method == http.MethodDelete || method == http.MethodOptions {
		var peek [1]byte
		n, err := stream.Peek(peek[:])
		if n == 0 && errors.Is(err, io.EOF) {
			reqBody = nil
			reqContentLength = 0
		} else {
			reqBody = io.NopCloser(stream)
			reqContentLength = -1
		}
	} else {
		reqBody = io.NopCloser(stream)
		reqContentLength = -1
	}

	req, err := http.NewRequestWithContext(stream.Context(), method, s.localBase+head.Path, reqBody)
	if err != nil {
		stream.CancelRead(1)
		_ = WriteLengthPrefixedJSON(stream, HTTPResponseHead{
			Status: http.StatusBadRequest,
			Error:  err.Error(),
		})
		return
	}
	if reqBody != nil {
		req.ContentLength = reqContentLength
	}
	for k, v := range head.Headers {
		if isDisallowedForwardedHeader(k) || strings.EqualFold(k, "Content-Length") {
			continue
		}
		req.Header.Set(k, v)
	}

	resp, err := s.httpClient.Do(req)
	if err != nil {
		_ = WriteLengthPrefixedJSON(stream, HTTPResponseHead{
			Status: http.StatusBadGateway,
			Error:  err.Error(),
		})
		return
	}
	defer resp.Body.Close()

	respHeaders := make(map[string]string, len(resp.Header))
	var setCookies []string
	for k, values := range resp.Header {
		if len(values) == 0 || isHopByHopHeader(k) {
			continue
		}
		if strings.EqualFold(k, "Set-Cookie") {
			respHeaders["Set-Cookie"] = values[0]
			if len(values) > 1 {
				setCookies = append([]string(nil), values...)
			}
			continue
		}
		if len(values) == 1 {
			respHeaders[k] = values[0]
		} else {
			respHeaders[k] = strings.Join(values, ", ")
		}
	}

	if err := WriteLengthPrefixedJSON(stream, HTTPResponseHead{
		Status:     resp.StatusCode,
		Headers:    respHeaders,
		SetCookies: setCookies,
	}); err != nil {
		return
	}
	_, _ = io.Copy(stream, resp.Body)
}

// AddRemoteCandidate parses and adds a remote ICE candidate string.
func (s *HostSession) AddRemoteCandidate(raw string) error {
	if s.closed.Load() {
		return errors.New("quicp2p: host session closed")
	}
	cand, err := ice.UnmarshalCandidate(raw)
	if err != nil {
		return err
	}
	if ShouldFilterHostCandidate(cand, s.includeLoopback) {
		return nil
	}
	return s.agent.AddRemoteCandidate(cand)
}

// HandleRestartOffer processes a quic_restart_offer by restarting ICE,
// setting the remote's new credentials, emitting quic_restart_answer, and re-gathering.
func (s *HostSession) HandleRestartOffer(offer SignalMessage) error {
	if s.closed.Load() {
		return errors.New("quicp2p: host session closed")
	}
	if strings.TrimSpace(offer.Ufrag) == "" || strings.TrimSpace(offer.Pwd) == "" {
		return errors.New("quicp2p: quic_restart_offer missing ICE credentials")
	}

	s.restartMu.Lock()
	defer s.restartMu.Unlock()

	if err := s.agent.Restart("", ""); err != nil {
		return err
	}
	localUfrag, localPwd, err := s.agent.GetLocalUserCredentials()
	if err != nil {
		return err
	}
	if err := s.agent.SetRemoteCredentials(offer.Ufrag, offer.Pwd); err != nil {
		return err
	}
	s.emit(SignalMessage{
		Type:  "quic_restart_answer",
		Ufrag: localUfrag,
		Pwd:   localPwd,
	})
	return s.agent.GatherCandidates()
}

// SendPushInvalidation sends an invalidation JSON frame over a unidirectional
// QUIC stream (0x03).
func (s *HostSession) SendPushInvalidation(payload json.RawMessage) error {
	trimmed := bytes.TrimSpace(payload)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) || !json.Valid(trimmed) {
		return errors.New("quicp2p: invalid push invalidation payload")
	}
	s.mu.Lock()
	qConn := s.qConn
	s.mu.Unlock()
	if qConn == nil || s.closed.Load() {
		return errors.New("quicp2p: quic session is not connected")
	}
	ctx, cancel := context.WithTimeout(s.ctx, 5*time.Second)
	defer cancel()
	uni, err := qConn.OpenUniStreamSync(ctx)
	if err != nil {
		return err
	}
	if err := writeAll(uni, []byte{StreamInvalidation}); err != nil {
		uni.CancelWrite(1)
		return err
	}
	if err := WriteLengthPrefixedBytes(uni, trimmed); err != nil {
		uni.CancelWrite(1)
		return err
	}
	return uni.Close()
}

// Close tears down the HostSession idempotently.
func (s *HostSession) Close() error {
	s.closeInternal("closed")
	return nil
}

func (s *HostSession) closeInternal(terminalState string) {
	if terminalState == "" {
		terminalState = "closed"
	}
	s.closeOnce.Do(func() {
		s.closed.Store(true)
		s.cancel()

		s.mu.Lock()
		qConn := s.qConn
		listener := s.listener
		tr := s.transport
		pktConn := s.pktConn
		s.qConn = nil
		s.listener = nil
		s.transport = nil
		s.pktConn = nil
		s.mu.Unlock()

		if qConn != nil {
			_ = qConn.CloseWithError(0, terminalState)
		}
		if listener != nil {
			_ = listener.Close()
		}
		if tr != nil {
			_ = tr.Close()
		}
		if pktConn != nil {
			_ = pktConn.Close()
		}
		if s.agent != nil {
			_ = s.agent.Close()
		}
		if s.httpTransport != nil {
			s.httpTransport.CloseIdleConnections()
		}

		if s.opened.Load() {
			s.emit(map[string]any{
				"type":           "datachannel_close",
				"label":          "ragent-quic",
				"activeChannels": 0,
			})
		}
		s.emit(map[string]any{
			"type":  "state",
			"state": terminalState,
		})
	})
}

func isHopByHopHeader(key string) bool {
	switch strings.ToLower(strings.TrimSpace(key)) {
	case "connection", "keep-alive", "proxy-connection", "transfer-encoding", "te", "trailer", "upgrade":
		return true
	default:
		return false
	}
}

func isDisallowedForwardedHeader(key string) bool {
	if isHopByHopHeader(key) {
		return true
	}
	switch strings.ToLower(strings.TrimSpace(key)) {
	case "host", "x-ragent-bridge-token", "x-ragent-asset-redirect":
		return true
	default:
		return false
	}
}
