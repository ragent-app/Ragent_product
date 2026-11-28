package quicp2p

import (
	"encoding/json"
	"errors"
	"fmt"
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

// BuildAgentConfig constructs an ice.AgentConfig tuned for mobile QUIC transport over ICE.
func BuildAgentConfig(iceServers []ICEServerConfig, relayOnly bool, ufrag, pwd string) (*ice.AgentConfig, error) {
	urls := make([]*stun.URI, 0, len(iceServers))
	for _, server := range iceServers {
		if len(server.URLs) == 0 {
			return nil, errors.New("quicp2p: ICE server entry has no URLs")
		}
		for _, rawURL := range server.URLs {
			trimmed := strings.TrimSpace(rawURL)
			if trimmed == "" {
				return nil, errors.New("quicp2p: ICE server URL is empty")
			}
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

	return &ice.AgentConfig{
		Urls:                urls,
		LocalUfrag:          ufrag,
		LocalPwd:            pwd,
		MulticastDNSMode:    ice.MulticastDNSModeDisabled,
		DisconnectedTimeout: &disconnectedTimeout,
		FailedTimeout:       &failedTimeout,
		KeepaliveInterval:   &keepaliveInterval,
		NetworkTypes: []ice.NetworkType{
			ice.NetworkTypeUDP4,
			ice.NetworkTypeUDP6,
		},
		CandidateTypes: candidateTypes,
	}, nil
}
