package quicp2p

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/pion/ice/v4"
	"github.com/pion/stun/v3"
	"github.com/quic-go/quic-go"
)

// ClientCallbacks receives lifecycle, signaling, and push events from ClientSession.
type ClientCallbacks interface {
	OnOutboundSignal(jsonMsg string)
	OnConnected(carrier string)
	OnCarrierChanged(carrier string)
	OnSuspect()
	OnClosed(reason string)
	OnInvalidation(jsonPayload string)
}

// ClientConfig configures a mobile-side QUIC-over-ICE ClientSession.
type ClientConfig struct {
	IceServers      []ICEServerConfig
	RelayOnly       bool
	HandoffID       string
	IncludeLoopback bool
	ConnectTimeout  time.Duration
	Callbacks       ClientCallbacks
}

// ClientSession establishes a controlling ICE + mutual-TLS QUIC tunnel and exposes
// a token-authenticated loopback HTTP bridge on 127.0.0.1:0.
type ClientSession struct {
	cfg      ClientConfig
	identity *PinnedIdentity

	ctx    context.Context
	cancel context.CancelFunc

	mu               sync.Mutex
	started          bool
	bridgeToken      string
	bridgeListener   net.Listener
	bridgeServer     *http.Server
	bridgePort       int
	agent            *ice.Agent
	pktConn          *icePacketConn
	transport        *quic.Transport
	qConn            *quic.Conn
	lastCarrier      string
	answerOnce       sync.Once
	answerCh         chan SignalMessage
	restartWaiter    chan SignalMessage
	restartPairCh    chan struct{}
	restartMu        sync.Mutex
	restarting       atomic.Bool
	pendingRestartMu sync.Mutex
	pendingRestartC  []ice.Candidate
	startAt          time.Time
	answerAt         time.Time
	iceConnectedAt   time.Time
	prunedTurnURLs   int

	connected atomic.Bool
	closed    atomic.Bool
	closeOnce sync.Once

	readyOnce sync.Once
	readyCh   chan struct{}
	readyErr  error
}

// NewClientSession validates cfg and returns an unstarted ClientSession.
func NewClientSession(cfg ClientConfig) (*ClientSession, error) {
	if _, err := BuildAgentConfig(cfg.IceServers, cfg.RelayOnly, "", ""); err != nil {
		return nil, err
	}
	if cfg.ConnectTimeout <= 0 {
		cfg.ConnectTimeout = 30 * time.Second
	}
	ctx, cancel := context.WithCancel(context.Background())
	return &ClientSession{
		cfg:           cfg,
		ctx:           ctx,
		cancel:        cancel,
		answerCh:      make(chan SignalMessage, 1),
		restartPairCh: make(chan struct{}, 1),
		readyCh:       make(chan struct{}),
	}, nil
}

