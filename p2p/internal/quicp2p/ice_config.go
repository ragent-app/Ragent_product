package quicp2p

import (
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"strings"
	"time"

	"github.com/pion/ice/v4"
	"github.com/pion/stun/v3"
)

// ICEServerConfig describes a STUN or TURN server passed to pion/ice.
type ICEServerConfig struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

// UnmarshalJSON accepts both standard []string and legacy scalar string shapes for urls,
// as well as either credential or password for TURN secrets.
func (s *ICEServerConfig) UnmarshalJSON(data []byte) error {
	var raw struct {
		URLs       json.RawMessage `json:"urls"`
		Username   string          `json:"username"`
		Credential string          `json:"credential"`
		Password   string          `json:"password"`
	}
	if err := json.Unmarshal(data, &raw); err != nil {
		return err
	}
	var urls []string
	if len(raw.URLs) > 0 {
		var list []string
		if err := json.Unmarshal(raw.URLs, &list); err == nil {
			urls = list
		} else {
			var single string
			if err := json.Unmarshal(raw.URLs, &single); err != nil {
				return errors.New("quicp2p: ice server urls must be a string or string array")
			}
			urls = []string{single}
		}
	}
	cleaned := make([]string, 0, len(urls))
	for _, u := range urls {
		trimmed := strings.TrimSpace(u)
		if trimmed != "" {
			cleaned = append(cleaned, trimmed)
		}
	}
	s.URLs = cleaned
	s.Username = strings.TrimSpace(raw.Username)
	s.Credential = strings.TrimSpace(raw.Credential)
	if s.Credential == "" {
		s.Credential = strings.TrimSpace(raw.Password)
	}
	return nil
}

// ParseICEServersJSON parses a JSON array of ICE server descriptors.
func ParseICEServersJSON(raw string) ([]ICEServerConfig, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, nil
	}
	var servers []ICEServerConfig
	if err := json.Unmarshal([]byte(trimmed), &servers); err != nil {
		return nil, err
	}
	return servers, nil
}

// ParseICECandidateType parses a textual ICE candidate type ("host", "srflx", "prflx", "relay").
func ParseICECandidateType(raw string) (ice.CandidateType, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "host":
		return ice.CandidateTypeHost, nil
	case "srflx":
		return ice.CandidateTypeServerReflexive, nil
	case "prflx":
		return ice.CandidateTypePeerReflexive, nil
	case "relay":
		return ice.CandidateTypeRelay, nil
	default:
		return ice.CandidateTypeUnspecified, fmt.Errorf("quicp2p: unsupported ICE candidate type %q", raw)
	}
}

type iceServerGroupKey struct {
	host       string
	username   string
	credential string
}

type parsedICEURL struct {
	raw   string
	uri   *stun.URI
	order int
}

type iceServerGroup struct {
	key      iceServerGroupKey
	stuns    []parsedICEURL
	udpTurns []parsedICEURL
	tlsTurns []parsedICEURL
	tcpTurns []parsedICEURL
}

func stunRank(uri *stun.URI) int {
	if uri.Scheme == stun.SchemeTypeSTUN {
		if uri.Port == 3478 {
			return 0
		}
		return 1
	}
	return 2
}

func udpTurnRank(uri *stun.URI) int {
	if uri.Port == 3478 {
		return 0
	}
	return 1
}

func tlsTurnRank(uri *stun.URI) int {
	switch uri.Port {
	case 443:
		return 0
	case 5349:
		return 1
	default:
		return 2
	}
}

func plainTCPTurnRank(uri *stun.URI) int {
	switch uri.Port {
	case 443:
		return 0
	case 3478:
		return 1
	case 80:
		return 3
	default:
		return 2
	}
}

func pickBestURL(candidates []parsedICEURL, rankFn func(*stun.URI) int) (parsedICEURL, bool) {
	if len(candidates) == 0 {
		return parsedICEURL{}, false
	}
	best := candidates[0]
	bestRank := rankFn(best.uri)
	for _, cand := range candidates[1:] {
		r := rankFn(cand.uri)
		if r < bestRank || (r == bestRank && cand.order < best.order) {
			best = cand
			bestRank = r
		}
	}
	return best, true
}

