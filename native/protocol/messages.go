package protocol

import (
	"encoding/json"
	"strings"
)

// Message types exchanged over stdin/stdout (one JSON object per line).
//
// Script -> Program:
//   info       {id}                         host + OS + LAN IPv4 list
//   probe      {id, host, port, timeoutMs}  loopback relay port check (optional)
//   reverse    {id, listen, upstream, token}  start a local reverse proxy:
//                                            listens on `listen` (127.0.0.1:port or a private IPv4:port),
//                                            forwards every request to `upstream` (the Kettu
//                                            listener origin + secret path), adding the
//                                            secret `X-WB-Relay-Secret: <token>` header and
//                                            the original client address in X-Forwarded-For.
//   reverseStop {id}
//   workbuddyStatus {id}                    read-only WorkBuddy installation metadata
//                                            (deviceTokenStatus is a legacy alias)
//   backupExport {id, data}                 v2 profile document, never a path or filename
//   backupImport {id}                       one file chosen in the native dialog
//   ping       {id}
//   shutdown   {}
//
// Program -> Script:
//   hello      {}                           once after start (before reading stdin)
//   reply      {id, ok, result?, error?}    answer to a request
//   reverse    {event: "listening"|"stopped"|"error", listen, upstream?, port?, error?}
//   log        {level, text}                diagnostics on stdout (also mirrored to stderr)
//
// Unknown requests with an ID receive a failed reply.

// Request is the envelope the script sends.
type Request struct {
	Type      string `json:"type"`
	ID        string `json:"id,omitempty"`
	Key       string `json:"key,omitempty"` // proxy slot key for reverse/reverseStop; never the request id
	Host      string `json:"host,omitempty"`
	Port      int    `json:"port,omitempty"`
	Listen    string `json:"listen,omitempty"`
	Upstream  string `json:"upstream,omitempty"`
	Token     string `json:"token,omitempty"`
	Path      string `json:"path,omitempty"`
	Name      string `json:"name,omitempty"`
	Data      string `json:"data,omitempty"`
	MaxBytes  int    `json:"maxBytes,omitempty"`
	TimeoutMs int    `json:"timeoutMs,omitempty"`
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

// WorkBuddyInstall contains only display metadata. No local paths leave the detector.
type WorkBuddyInstall struct {
	Client  string `json:"client"`
	Version string `json:"version"`
	Layout  string `json:"layout"`
}

// Finding a signed installation confers no permission to sign in or issue proofs.
type WorkBuddyStatus struct {
	Found                []WorkBuddyInstall `json:"found"`
	Count                int                `json:"count"`
	NativeLoginSupported bool               `json:"nativeLoginSupported"`
	DeviceTokenSupported bool               `json:"deviceTokenSupported"`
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
	// The generic envelope ignores unknown fields. File operations must reject
	// them, including empty path overrides and duplicate / case-folded names.
	if kind := CanonicalType(req.Type); kind == "backupexport" || kind == "backupimport" {
		keys := []string{"type", "id"}
		if kind == "backupexport" {
			keys = append(keys, "data")
		}
		if fields, ok := ExactObject(line, keys...); !ok || len(fields) != len(keys) {
			return Request{}, false
		}
	}
	return req, true
}

// CanonicalType lowercases a request type for case-insensitive dispatch, keeping
// compound names (reverseStop, workbuddyStatus) intact.
func CanonicalType(t string) string { return strings.ToLower(strings.TrimSpace(t)) }

// EncodeLine marshals a value as a single JSON line (no embedded newlines).
func EncodeLine(v any) ([]byte, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	return append(b, '\n'), nil
}