// Start creates the ephemeral identity, starts the token-protected loopback HTTP bridge,
// gathers ICE candidates, emits quic_offer, and begins dialing in the background.
func (s *ClientSession) Start() error {
	s.mu.Lock()
	if s.started {
		s.mu.Unlock()
		return errors.New("quicp2p: client session already started")
	}
	if s.closed.Load() {
		s.mu.Unlock()
		return errors.New("quicp2p: client session closed")
	}
	s.started = true
	s.mu.Unlock()

	identity, err := NewPinnedIdentity()
	if err != nil {
		return err
	}
	tokenBytes := make([]byte, 32)
	if _, err := rand.Read(tokenBytes); err != nil {
		return err
	}
	bridgeToken := hex.EncodeToString(tokenBytes)

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	tcpAddr, ok := listener.Addr().(*net.TCPAddr)
	if !ok {
		_ = listener.Close()
		return errors.New("quicp2p: unexpected loopback listener address")
	}

	agentCfg, err := BuildAgentConfig(s.cfg.IceServers, s.cfg.RelayOnly, "", "")
	if err != nil {
		_ = listener.Close()
		return err
	}
	agentCfg.IncludeLoopback = s.cfg.IncludeLoopback
	prunedTurnURLs := 0
	for _, u := range agentCfg.Urls {
		if u != nil && (u.Scheme == stun.SchemeTypeTURN || u.Scheme == stun.SchemeTypeTURNS) {
			prunedTurnURLs++
		}
	}

	agent, err := ice.NewAgent(agentCfg)
	if err != nil {
		_ = listener.Close()
		return err
	}
	localUfrag, localPwd, err := agent.GetLocalUserCredentials()
	if err != nil {
		_ = agent.Close()
		_ = listener.Close()
		return err
	}

	server := &http.Server{
		Handler:           http.HandlerFunc(s.serveBridgeHTTP),
		ReadHeaderTimeout: 30 * time.Second,
	}

	s.mu.Lock()
	s.identity = identity
	s.bridgeToken = bridgeToken
	s.bridgeListener = listener
	s.bridgeServer = server
	s.bridgePort = tcpAddr.Port
	s.agent = agent
	s.prunedTurnURLs = prunedTurnURLs
	s.mu.Unlock()

	go func() {
		_ = server.Serve(listener)
	}()

	if err := agent.OnCandidate(func(cand ice.Candidate) {
		if cand == nil || s.closed.Load() {
			return
		}
		if ShouldFilterHostCandidate(cand, s.cfg.IncludeLoopback) {
			return
		}
		s.emitSignal(SignalMessage{
			Type:      "quic_candidate",
			Candidate: cand.Marshal(),
		})
	}); err != nil {
		_ = s.Close()
		return err
	}

	if err := agent.OnSelectedCandidatePairChange(func(local, remote ice.Candidate) {
		if s.closed.Load() {
			return
		}
		select {
		case s.restartPairCh <- struct{}{}:
		default:
		}
		if !s.connected.Load() {
			return
		}
		carrier := ResolveCarrierFromCandidates(local, remote)
		s.mu.Lock()
		changed := carrier != "" && carrier != s.lastCarrier
		if changed {
			s.lastCarrier = carrier
		}
		s.mu.Unlock()
		if changed && s.cfg.Callbacks != nil {
			s.cfg.Callbacks.OnCarrierChanged(carrier)
		}
	}); err != nil {
		_ = s.Close()
		return err
	}

	if err := agent.OnConnectionStateChange(func(state ice.ConnectionState) {
		if s.closed.Load() {
			return
		}
		switch state {
		case ice.ConnectionStateDisconnected:
			if s.connected.Load() && s.cfg.Callbacks != nil {
				s.cfg.Callbacks.OnSuspect()
			}
		case ice.ConnectionStateFailed:
			s.closeWithReason("ice_failed", errors.New("quicp2p: ICE failed"))
		case ice.ConnectionStateClosed:
			s.closeWithReason("ice_closed", errors.New("quicp2p: ICE closed"))
		}
	}); err != nil {
		_ = s.Close()
		return err
	}

	s.mu.Lock()
	s.startAt = time.Now()
	s.mu.Unlock()

	s.emitSignal(SignalMessage{
		Type:       "quic_offer",
		Ufrag:      localUfrag,
		Pwd:        localPwd,
		CertSha256: identity.FingerprintSHA256,
		ALPN:       ALPN,
		HandoffID:  s.cfg.HandoffID,
	})

	if err := agent.GatherCandidates(); err != nil {
		_ = s.Close()
		return err
	}

	go s.runConnect()
	return nil
}

func (s *ClientSession) emitSignal(msg SignalMessage) {
	if s.cfg.Callbacks == nil || s.closed.Load() {
		return
	}
	encoded, err := json.Marshal(msg)
	if err != nil {
		return
	}
	s.cfg.Callbacks.OnOutboundSignal(string(encoded))
}