func validateICEServers(iceServers []ICEServerConfig) error {
	for _, server := range iceServers {
		if len(server.URLs) == 0 {
			return errors.New("quicp2p: ICE server entry has no URLs")
		}
		for _, rawURL := range server.URLs {
			trimmed := strings.TrimSpace(rawURL)
			if trimmed == "" {
				return errors.New("quicp2p: ICE server URL is empty")
			}
			uri, err := ice.ParseURL(trimmed)
			if err != nil {
				return fmt.Errorf("quicp2p: invalid ICE URL %q: %w", trimmed, err)
			}
			if uri.Scheme == stun.SchemeTypeTURN || uri.Scheme == stun.SchemeTypeTURNS {
				username := server.Username
				if username == "" {
					username = uri.Username
				}
				credential := server.Credential
				if credential == "" {
					credential = uri.Password
				}
				if strings.TrimSpace(username) == "" || strings.TrimSpace(credential) == "" {
					return fmt.Errorf("quicp2p: TURN URL %q requires username and credential", trimmed)
				}
			}
		}
	}
	return nil
}

// PruneICEServers deduplicates and prunes STUN/TURN URLs per normalized host and credential set
// so mobile ICE agents avoid redundant TCP/TLS TURN allocations while keeping fallback paths.
func PruneICEServers(iceServers []ICEServerConfig, relayOnly bool) []ICEServerConfig {
	groups := make(map[iceServerGroupKey]*iceServerGroup)
	groupOrder := make([]iceServerGroupKey, 0, len(iceServers))
	seq := 0

	getOrCreateGroup := func(key iceServerGroupKey) *iceServerGroup {
		if g, ok := groups[key]; ok {
			return g
		}
		g := &iceServerGroup{key: key}
		groups[key] = g
		groupOrder = append(groupOrder, key)
		return g
	}

	for _, server := range iceServers {
		for _, rawURL := range server.URLs {
			trimmed := strings.TrimSpace(rawURL)
			if trimmed == "" {
				continue
			}
			uri, err := ice.ParseURL(trimmed)
			if err != nil {
				continue
			}
			host := strings.ToLower(strings.TrimSpace(uri.Host))
			entry := parsedICEURL{raw: trimmed, uri: uri, order: seq}
			seq++

			switch uri.Scheme {
			case stun.SchemeTypeSTUN, stun.SchemeTypeSTUNS:
				if relayOnly {
					continue
				}
				g := getOrCreateGroup(iceServerGroupKey{host: host})
				g.stuns = append(g.stuns, entry)

			case stun.SchemeTypeTURN, stun.SchemeTypeTURNS:
				username := server.Username
				if username == "" {
					username = uri.Username
				}
				credential := server.Credential
				if credential == "" {
					credential = uri.Password
				}
				if strings.TrimSpace(username) == "" || strings.TrimSpace(credential) == "" {
					continue
				}
				g := getOrCreateGroup(iceServerGroupKey{
					host:       host,
					username:   username,
					credential: credential,
				})
				if uri.Scheme == stun.SchemeTypeTURNS {
					g.tlsTurns = append(g.tlsTurns, entry)
				} else if uri.Proto == stun.ProtoTypeTCP {
					g.tcpTurns = append(g.tcpTurns, entry)
				} else {
					g.udpTurns = append(g.udpTurns, entry)
				}
			}
		}
	}

	pruned := make([]ICEServerConfig, 0, len(groupOrder))
	seenStunHosts := make(map[string]bool)
	for _, key := range groupOrder {
		g := groups[key]
		selected := make([]string, 0, 3)

		if !relayOnly && len(g.stuns) > 0 && !seenStunHosts[key.host] {
			if bestStun, ok := pickBestURL(g.stuns, stunRank); ok {
				selected = append(selected, bestStun.raw)
				seenStunHosts[key.host] = true
			}
		}

		if len(g.udpTurns) > 0 {
			if bestUDP, ok := pickBestURL(g.udpTurns, udpTurnRank); ok {
				selected = append(selected, bestUDP.raw)
			}
			if bestTLS, ok := pickBestURL(g.tlsTurns, tlsTurnRank); ok {
				selected = append(selected, bestTLS.raw)
			} else if bestTCP, ok := pickBestURL(g.tcpTurns, plainTCPTurnRank); ok {
				selected = append(selected, bestTCP.raw)
			}
		} else {
			if bestTLS, ok := pickBestURL(g.tlsTurns, tlsTurnRank); ok {
				selected = append(selected, bestTLS.raw)
			} else if bestTCP, ok := pickBestURL(g.tcpTurns, plainTCPTurnRank); ok {
				selected = append(selected, bestTCP.raw)
			}
		}

		if len(selected) == 0 {
			continue
		}
		pruned = append(pruned, ICEServerConfig{
			URLs:       selected,
			Username:   key.username,
			Credential: key.credential,
		})
	}
	return pruned
}

