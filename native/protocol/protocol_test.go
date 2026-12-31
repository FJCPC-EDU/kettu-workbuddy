package protocol

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestParseRequest(t *testing.T) {
	req, ok := ParseRequest([]byte(`{"type":"info","id":"a1"}`))
	if !ok || req.Type != "info" || req.ID != "a1" {
		t.Fatalf("unexpected parse: %+v ok=%v", req, ok)
	}
	if _, ok := ParseRequest([]byte("not json")); ok {
		t.Fatal("non-JSON line must be ignored")
	}
	if _, ok := ParseRequest([]byte("")); ok {
		t.Fatal("empty line must be ignored")
	}
	if _, ok := ParseRequest([]byte(`{"id":"x"}`)); ok {
		t.Fatal("message without type must be ignored")
	}
	req, ok = ParseRequest([]byte(`{"type":" REVERSE ","id":"r","listen":"127.0.0.1:1"}`))
	if !ok || CanonicalType(req.Type) != "reverse" || req.Listen != "127.0.0.1:1" {
		t.Fatalf("type must be trimmed and dispatched case-insensitively: %+v", req)
	}
	req, ok = ParseRequest([]byte(`{"type":"workbuddyStatus","id":"f"}`))
	if !ok || req.Type != "workbuddyStatus" {
		t.Fatalf("compound type must keep its case: %+v", req)
	}
}

func TestEncodeLineSingleLine(t *testing.T) {
	b, err := EncodeLine(map[string]any{"type": "reply", "result": map[string]any{"text": "a\nb"}})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Count(string(b), "\n") != 1 || !strings.HasSuffix(string(b), "\n") {
		t.Fatalf("expected exactly one trailing newline: %q", b)
	}
	var decoded map[string]any
	if err := json.Unmarshal(b, &decoded); err != nil {
		t.Fatal(err)
	}
}

func TestValidateListenAndUpstream(t *testing.T) {
	for _, ok := range []string{"127.0.0.1:57675", "0.0.0.0:1024", "127.0.0.1:65535", "192.168.1.5:57675", "10.0.0.5:57675"} {
		if err := ValidateListen(ok); err != nil {
			t.Errorf("%s should be valid: %v", ok, err)
		}
	}
	for _, bad := range []string{"127.0.0.1:80", "127.0.0.1:70000", "localhost:57675", "8.8.8.8:57675", "224.0.0.1:57675", "::1:57675", "nope"} {
		if err := ValidateListen(bad); err == nil {
			t.Errorf("%s should be refused", bad)
		}
	}
	if _, err := ValidateUpstream("http://127.0.0.1:57675"); err != nil {
		t.Fatalf("loopback upstream: %v", err)
	}
	for _, bad := range []string{"http://192.168.1.2:57675", "ftp://127.0.0.1:1", "http://127.0.0.1", "://"} {
		if _, err := ValidateUpstream(bad); err == nil {
			t.Errorf("upstream %s should be refused", bad)
		}
	}
}

func TestReverseProxyForwardsWithTokenAndStreams(t *testing.T) {
	// Fake Kettu listener: requires the secret header, answers /workbuddy/v1/models and an SSE /workbuddy/v1/chat.
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-WB-Relay-Secret") != "listener-secret-123" {
			w.WriteHeader(404)
			_, _ = io.WriteString(w, "Not found.")
			return
		}
		switch r.URL.Path {
		case "/listener-secret-123/workbuddy/v1/models":
			if r.Header.Get("Authorization") != "Bearer wk-user-key" {
				w.WriteHeader(401)
				_, _ = io.WriteString(w, `{"error":{"code":"invalid_api_key"}}`)
				return
			}
			w.Header().Set("content-type", "application/json")
			_, _ = io.WriteString(w, `{"object":"list","data":[]}`)
		case "/listener-secret-123/workbuddy/v1/chat/completions":
			w.Header().Set("content-type", "text/event-stream")
			fl := w.(http.Flusher)
			for i := 0; i < 3; i++ {
				_, _ = io.WriteString(w, "data: {\"i\":"+string(rune('0'+i))+"}\n\n")
				fl.Flush()
			}
		case "/listener-secret-123/health":
			w.Header().Set("content-type", "application/json")
			_, _ = io.WriteString(w, `{"ok":true}`)
		default:
			w.WriteHeader(404)
			_, _ = io.WriteString(w, "Not found.")
		}
	}))
	defer upstream.Close()

	var events []ReverseEvent
	p, err := Start(context.Background(), ReverseOptions{
		Listen:   "127.0.0.1:0",
		Upstream: upstream.URL,
		Token:    "listener-secret-123",
		OnEvent:  func(ev ReverseEvent) { events = append(events, ev) },
	})
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	base := "http://127.0.0.1:" + itoa(p.Port())

	// Client without the user key gets the listener's 401 through the proxy.
	for _, path := range []string{"/v1/models", "/v1/chat/completions", "/v1/cn/messages", "/v1/responses"} {
		res, err := http.Get(base + path)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusUnauthorized {
			t.Fatalf("proxy supplied a listener secret to %s", path)
		}
	}
	res, err := http.Get(base + "/workbuddy/v1/models")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 401 {
		t.Fatalf("expected 401 without user key, got %d", res.StatusCode)
	}
	// With the user key it passes and the secret is injected internally.
	req, _ := http.NewRequest("GET", base+"/workbuddy/v1/models", nil)
	req.Header.Set("Authorization", "Bearer wk-user-key")
	res, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || !strings.Contains(string(body), `"object":"list"`) {
		t.Fatalf("expected list through proxy: %d %s", res.StatusCode, body)
	}
	// A public path is served as the fixed path: /health is public (reached as /<secret>/health).
	res, err = http.Get(base + "/health")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 200 {
		t.Fatalf("expected public /health through the proxy, got %d", res.StatusCode)
	}
	// Unknown routes stay 404 without forwarding the listener secret.
	res, err = http.Get(base + "/secret-not-workbuddy")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 404 {
		t.Fatalf("unknown path should be 404, got %d", res.StatusCode)
	}
	// The legacy listener path (/<secret>/workbuddy/...) passes through unchanged.
	res, err = http.Get(base + "/listener-secret-123/workbuddy/v1/models")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 401 {
		t.Fatalf("legacy path without user key should still get the listener's 401, got %d", res.StatusCode)
	}

	// Streaming SSE passes chunk by chunk (the handler flushes each event).
	req, _ = http.NewRequest("POST", base+"/workbuddy/v1/chat/completions", strings.NewReader(`{"model":"m"}`))
	res, err = http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, 256)
	n, _ := res.Body.Read(buf)
	first := string(buf[:n])
	res.Body.Close()
	if res.StatusCode != 200 || !strings.Contains(first, "data:") {
		t.Fatalf("expected streamed event, got %d %q", res.StatusCode, first)
	}

	// Oversized bodies are refused before forwarding.
	big := strings.Repeat("x", 4*1024*1024+128*1024)
	res, err = http.Post(base+"/workbuddy/v1/chat/completions", "application/json", strings.NewReader(big))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 413 {
		t.Fatalf("oversized body should be 413, got %d", res.StatusCode)
	}

	if len(events) == 0 || events[0].Event != "listening" {
		t.Fatalf("expected listening event, got %+v", events)
	}
}