func (s *ClientSession) runConnect() {
	s.mu.Lock()
	startAt := s.startAt
	turnURLs := s.prunedTurnURLs
	s.mu.Unlock()
	if startAt.IsZero() {
		startAt = time.Now()
	}

	dialCtx, cancel := context.WithTimeout(s.ctx, s.cfg.ConnectTimeout)
	defer cancel()

	var answer SignalMessage
	select {
	case answer = <-s.answerCh:
	case <-dialCtx.Done():
		err := dialCtx.Err()
		s.closeWithReason("connect_timeout", err)
		return
	}
	answerAt := time.Now()
	s.mu.Lock()
	s.answerAt = answerAt
	s.mu.Unlock()

	iceConn, err := s.agent.Dial(dialCtx, answer.Ufrag, answer.Pwd)
	if err != nil {
		s.closeWithReason("ice_dial_failed", err)
		return
	}
	if s.closed.Load() {
		_ = iceConn.Close()
		return
	}
	iceConnectedAt := time.Now()
	s.mu.Lock()
	s.iceConnectedAt = iceConnectedAt
	s.mu.Unlock()

	pktConn := newICEPacketConn(iceConn)
	tr := &quic.Transport{Conn: pktConn}
	tlsConf := s.identity.ClientTLSConfig(answer.CertSha256)
	qConn, err := tr.Dial(dialCtx, pktConn.remoteAddr, tlsConf, NewMobileQuicConfig())
	if err != nil {
		_ = tr.Close()
		_ = pktConn.Close()
		s.closeWithReason("quic_dial_failed", err)
		return
	}
	quicConnectedAt := time.Now()

	carrier := ResolveCarrier(s.agent)

	s.mu.Lock()
	if s.closed.Load() {
		s.mu.Unlock()
		_ = qConn.CloseWithError(0, "session closed")
		_ = tr.Close()
		_ = pktConn.Close()
		return
	}
	s.pktConn = pktConn
	s.transport = tr
	s.qConn = qConn
	s.lastCarrier = carrier
	s.mu.Unlock()

	s.connected.Store(true)
	s.markReady(nil)

	log.Printf(
		"quicp2p: quic_connected carrier=%s answerMs=%d iceMs=%d quicMs=%d totalMs=%d turnUrls=%d",
		carrier,
		answerAt.Sub(startAt).Milliseconds(),
		iceConnectedAt.Sub(answerAt).Milliseconds(),
		quicConnectedAt.Sub(iceConnectedAt).Milliseconds(),
		quicConnectedAt.Sub(startAt).Milliseconds(),
		turnURLs,
	)

	if s.cfg.Callbacks != nil {
		s.cfg.Callbacks.OnConnected(carrier)
	}

	go s.acceptUniStreamsLoop(qConn)

	<-qConn.Context().Done()
	s.closeWithReason("quic_closed", qConn.Context().Err())
}

func (s *ClientSession) markReady(err error) {
	s.readyOnce.Do(func() {
		s.readyErr = err
		close(s.readyCh)
	})
}

