package protocol

import (
	"encoding/json"
	"strings"
)

// Message types exchanged over stdin/stdout (one JSON object per line).
//
// Script -> Program:
//   info       {id}                         host + OS + LAN IPv4 list
//   probe      {id, host, port, timeoutMs}  loopback port check
//   reverse    {id, listen, upstream, token}  start a local reverse proxy:
//                                            listens on `listen` (loopback or a private IPv4),
//                                            forwards every request to `upstream` (the Kettu
//                                            listener origin + secret path), adding the
//                                            secret `X-WB-Relay-Secret: <token>` header and
//                                            the original client address in X-Forwarded-For.
//   reverseStop {id}
//   ping       {id}
//   cliAvailable {id}                        check installed program only, no account lookup
//   cliLogin   {id, key, uid?, site, profile} sign in and recheck a fresh private CLI login
//   cliForget  {id, key, uid, site, profile}  cancel and remove only that local login
//   cliCheck   {id, key, uid?, site}          verify or explicitly add the signed-in CLI account
//   cliCatalog {id, key, uid, site, profile?} verified account's model metadata, no prompt
//   cliOpen    {id, key, uid, site, model, profile?, data?} verify a turn, data holds only v1 controls
//   cliPart / cliSend {id, key, data}        append / commit verified text, images and caller functions
//   cliRead / cliCancel {id, key}            pull text, arguments or terminal state / stop the turn
//   shutdown   {}
//
// Program -> Script:
//   hello      {}                           once after start (before reading stdin)
//   reply      {id, ok, result?, error?}    answer to a request
//   reverse    {event: "listening"|"stopped"|"error", listen, upstream?, port?, error?}
//   log        {level, text}                diagnostics on stdout (also mirrored to stderr)
//
// Unknown message types are ignored on both sides.

// Request is the envelope the script sends.
type Request struct {
	Type          string          `json:"type"`
	ID            string          `json:"id,omitempty"`
	Key           string          `json:"key,omitempty"` // proxy slot key for reverse/reverseStop; never the request id
	UID           string          `json:"uid,omitempty"`
	Profile       string          `json:"profile,omitempty"` // opaque local login id, never a path
	Site          string          `json:"site,omitempty"`
	Model         string          `json:"model,omitempty"`
	Host          string          `json:"host,omitempty"`
	Port          int             `json:"port,omitempty"`
	Listen        string          `json:"listen,omitempty"`
	Upstream      string          `json:"upstream,omitempty"`
	Token         string          `json:"token,omitempty"`
	Path          string          `json:"path,omitempty"`
	Name          string          `json:"name,omitempty"`
	Data          string          `json:"data,omitempty"`
	MaxBytes      int             `json:"maxBytes,omitempty"`
	MaxCandidates int             `json:"maxCandidates,omitempty"`
	TimeoutMs     int             `json:"timeoutMs,omitempty"`
	Raw           json.RawMessage `json:"-"`
}

// Reply is a response to a Request ID.
type Reply struct {
	Type   string `json:"type"`
	ID     string `json:"id"`
	OK     bool   `json:"ok"`
	Result any    `json:"result,omitempty"`
	Error  string `json:"error,omitempty"`
}

// Event is an unsolicited message from the program.
type Event struct {
	Type     string `json:"type"`
	Event    string `json:"event,omitempty"`
	Listen   string `json:"listen,omitempty"`
	Upstream string `json:"upstream,omitempty"`
	Port     int    `json:"port,omitempty"`
	Error    string `json:"error,omitempty"`
	Level    string `json:"level,omitempty"`
	Text     string `json:"text,omitempty"`
}

// InfoResult is the result of an `info` request.
type InfoResult struct {
	Hostname string      `json:"hostname"`
	OS       string      `json:"os"`
	Arch     string      `json:"arch"`
	Primary  string      `json:"primary"`
	LANIPv4  []IfaceInfo `json:"lanIps"`
	AllIPv4  []IfaceInfo `json:"allIps,omitempty"`
	Version  string      `json:"version"`
}

// ProbeResult is the result of a `probe` request.
type ProbeResult struct {
	Host  string `json:"host"`
	Port  int    `json:"port"`
	OK    bool   `json:"ok"`
	Ms    int64  `json:"ms"`
	Error string `json:"error,omitempty"`
}

// ReverseResult is the result of a `reverse` request.
type ReverseResult struct {
	Listen string `json:"listen"`
	Port   int    `json:"port"`
}

// ParseRequest decodes one line of JSON. A line that is not a JSON object is reported
// as unknown (ignored), never as an error that could crash the loop.
func ParseRequest(line []byte) (Request, bool) {
	trimmed := strings.TrimSpace(string(line))
	if trimmed == "" || trimmed[0] != '{' {
		return Request{}, false
	}
	var req Request
	if err := json.Unmarshal([]byte(trimmed), &req); err != nil {
		return Request{}, false
	}
	req.Type = strings.TrimSpace(req.Type)
	if req.Type == "" {
		return Request{}, false
	}
	return req, true
}

// CanonicalType lowercases a request type for case-insensitive dispatch, keeping
// compound names (reverseStop, cliOpen) intact.
func CanonicalType(t string) string { return strings.ToLower(strings.TrimSpace(t)) }

// EncodeLine marshals a value as a single JSON line (no embedded newlines).
func EncodeLine(v any) ([]byte, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	return append(b, '\n'), nil
}