func TestReverseProxyStreamTermination(t *testing.T) {
	const frame = "data: first\n\n"
	for _, mode := range []string{"truncated", "complete", "cancelled"} {
		t.Run(mode, func(t *testing.T) {
			upstreamDone := make(chan struct{})
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				defer close(upstreamDone)
				w.Header().Set("Content-Type", "text/event-stream")
				_, _ = io.WriteString(w, frame)
				w.(http.Flusher).Flush()
				switch mode {
				case "truncated":
					panic(http.ErrAbortHandler) // close without the final chunk
				case "cancelled":
					<-r.Context().Done()
				}
			}))
			defer upstream.Close()
			proxy, err := Start(context.Background(), ReverseOptions{
				Listen: "127.0.0.1:0", Upstream: upstream.URL, Token: "fixture-stream-secret",
			})
			if err != nil {
				t.Fatal(err)
			}
			defer proxy.Close()
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			req, err := http.NewRequestWithContext(ctx, "GET", "http://127.0.0.1:"+itoa(proxy.Port())+"/workbuddy/v1/responses", nil)
			if err != nil {
				t.Fatal(err)
			}
			res, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer res.Body.Close()
			if res.StatusCode != http.StatusOK || len(res.TransferEncoding) != 1 || res.TransferEncoding[0] != "chunked" {
				t.Fatalf("expected chunked 200, got %d %v", res.StatusCode, res.TransferEncoding)
			}
			if mode == "cancelled" {
				buf := make([]byte, len(frame))
				if _, err := io.ReadFull(res.Body, buf); err != nil || string(buf) != frame {
					t.Fatalf("did not receive first frame: %q, %v", buf, err)
				}
				cancel()
				select {
				case <-upstreamDone:
				case <-time.After(2 * time.Second):
					t.Fatal("client cancellation did not reach the upstream")
				}
				return
			}
			body, err := io.ReadAll(res.Body)
			if string(body) != frame || (mode == "truncated" && err != io.ErrUnexpectedEOF) || (mode == "complete" && err != nil) {
				t.Fatalf("unexpected body or termination: %q, %v", body, err)
			}
		})
	}
}

func TestIsLoopbackAndPrivateLAN(t *testing.T) {
	for _, s := range []string{"127.0.0.1:1234", "[::1]:1234"} {
		if !IsLoopback(s) {
			t.Errorf("%s should be loopback", s)
		}
	}
	for _, s := range []string{"192.168.1.9:1", "10.0.0.5:1", "172.16.0.1:1", "100.64.1.1:1", "169.254.1.1:1"} {
		if !IsPrivateLAN(s) {
			t.Errorf("%s should be private LAN", s)
		}
	}
	for _, s := range []string{"8.8.8.8:1", "203.0.113.5:1", "172.32.0.1:1"} {
		if IsPrivateLAN(s) {
			t.Errorf("%s must not be private LAN", s)
		}
	}
	// A real loopback connect works.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	_ = time.Now
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b [8]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	return string(b[i:])
}
