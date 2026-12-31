package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kettu-workbuddy/native/protocol"
)

// TestCompanionEndToEnd spawns the real companion binary (built by
// scripts/build-native.mjs before `go test`) and drives it over stdin/stdout JSON lines.
func TestCompanionEndToEnd(t *testing.T) {
	bin := os.Getenv("WB_NATIVE_BIN")
	if bin == "" {
		bin = filepath.Join("..", "..", "..", "sh.kettu", "bin", "kettu-workbuddy-win32-x64.exe")
	}
	if _, err := os.Stat(bin); err != nil {
		t.Fatalf("build the companion before running these tests: %v", err)
	}
	cmd := exec.Command(bin)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cmd.Process.Kill(); _ = cmd.Wait() }()
	lines := make(chan map[string]any, 16)
	go func() {
		sc := bufio.NewScanner(stdout)
		sc.Buffer(make([]byte, 64*1024), 2*1024*1024)
		for sc.Scan() {
			var m map[string]any
			if json.Unmarshal(sc.Bytes(), &m) == nil {
				lines <- m
			}
		}
		close(lines)
	}()
	next := func() map[string]any {
		select {
		case m, ok := <-lines:
			if !ok {
				t.Fatal("companion closed stdout before replying")
			}
			return m
		case <-time.After(5 * time.Second):
			t.Fatal("timed out waiting for companion output")
			return nil
		}
	}
	send := func(v any) {
		b, _ := json.Marshal(v)
		if _, err := stdin.Write(append(b, '\n')); err != nil {
			t.Fatal(err)
		}
	}
	hello := next()
	if hello["type"] != "hello" {
		t.Fatalf("expected hello first, got %v", hello)
	}
	send(map[string]any{"type": "unknownKind", "id": "u1"})
	send(map[string]any{"type": "ping", "id": "p1"})
	got := map[string]map[string]any{}
	for len(got) < 2 {
		m := next()
		if m["type"] == "reply" {
			got[fmt.Sprint(m["id"])] = m
		}
	}
	unknown := got["u1"]
	if unknown == nil || unknown["ok"] != false {
		t.Fatalf("unknown type should be a failed reply: %v", unknown)
	}
	if got["p1"]["ok"] != true {
		t.Fatalf("ping failed: %v", got["p1"])
	}

	// importRead accepts a plugin backup and refuses relative/missing paths.
	dir := t.TempDir()
	file := filepath.Join(dir, "workbuddy-accounts-20261228-101112.json")
	want := `{"format":"workbuddy-accounts","version":1,"accounts":[{"site":"workbuddy"}]}`
	if err := os.WriteFile(file, []byte(want), 0o600); err != nil {
		t.Fatal(err)
	}
	send(map[string]any{"type": "importRead", "id": "f1", "path": file})
	send(map[string]any{"type": "importRead", "id": "f2", "path": filepath.Base(file)})
	send(map[string]any{"type": "importRead", "id": "f3", "path": filepath.Join(dir, "workbuddy-accounts-20261228-101113.json")})
	for _, id := range []string{"f1", "f2", "f3"} {
		for got[id] == nil {
			m := next()
			if m["type"] == "reply" {
				got[fmt.Sprint(m["id"])] = m
			}
		}
	}
	if got["f1"]["ok"] != true || got["f1"]["result"].(map[string]any)["text"] != want {
		t.Fatalf("importRead text mismatch: %v", got["f1"])
	}
	if got["f2"]["ok"] != false || got["f3"]["ok"] != false {
		t.Fatalf("invalid paths must fail: %v / %v", got["f2"], got["f3"])
	}
	send(map[string]any{"type": "deviceToken", "id": "d1"})
	if denied := next(); denied["ok"] != false || denied["error"] != "workbuddy_device_proof_unavailable" || denied["result"] != nil {
		t.Fatal("a legacy device request must not issue a proof")
	}
	checkCompanionRelay(t, send, next)
	// Shutdown ends the process by itself.
	send(map[string]any{"type": "shutdown", "id": "s1"})
	if err := cmd.Wait(); err != nil {
		t.Fatal(err)
	}
}

