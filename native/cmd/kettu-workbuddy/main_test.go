package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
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

	// importRead: a real temp file is read back as text; relative/missing paths fail.
	dir := t.TempDir()
	file := filepath.Join(dir, "accounts.json")
	want := `{"accounts":[{"site":"workbuddy"}]}`
	if err := os.WriteFile(file, []byte(want), 0o600); err != nil {
		t.Fatal(err)
	}
	send(map[string]any{"type": "importRead", "id": "f1", "path": file})
	send(map[string]any{"type": "importRead", "id": "f2", "path": "relative.json"})
	send(map[string]any{"type": "importRead", "id": "f3", "path": filepath.Join(dir, "missing.json")})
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
	// Shutdown ends the process by itself.
	send(map[string]any{"type": "shutdown", "id": "s1"})
	if err := cmd.Wait(); err != nil {
		t.Fatal(err)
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