// WaitConnected blocks until the QUIC handshake succeeds, fails, or ctx cancels.
func (s *ClientSession) WaitConnected(ctx context.Context) error {
	if ctx == nil {
		ctx = context.Background()
	}
	select {
	case <-s.readyCh:
		return s.readyErr
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (s *ClientSession) acceptUniStreamsLoop(qConn *quic.Conn) {
	for {
		uni, err := qConn.AcceptUniStream(s.ctx)
		if err != nil {
			return
		}
		go s.handleUniStream(uni)
	}
}

func (s *ClientSession) handleUniStream(uni *quic.ReceiveStream) {
	var kind [1]byte
	if _, err := io.ReadFull(uni, kind[:]); err != nil {
		return
	}
	if kind[0] != StreamInvalidation {
		uni.CancelRead(1)
		return
	}
	payload, err := ReadLengthPrefixedBytes(uni, MaxControlFrameBytes)
	if err != nil || !json.Valid(payload) {
		return
	}
	if s.cfg.Callbacks != nil && !s.closed.Load() {
		s.cfg.Callbacks.OnInvalidation(string(payload))
	}
}

// HandleSignal feeds an inbound JSON signal (quic_answer, quic_candidate, or quic_restart_answer).
func (s *ClientSession) HandleSignal(rawJSON string) error {
	if s.closed.Load() {
		return errors.New("quicp2p: client session closed")
	}
	var msg SignalMessage
	if err := json.Unmarshal([]byte(rawJSON), &msg); err != nil {
		return err
	}
	switch msg.Type {
	case "quic_answer":
		if strings.TrimSpace(msg.Ufrag) == "" || strings.TrimSpace(msg.Pwd) == "" {
			return errors.New("quicp2p: quic_answer missing ICE credentials")
		}
		if !IsValidSHA256Fingerprint(msg.CertSha256) {
			err := errors.New("quicp2p: quic_answer invalid certSha256 fingerprint")
			s.closeWithReason("invalid_cert_fingerprint", err)
			return err
		}
		if msg.ALPN != "" && msg.ALPN != ALPN {
			err := errors.New("quicp2p: quic_answer ALPN mismatch")
			s.closeWithReason("alpn_mismatch", err)
			return err
		}
		s.answerOnce.Do(func() {
			s.answerCh <- msg
		})
		return nil

	case "quic_candidate":
		if strings.TrimSpace(msg.Candidate) == "" {
			return nil
		}
		cand, err := ice.UnmarshalCandidate(msg.Candidate)
		if err != nil {
			return err
		}
		if ShouldFilterHostCandidate(cand, s.cfg.IncludeLoopback) {
			return nil
		}
		if s.restarting.Load() {
			s.pendingRestartMu.Lock()
			if s.restarting.Load() {
				s.pendingRestartC = append(s.pendingRestartC, cand)
				s.pendingRestartMu.Unlock()
				return nil
			}
			s.pendingRestartMu.Unlock()
		}
		s.mu.Lock()
		agent := s.agent
		s.mu.Unlock()
		if agent == nil {
			return errors.New("quicp2p: ICE agent not initialized")
		}
		return agent.AddRemoteCandidate(cand)

	case "quic_restart_answer":
		if strings.TrimSpace(msg.Ufrag) == "" || strings.TrimSpace(msg.Pwd) == "" {
			return errors.New("quicp2p: quic_restart_answer missing ICE credentials")
		}
		s.mu.Lock()
		waiter := s.restartWaiter
		s.mu.Unlock()
		if waiter != nil {
			select {
			case waiter <- msg:
			default:
			}
		}
		return nil

	default:
		return fmt.Errorf("quicp2p: unsupported signal type %q", msg.Type)
	}
}

func (s *ClientSession) serveBridgeHTTP(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	expectedToken := s.bridgeToken
	qConn := s.qConn
	s.mu.Unlock()

	providedToken := r.Header.Get("X-Ragent-Bridge-Token")
	if len(providedToken) != len(expectedToken) ||
		len(expectedToken) == 0 ||
		subtle.ConstantTimeCompare([]byte(providedToken), []byte(expectedToken)) != 1 {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}

	if qConn == nil || !s.connected.Load() || s.closed.Load() {
		http.Error(w, "quic tunnel not connected", http.StatusServiceUnavailable)
		return
	}

	stream, err := qConn.OpenStreamSync(r.Context())
	if err != nil {
		http.Error(w, "failed to open quic stream", http.StatusBadGateway)
		return
	}

	headers := make(map[string]string, len(r.Header))
	for k, values := range r.Header {
		if len(values) == 0 || isDisallowedForwardedHeader(k) {
			continue
		}
		if strings.EqualFold(k, "Cookie") {
			headers[k] = strings.Join(values, "; ")
		} else if len(values) == 1 {
			headers[k] = values[0]
		} else {
			headers[k] = strings.Join(values, ", ")
		}
	}
	if r.ContentLength > 0 {
		hasCL := false
		for k := range headers {
			if strings.EqualFold(k, "Content-Length") {
				hasCL = true
				break
			}
		}
		if !hasCL {
			headers["Content-Length"] = strconv.FormatInt(r.ContentLength, 10)
		}
	}

	reqURI := r.URL.RequestURI()
	if !strings.HasPrefix(reqURI, "/") {
		reqURI = "/" + strings.TrimPrefix(reqURI, "/")
	}

	if err := writeAll(stream, []byte{StreamHTTP}); err != nil {
		stream.CancelWrite(1)
		stream.CancelRead(1)
		http.Error(w, "stream write failed", http.StatusBadGateway)
		return
	}
	if err := WriteLengthPrefixedJSON(stream, HTTPRequestHead{
		Method:  r.Method,
		Path:    reqURI,
		Headers: headers,
	}); err != nil {
		stream.CancelWrite(1)
		stream.CancelRead(1)
		http.Error(w, "request head write failed", http.StatusBadGateway)
		return
	}

	reqDone := make(chan struct{})
	go func() {
		defer close(reqDone)
		if r.Body != nil {
			if _, copyErr := io.Copy(stream, r.Body); copyErr != nil {
				stream.CancelWrite(1)
				return
			}
		}
		_ = stream.Close()
	}()

	var respHead HTTPResponseHead
	if err := ReadLengthPrefixedJSON(stream, MaxControlFrameBytes, &respHead); err != nil {
		stream.CancelRead(1)
		stream.CancelWrite(1)
		<-reqDone
		http.Error(w, "response head read failed", http.StatusBadGateway)
		return
	}

	status := respHead.Status
	if status == 0 {
		status = http.StatusBadGateway
	}

	hasContentType := false
	hasContentEncoding := false
	for k, v := range respHead.Headers {
		if isHopByHopHeader(k) {
			continue
		}
		if strings.EqualFold(k, "Content-Type") {
			hasContentType = true
		}
		if strings.EqualFold(k, "Content-Encoding") && strings.TrimSpace(v) != "" {
			hasContentEncoding = true
		}
		w.Header().Set(k, v)
	}
	if len(respHead.SetCookies) > 1 {
		w.Header().Del("Set-Cookie")
		for _, cookie := range respHead.SetCookies {
			w.Header().Add("Set-Cookie", cookie)
		}
	}
	// Prevent Go's ResponseWriter from adding a sniffed Content-Type when the
	// upstream explicitly omitted Content-Type on compressed bytes.
	if !hasContentType && hasContentEncoding {
		w.Header()["Content-Type"] = nil
	}

	w.WriteHeader(status)
	_, _ = io.Copy(w, stream)
	<-reqDone
}

// BridgePort returns the local loopback TCP port listening for bridge requests.
func (s *ClientSession) BridgePort() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed.Load() {
		return 0
	}
	return int64(s.bridgePort)
}

// BridgeBaseURL returns the http://127.0.0.1:<port> URL of the loopback bridge.
func (s *ClientSession) BridgeBaseURL() string {
	port := s.BridgePort()
	if port <= 0 {
		return ""
	}
	return fmt.Sprintf("http://127.0.0.1:%d", port)
}

// BridgeToken returns the random 64-char hex token required via X-Ragent-Bridge-Token.
func (s *ClientSession) BridgeToken() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.bridgeToken
}