// ShouldFilterHostCandidate reports whether a host ICE candidate should be suppressed
// (loopback unless includeLoopback is true, link-local, or RFC 2544 / Fake-IP 198.18.0.0/15).
// Non-host candidates (srflx, prflx, relay) are never filtered.
func ShouldFilterHostCandidate(cand ice.Candidate, includeLoopback bool) bool {
	if cand == nil || cand.Type() != ice.CandidateTypeHost {
		return false
	}
	addr := strings.TrimSpace(cand.Address())
	if idx := strings.IndexByte(addr, '%'); idx >= 0 {
		addr = addr[:idx]
	}
	ip := net.ParseIP(addr)
	if ip == nil {
		return false
	}
	if !includeLoopback && ip.IsLoopback() {
		return true
	}
	if ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() {
		return true
	}
	if ip4 := ip.To4(); ip4 != nil {
		// RFC 2544 / Clash Fake-IP TUN interfaces use 198.18.0.0/15.
		if ip4[0] == 198 && (ip4[1]&0xfe) == 18 {
			return true
		}
	}
	return false
}

// BuildAgentConfig constructs an ice.AgentConfig tuned for mobile QUIC transport over ICE.
func BuildAgentConfig(iceServers []ICEServerConfig, relayOnly bool, ufrag, pwd string) (*ice.AgentConfig, error) {
	if err := validateICEServers(iceServers); err != nil {
		return nil, err
	}
	prunedServers := PruneICEServers(iceServers, relayOnly)

	urls := make([]*stun.URI, 0, len(prunedServers)*2)
	for _, server := range prunedServers {
		for _, rawURL := range server.URLs {
			trimmed := strings.TrimSpace(rawURL)
			uri, err := ice.ParseURL(trimmed)
			if err != nil {
				return nil, fmt.Errorf("quicp2p: invalid ICE URL %q: %w", trimmed, err)
			}
			if uri.Scheme == stun.SchemeTypeTURN || uri.Scheme == stun.SchemeTypeTURNS {
				if server.Username != "" {
					uri.Username = server.Username
				}
				if server.Credential != "" {
					uri.Password = server.Credential
				}
				if uri.Username == "" || uri.Password == "" {
					return nil, fmt.Errorf("quicp2p: TURN URL %q requires username and credential", trimmed)
				}
			}
			urls = append(urls, uri)
		}
	}

	candidateTypes := []ice.CandidateType{
		ice.CandidateTypeHost,
		ice.CandidateTypeServerReflexive,
		ice.CandidateTypeRelay,
	}
	if relayOnly {
		candidateTypes = []ice.CandidateType{ice.CandidateTypeRelay}
	}

	disconnectedTimeout := 45 * time.Second
	failedTimeout := 120 * time.Second
	keepaliveInterval := 10 * time.Second
	checkInterval := 50 * time.Millisecond
	hostAcceptanceMinWait := time.Duration(0)
	srflxAcceptanceMinWait := 150 * time.Millisecond
	prflxAcceptanceMinWait := 250 * time.Millisecond
	relayAcceptanceMinWait := 500 * time.Millisecond
	if relayOnly {
		relayAcceptanceMinWait = 0
	}
	stunGatherTimeout := 1500 * time.Millisecond

	return &ice.AgentConfig{
		Urls:                   urls,
		LocalUfrag:             ufrag,
		LocalPwd:               pwd,
		MulticastDNSMode:       ice.MulticastDNSModeDisabled,
		DisconnectedTimeout:    &disconnectedTimeout,
		FailedTimeout:          &failedTimeout,
		KeepaliveInterval:      &keepaliveInterval,
		CheckInterval:          &checkInterval,
		HostAcceptanceMinWait:  &hostAcceptanceMinWait,
		SrflxAcceptanceMinWait: &srflxAcceptanceMinWait,
		PrflxAcceptanceMinWait: &prflxAcceptanceMinWait,
		RelayAcceptanceMinWait: &relayAcceptanceMinWait,
		STUNGatherTimeout:      &stunGatherTimeout,
		NetworkTypes: []ice.NetworkType{
			ice.NetworkTypeUDP4,
			ice.NetworkTypeUDP6,
		},
		CandidateTypes: candidateTypes,
	}, nil
}
