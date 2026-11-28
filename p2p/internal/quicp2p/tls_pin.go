package quicp2p

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"errors"
	"math/big"
	"time"
)

// PinnedIdentity holds an ephemeral Ed25519 self-signed TLS 1.3 certificate and
// its lowercase 64-hex SHA-256 DER fingerprint.
type PinnedIdentity struct {
	Certificate       tls.Certificate
	FingerprintSHA256 string
}

// NewPinnedIdentity generates an ephemeral Ed25519 key pair and self-signed certificate.
func NewPinnedIdentity() (*PinnedIdentity, error) {
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	serialLimit := new(big.Int).Lsh(big.NewInt(1), 128)
	serial, err := rand.Int(rand.Reader, serialLimit)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	tmpl := x509.Certificate{
		SerialNumber: serial,
		Subject: pkix.Name{
			CommonName: "ragent-quic-ephemeral",
		},
		NotBefore:             now.Add(-30 * 24 * time.Hour),
		NotAfter:              now.Add(30 * 24 * time.Hour),
		KeyUsage:              x509.KeyUsageDigitalSignature,
		ExtKeyUsage:           []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth, x509.ExtKeyUsageClientAuth},
		BasicConstraintsValid: true,
	}
	der, err := x509.CreateCertificate(rand.Reader, &tmpl, &tmpl, pub, priv)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(der)
	fp := hex.EncodeToString(sum[:])
	return &PinnedIdentity{
		Certificate: tls.Certificate{
			Certificate: [][]byte{der},
			PrivateKey:  priv,
		},
		FingerprintSHA256: fp,
	}, nil
}

// IsValidSHA256Fingerprint reports whether fp is an exact 64-character lowercase hex digest.
func IsValidSHA256Fingerprint(fp string) bool {
	if len(fp) != 64 {
		return false
	}
	for i := 0; i < len(fp); i++ {
		c := fp[i]
		isDigit := c >= '0' && c <= '9'
		isLowerHex := c >= 'a' && c <= 'f'
		if !isDigit && !isLowerHex {
			return false
		}
	}
	return true
}

// ServerTLSConfig returns a mutual-auth TLS 1.3 config pinning expectedClientFingerprint.
func (id *PinnedIdentity) ServerTLSConfig(expectedClientFingerprint string) *tls.Config {
	return &tls.Config{
		Certificates:          []tls.Certificate{id.Certificate},
		NextProtos:            []string{ALPN},
		MinVersion:            tls.VersionTLS13,
		ClientAuth:            tls.RequireAnyClientCert,
		InsecureSkipVerify:    true, // Peer identity is authenticated via SHA-256 cert pinning below.
		VerifyPeerCertificate: verifyPinnedCertificate(expectedClientFingerprint),
	}
}

// ClientTLSConfig returns a mutual-auth TLS 1.3 config pinning expectedServerFingerprint.
func (id *PinnedIdentity) ClientTLSConfig(expectedServerFingerprint string) *tls.Config {
	return &tls.Config{
		Certificates:          []tls.Certificate{id.Certificate},
		NextProtos:            []string{ALPN},
		MinVersion:            tls.VersionTLS13,
		ServerName:            "ragent-quic",
		InsecureSkipVerify:    true, // Peer identity is authenticated via SHA-256 cert pinning below.
		VerifyPeerCertificate: verifyPinnedCertificate(expectedServerFingerprint),
	}
}

func verifyPinnedCertificate(expectedFingerprint string) func(rawCerts [][]byte, verifiedChains [][]*x509.Certificate) error {
	validExpected := IsValidSHA256Fingerprint(expectedFingerprint)
	expectedBytes := []byte(expectedFingerprint)
	return func(rawCerts [][]byte, _ [][]*x509.Certificate) error {
		if !validExpected {
			return errors.New("quicp2p: invalid expected peer certificate fingerprint")
		}
		if len(rawCerts) == 0 || len(rawCerts[0]) == 0 {
			return errors.New("quicp2p: peer certificate missing")
		}
		sum := sha256.Sum256(rawCerts[0])
		actualHex := hex.EncodeToString(sum[:])
		if subtle.ConstantTimeCompare([]byte(actualHex), expectedBytes) != 1 {
			return errors.New("quicp2p: peer certificate fingerprint mismatch")
		}
		return nil
	}
}