// Carrier returns "p2p", "turn", or "unknown".
func (s *ClientSession) Carrier() string {
	s.mu.Lock()
	agent := s.agent
	s.mu.Unlock()
	if s.closed.Load() {
		return "unknown"
	}
	return ResolveCarrier(agent)
}

// ProbeLiveness sends a dc_ping over a StreamKeepalive (0x02) stream and verifies
// dc_pong within timeoutMs milliseconds.
func (s *ClientSession) ProbeLiveness(timeoutMs int64) bool {
	if s.closed.Load() || !s.connected.Load() {
		return false
	}
	s.mu.Lock()
	qConn := s.qConn
	s.mu.Unlock()
	if qConn == nil {
		return false
	}
	if timeoutMs <= 0 {
		timeoutMs = 5000
	}
	timeout := time.Duration(timeoutMs) * time.Millisecond
	ctx, cancel := context.WithTimeout(s.ctx, timeout)
	defer cancel()

	stream, err := qConn.OpenStreamSync(ctx)
	if err != nil {
		return false
	}
	defer func() { _ = stream.Close() }()
	if deadline, ok := ctx.Deadline(); ok {
		_ = stream.SetDeadline(deadline)
	}

	var idBytes [8]byte
	_, _ = rand.Read(idBytes[:])
	pingID := hex.EncodeToString(idBytes[:])

	if err := writeAll(stream, []byte{StreamKeepalive}); err != nil {
		stream.CancelWrite(1)
		return false
	}
	if err := WriteLengthPrefixedJSON(stream, KeepaliveFrame{
		Type: "dc_ping",
		ID:   pingID,
	}); err != nil {
		stream.CancelWrite(1)
		return false
	}
	_ = stream.Close()

	var pong KeepaliveFrame
	if err := ReadLengthPrefixedJSON(stream, 64*1024, &pong); err != nil {
		stream.CancelRead(1)
		return false
	}
	return pong.Type == "dc_pong" && pong.ID == pingID
}

