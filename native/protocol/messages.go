package protocol

import (
	"encoding/json"
	"strings"
)

// Message types exchanged over stdin/stdout (one JSON object per line).
//
// Script -> Program:
//   info       {id}                         host + OS + LAN IPv4 list
//   probe      {id, host, port, timeoutMs}  TCP reachability probe (optional)
//   reverse    {id, listen, upstream, token}  start a local reverse proxy:
//                                            listens on `listen` (127.0.0.1:port or 0.0.0.0:port),
//                                            forwards every request to `upstream` (the Kettu
//                                            listener origin + secret path), adding the
//                                            secret `X-WB-Relay-Secret: <token>` header and
//                                            the original client address in X-Forwarded-For.
//   reverseStop {id}
//   importRead {id, path, maxBytes}         read a local file the user picked in the panel
//                                            (read-only, UTF-8 or base64, bounded)
//   scanAuto   {id, maxCandidates}          list bounded local WorkBuddy credential/export
//                                            candidates (metadata only, read-only; no contents)
//   exportWrite {id, name, data, maxBytes}  write an account export JSON file into the
//                                            user's Downloads directory (bounded, UTF-8)
//   ping       {id}
//   cliAvailable {id}                        check installed program only, no account lookup
//   cliLogin   {id, key, uid?, site, profile} sign in and recheck a fresh private CLI login
//   cliForget  {id, key, uid, site, profile}  cancel and remove only that local login
//   cliCheck   {id, key, uid?, site}          verify or explicitly add the signed-in CLI account
//   cliCatalog {id, key, uid, site, profile?} verified account's model metadata, no prompt
//   cliOpen    {id, key, uid, site, model, profile?}  open and verify one isolated text turn
//   cliPart / cliSend {id, key, data}        append / commit text messages over stdin
//   cliRead / cliCancel {id, key}            pull a text fragment / stop the turn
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

// ImportResult is the result of an `importRead` request.
type ImportResult struct {
	Path      string `json:"path"`
	Name      string `json:"name"`
	Size      int    `json:"size"`
	Text      string `json:"text,omitempty"`
	Base64    string `json:"base64,omitempty"`
	Truncated bool   `json:"truncated,omitempty"`
}

// ScanCandidate describes one local credential or export file found by `scanAuto`.
// Only metadata is returned; callers read the chosen path with `importRead`.
type ScanCandidate struct {
	Path  string `json:"path"`
	Name  string `json:"name"`
	Kind  string `json:"kind"` // "credential" or "export"
	Site  string `json:"site,omitempty"`
	Size  int64  `json:"size"`
	MTime int64  `json:"mtimeMs"`
}

// ScanResult is the result of a `scanAuto` request.
type ScanResult struct {
	Candidates []ScanCandidate `json:"candidates"`
	Searched   int             `json:"searched"`
	Skipped    int             `json:"skipped"`
}

// ExportWriteResult is the result of an `exportWrite` request.
type ExportWriteResult struct {
	Path  string `json:"path"`
	Name  string `json:"name"`
	Bytes int    `json:"bytes"`
}

// StateAdoptResult is the result of a `stateAdopt` request: account records kept by
// an earlier install of this plugin on the same computer, when the current install has none.
type StateAdoptResult struct {
	Found  bool                       `json:"found"`
	From   string                     `json:"from,omitempty"`
	Count  int                        `json:"count"`
	Values map[string]json.RawMessage `json:"values,omitempty"`
}

// DeviceTokenResult is the result of a `deviceToken` request: one real token made by the
// installed official WorkBuddy Turing SDK. Token travels only over the local stdio pipe.
type DeviceTokenResult struct {
	Ready  bool   `json:"ready"`
	Bytes  int    `json:"bytes"`
	SDK    string `json:"sdk,omitempty"`
	Client string `json:"client,omitempty"`
	Token  string `json:"token,omitempty"`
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
// compound names (reverseStop, importRead) intact.
func CanonicalType(t string) string { return strings.ToLower(strings.TrimSpace(t)) }

// EncodeLine marshals a value as a single JSON line (no embedded newlines).
func EncodeLine(v any) ([]byte, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	return append(b, '\n'), nil
}
