package quicp2p

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"time"

	"github.com/quic-go/quic-go"
)

const (
	// ALPN identifies the Ragent HTTP/keepalive/invalidation protocol over QUIC.
	ALPN = "ragent-quic-v1"

	// StreamHTTP carries a single HTTP request and streamed HTTP response.
	StreamHTTP byte = 0x01
	// StreamKeepalive carries dc_ping / dc_pong liveness probes.
	StreamKeepalive byte = 0x02
	// StreamInvalidation carries unidirectional push invalidation JSON frames.
	StreamInvalidation byte = 0x03

	// MaxControlFrameBytes bounds length-prefixed JSON control headers.
	MaxControlFrameBytes = 1 << 20
)

// HTTPRequestHead is the JSON header sent at the beginning of a StreamHTTP stream.
type HTTPRequestHead struct {
	Method  string            `json:"method"`
	Path    string            `json:"path"`
	Headers map[string]string `json:"headers,omitempty"`
}

// HTTPResponseHead is the JSON response header sent before the response body stream.
type HTTPResponseHead struct {
	Status     int               `json:"status"`
	Headers    map[string]string `json:"headers,omitempty"`
	SetCookies []string          `json:"setCookies,omitempty"`
	Error      string            `json:"error,omitempty"`
}

// KeepaliveFrame is exchanged on StreamKeepalive streams.
type KeepaliveFrame struct {
	Type string `json:"type"`
	ID   string `json:"id"`
}

// SignalMessage represents QUIC-over-ICE signaling envelopes exchanged out-of-band.
type SignalMessage struct {
	Type       string `json:"type"`
	Ufrag      string `json:"ufrag,omitempty"`
	Pwd        string `json:"pwd,omitempty"`
	CertSha256 string `json:"certSha256,omitempty"`
	ALPN       string `json:"alpn,omitempty"`
	Candidate  string `json:"candidate,omitempty"`
	HandoffID  string `json:"handoffId,omitempty"`
}

// NewMobileQuicConfig returns a QUIC configuration tuned for mobile/cellular ICE links.
func NewMobileQuicConfig() *quic.Config {
	return &quic.Config{
		HandshakeIdleTimeout:    10 * time.Second,
		MaxIdleTimeout:          3 * time.Minute,
		KeepAlivePeriod:         0,
		InitialPacketSize:       1200,
		DisablePathMTUDiscovery: true,
		MaxIncomingStreams:      256,
		MaxIncomingUniStreams:   32,
	}
}

// WriteLengthPrefixedJSON marshals v as JSON and writes it with a big-endian uint32 length prefix.
func WriteLengthPrefixedJSON(w io.Writer, v any) error {
	payload, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return WriteLengthPrefixedBytes(w, payload)
}

// WriteLengthPrefixedBytes writes payload preceded by a big-endian uint32 byte length.
func WriteLengthPrefixedBytes(w io.Writer, payload []byte) error {
	if len(payload) == 0 {
		return errors.New("quicp2p: empty length-prefixed payload")
	}
	if len(payload) > MaxControlFrameBytes {
		return fmt.Errorf("quicp2p: frame exceeds maximum size (%d > %d)", len(payload), MaxControlFrameBytes)
	}
	buf := make([]byte, 4+len(payload))
	binary.BigEndian.PutUint32(buf[:4], uint32(len(payload)))
	copy(buf[4:], payload)
	return writeAll(w, buf)
}

// ReadLengthPrefixedJSON reads a length-prefixed JSON frame bounded by maxBytes into out.
func ReadLengthPrefixedJSON(r io.Reader, maxBytes int, out any) error {
	payload, err := ReadLengthPrefixedBytes(r, maxBytes)
	if err != nil {
		return err
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(payload, out)
}

// ReadLengthPrefixedBytes reads a big-endian uint32 length-prefixed frame bounded by maxBytes.
func ReadLengthPrefixedBytes(r io.Reader, maxBytes int) ([]byte, error) {
	if maxBytes <= 0 || maxBytes > MaxControlFrameBytes {
		maxBytes = MaxControlFrameBytes
	}
	var lenBuf [4]byte
	if _, err := io.ReadFull(r, lenBuf[:]); err != nil {
		return nil, err
	}
	length := binary.BigEndian.Uint32(lenBuf[:])
	if length == 0 || uint64(length) > uint64(maxBytes) {
		return nil, fmt.Errorf("quicp2p: frame length %d out of range (max %d)", length, maxBytes)
	}
	payload := make([]byte, length)
	if _, err := io.ReadFull(r, payload); err != nil {
		return nil, err
	}
	return payload, nil
}

func writeAll(w io.Writer, data []byte) error {
	for len(data) > 0 {
		n, err := w.Write(data)
		if err != nil {
			return err
		}
		if n <= 0 {
			return io.ErrShortWrite
		}
		data = data[n:]
	}
	return nil
}