// Send two different synthetic requests through the actual companion. Only the
// local test server sees the relay header. No external fetch or model is used.
func checkCompanionRelay(t *testing.T, send func(any), next func() map[string]any) {
	t.Helper()
	const slot = "fixed-loop"
	const listener = "fixture-listener"
	const path = "/workbuddy/v1/chat/completions"
	requests := map[string]string{
		"fixture-tool":  `{"messages":[{"role":"user","content":"hello"}],"tools":[{"type":"function","function":{"name":"echo"}}]}`,
		"fixture-image": `{"messages":[{"role":"user","content":[{"type":"image_url","image_url":{"url":"data:image/png;base64,AA=="}}]}]}`,
	}
	arrived := make(chan struct{}, 2)
	release := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := r.Header.Get("X-API-Key")
		body, err := io.ReadAll(r.Body)
		if err != nil || r.Method != http.MethodPost || r.URL.Path != "/"+listener+path || r.Header.Get("X-WB-Relay-Secret") != listener || requests[key] == "" || string(body) != requests[key] {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		arrived <- struct{}{}
		select {
		case <-release:
			_, _ = io.WriteString(w, "reply-"+key)
		case <-r.Context().Done():
		}
	}))
	defer upstream.Close()
	send(protocol.Request{Type: "reverse", ID: "r1", Key: slot, Listen: "127.0.0.1:0", Upstream: upstream.URL, Token: listener})
	listening, reply := next(), next()
	if listening["event"] != "listening" || listening["id"] != slot || reply["id"] != "r1" || reply["ok"] != true {
		t.Fatal("companion failed to start a loopback proxy")
	}
	url := fmt.Sprintf("http://127.0.0.1:%v%s", listening["port"], path)
	send(protocol.Request{Type: "probe", ID: "probe1", Host: "127.0.0.1", Port: int(listening["port"].(float64))})
	checked := next()
	probe, _ := checked["result"].(map[string]any)
	if checked["id"] != "probe1" || probe["ok"] != true {
		t.Fatal("failed to check the local relay port")
	}
	client := http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{Proxy: nil}}
	defer client.CloseIdleConnections()
	done := make(chan bool, 2)
	for key, body := range requests {
		go func() {
			req, err := http.NewRequest(http.MethodPost, url, strings.NewReader(body))
			if err != nil {
				done <- false
				return
			}
			req.Header.Set("X-API-Key", key)
			res, err := client.Do(req)
			if err != nil {
				done <- false
				return
			}
			defer res.Body.Close()
			got, err := io.ReadAll(res.Body)
			done <- (err == nil && res.StatusCode == 200 && string(got) == "reply-"+key && res.Header.Get("X-WB-Relay-Secret") == "")
		}()
	}
	for range requests {
		select {
		case <-arrived:
		case <-time.After(4 * time.Second):
			close(release)
			t.Fatal("two requests did not reach the local listener concurrently")
		}
	}
	close(release)
	for range requests {
		if !<-done {
			t.Fatal("incorrect relay response")
		}
	}
	send(protocol.Request{Type: "reverseStop", ID: "r2", Key: slot})
	stopped, ack := next(), next()
	if stopped["id"] == "r2" {
		stopped, ack = ack, stopped
	}
	if stopped["id"] != slot || stopped["event"] != "stopped" || ack["id"] != "r2" || ack["ok"] != true {
		t.Fatal("missing stop event or reply")
	}
}

func TestProbeLimitedToLoopbackRelay(t *testing.T) {
	for _, req := range []protocol.Request{{Host: "::1", Port: 57675}, {Host: "127.0.0.1", Port: 1023}, {Host: "127.0.0.1", Port: 65536}} {
		if res := probeHostPort(req.Host, req.Port, time.Millisecond); res.OK || res.Error != "invalid host or port" {
			t.Error("only the IPv4 loopback relay port range should be accepted")
		}
	}
}

// Use synthetic host metadata instead of enumerating the machine running tests.
func TestBuildInfoFromFixtures(t *testing.T) {
	out := buildInfo("fixture-host", []protocol.Iface{{
		Name: "fixture-adapter", Flags: net.FlagUp, MTU: 1500,
		Addrs: []net.Addr{&net.IPNet{IP: net.IPv4(10, 250, 0, 2), Mask: net.CIDRMask(24, 32)}},
	}})
	if out.Hostname != "fixture-host" || out.OS == "" || out.Arch == "" || out.Version != version {
		t.Fatalf("incomplete metadata: %+v", out)
	}
	if out.Primary != "10.250.0.2" || len(out.LANIPv4) != 1 || len(out.AllIPv4) != 1 {
		t.Fatalf("unexpected fixture addresses: %+v", out)
	}
}
