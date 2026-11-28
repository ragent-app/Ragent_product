package quicp2p

import (
	"errors"
	"net"
	"sync/atomic"
	"time"

	"github.com/pion/ice/v4"
)

type iceAddr struct {
	network string
	address string
}

func (a iceAddr) Network() string { return a.network }
func (a iceAddr) String() string  { return a.address }

var (
	localICEAddr  = iceAddr{network: "ice", address: "ice-local"}
	remoteICEAddr = iceAddr{network: "ice", address: "ice-peer"}
)

// icePacketConn adapts a connected *ice.Conn to net.PacketConn so quic.Transport
// can multiplex QUIC packets over an ICE-selected UDP or TURN relay path.
type icePacketConn struct {
	conn       *ice.Conn
	localAddr  net.Addr
	remoteAddr net.Addr
	closed     atomic.Bool
}

var _ net.PacketConn = (*icePacketConn)(nil)

func newICEPacketConn(conn *ice.Conn) *icePacketConn {
	return &icePacketConn{
		conn:       conn,
		localAddr:  localICEAddr,
		remoteAddr: remoteICEAddr,
	}
}

func (c *icePacketConn) ReadFrom(p []byte) (int, net.Addr, error) {
	if c.closed.Load() {
		return 0, nil, net.ErrClosed
	}
	n, err := c.conn.Read(p)
	if err != nil {
		if c.closed.Load() {
			return 0, nil, net.ErrClosed
		}
		return 0, nil, err
	}
	return n, c.remoteAddr, nil
}

func (c *icePacketConn) WriteTo(p []byte, _ net.Addr) (int, error) {
	if c.closed.Load() {
		return 0, net.ErrClosed
	}
	n, err := c.conn.Write(p)
	if err != nil {
		if c.closed.Load() {
			return 0, net.ErrClosed
		}
		// During ICE restart there is a brief window where selectedPair is nil.
		// Drop the datagram so quic-go's sendQueue treats it as transient packet
		// loss instead of tearing down the QUIC connection.
		if errors.Is(err, ice.ErrNoCandidatePairs) {
			return len(p), nil
		}
		return n, err
	}
	return n, nil
}

func (c *icePacketConn) Close() error {
	if !c.closed.CompareAndSwap(false, true) {
		return nil
	}
	return c.conn.Close()
}

func (c *icePacketConn) LocalAddr() net.Addr {
	return c.localAddr
}

func (c *icePacketConn) SetDeadline(t time.Time) error {
	return c.conn.SetDeadline(t)
}

func (c *icePacketConn) SetReadDeadline(t time.Time) error {
	return c.conn.SetReadDeadline(t)
}

func (c *icePacketConn) SetWriteDeadline(t time.Time) error {
	return c.conn.SetWriteDeadline(t)
}

// ResolveCarrier classifies the active ICE candidate pair as "turn", "p2p", or "unknown".
func ResolveCarrier(agent *ice.Agent) string {
	if agent == nil {
		return "unknown"
	}
	pair, err := agent.GetSelectedCandidatePair()
	if err != nil || pair == nil {
		return "unknown"
	}
	return ResolveCarrierFromCandidates(pair.Local, pair.Remote)
}

// ResolveCarrierFromCandidates classifies a local/remote candidate pair as "turn", "p2p", or "unknown".
func ResolveCarrierFromCandidates(local, remote ice.Candidate) string {
	if local == nil && remote == nil {
		return "unknown"
	}
	if (local != nil && local.Type() == ice.CandidateTypeRelay) ||
		(remote != nil && remote.Type() == ice.CandidateTypeRelay) {
		return "turn"
	}
	return "p2p"
}