// RestartICE performs an in-place ICE restart without tearing down the QUIC connection,
// returning true once a new ICE candidate pair is active and ProbeLiveness succeeds.
func (s *ClientSession) RestartICE(timeoutMs int64) bool {
	restartStart := time.Now()
	fail := func(stage string) bool {
		log.Printf("quicp2p: quic_restart_failed stage=%s elapsedMs=%d", stage, time.Since(restartStart).Milliseconds())
		return false
	}

	if s.closed.Load() || !s.connected.Load() {
		return fail("not_connected")
	}
	if timeoutMs <= 0 {
		timeoutMs = 15000
	}
	deadline := time.Now().Add(time.Duration(timeoutMs) * time.Millisecond)

	s.restartMu.Lock()
	defer s.restartMu.Unlock()

	if s.closed.Load() || !s.connected.Load() {
		return fail("not_connected")
	}
	s.mu.Lock()
	agent := s.agent
	s.mu.Unlock()
	if agent == nil {
		return fail("no_agent")
	}

	waiter := make(chan SignalMessage, 1)
	s.pendingRestartMu.Lock()
	s.pendingRestartC = nil
	s.restarting.Store(true)
	s.pendingRestartMu.Unlock()

	s.mu.Lock()
	s.restartWaiter = waiter
	s.mu.Unlock()

	// Drain any stale pair selection notification before restarting.
	for {
		select {
		case <-s.restartPairCh:
		default:
			goto drained
		}
	}
drained:

	defer func() {
		s.pendingRestartMu.Lock()
		s.restarting.Store(false)
		s.pendingRestartC = nil
		s.pendingRestartMu.Unlock()

		s.mu.Lock()
		if s.restartWaiter == waiter {
			s.restartWaiter = nil
		}
		s.mu.Unlock()
	}()

	if err := agent.Restart("", ""); err != nil {
		return fail("restart")
	}
	ufrag, pwd, err := agent.GetLocalUserCredentials()
	if err != nil {
		return fail("credentials")
	}
	s.emitSignal(SignalMessage{
		Type:      "quic_restart_offer",
		Ufrag:     ufrag,
		Pwd:       pwd,
		HandoffID: s.cfg.HandoffID,
	})
	if err := agent.GatherCandidates(); err != nil {
		return fail("gather")
	}

	ctx, cancel := context.WithDeadline(s.ctx, deadline)
	defer cancel()

	var answer SignalMessage
	select {
	case answer = <-waiter:
	case <-ctx.Done():
		return fail("answer_timeout")
	}

	if err := agent.SetRemoteCredentials(answer.Ufrag, answer.Pwd); err != nil {
		return fail("remote_credentials")
	}

	s.pendingRestartMu.Lock()
	s.restarting.Store(false)
	queued := s.pendingRestartC
	s.pendingRestartC = nil
	s.pendingRestartMu.Unlock()

	for _, cand := range queued {
		_ = agent.AddRemoteCandidate(cand)
	}

	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()
	for {
		if pair, err := agent.GetSelectedCandidatePair(); err == nil && pair != nil {
			break
		}
		select {
		case <-s.restartPairCh:
		case <-ticker.C:
		case <-ctx.Done():
			return fail("pair_timeout")
		}
	}

	remainingMs := time.Until(deadline).Milliseconds()
	if remainingMs < 250 {
		remainingMs = 250
	}
	if !s.ProbeLiveness(remainingMs) {
		return fail("probe_liveness")
	}
	log.Printf("quicp2p: quic_restart_ok carrier=%s elapsedMs=%d", ResolveCarrier(agent), time.Since(restartStart).Milliseconds())
	return true
}

// Close closes the ClientSession idempotently.
func (s *ClientSession) Close() error {
	s.closeWithReason("closed", errors.New("quicp2p: session closed"))
	return nil
}

func (s *ClientSession) closeWithReason(reason string, readyErr error) {
	if reason == "" {
		reason = "closed"
	}
	if readyErr == nil {
		readyErr = errors.New("quicp2p: " + reason)
	}
	s.closeOnce.Do(func() {
		s.closed.Store(true)
		s.connected.Store(false)
		s.cancel()

		s.mu.Lock()
		bridgeServer := s.bridgeServer
		bridgeListener := s.bridgeListener
		qConn := s.qConn
		tr := s.transport
		pktConn := s.pktConn
		agent := s.agent
		s.bridgeServer = nil
		s.bridgeListener = nil
		s.qConn = nil
		s.transport = nil
		s.pktConn = nil
		s.mu.Unlock()

		if bridgeServer != nil {
			_ = bridgeServer.Close()
		}
		if bridgeListener != nil {
			_ = bridgeListener.Close()
		}
		if qConn != nil {
			_ = qConn.CloseWithError(0, reason)
		}
		if tr != nil {
			_ = tr.Close()
		}
		if pktConn != nil {
			_ = pktConn.Close()
		}
		if agent != nil {
			_ = agent.Close()
		}

		s.markReady(readyErr)
		if s.cfg.Callbacks != nil {
			s.cfg.Callbacks.OnClosed(reason)
		}
	})
}
