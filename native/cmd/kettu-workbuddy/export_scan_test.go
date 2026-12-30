package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"

	"testing"
	"time"

	"kettu-workbuddy/native/protocol"
)

func writeFixture(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

// Exercise native dispatch directly as well as the real pipe in main_test.go.
func assertRetired(t *testing.T, req protocol.Request) {
	t.Helper()
	var out bytes.Buffer
	a := &app{out: &syncWriter{w: bufio.NewWriter(&out)}}
	req.ID = "retired"
	a.handle(req)
	var reply protocol.Reply
	if json.Unmarshal(out.Bytes(), &reply) != nil || reply.ID != req.ID || reply.OK || reply.Result != nil || reply.Error != "unsupported by CodeBuddy" {
		t.Fatalf("%s was not rejected with a safe error", req.Type)
	}
}

func TestScanAutoAtWindowsLayout(t *testing.T) {
	home := t.TempDir()
	local := filepath.Join(home, "AppData", "Local")
	authDir := filepath.Join(local, "CodeBuddyExtension", "Data", "Public", "auth")
	cnInfo := filepath.Join(home, ".workbuddy", "auth", "workbuddy-desktop.info")
	aiInfo := filepath.Join(authDir, "workbuddy-desktop-ai.info")
	cliAuth := filepath.Join(authDir, "auth.json")
	exportFile := filepath.Join(home, "Downloads", "workbuddy-accounts-20261228-101112.json")
	unrelated := filepath.Join(home, "Downloads", "unrelated.json")
	bigInfo := filepath.Join(authDir, "too-big.info")
	keyblob := filepath.Join(home, ".workbuddy", "keyblob")
	writeFixture(t, cnInfo, `{"auth":{"accessToken":"cn-token-12345678"}}`)
	writeFixture(t, aiInfo, `{"auth":{"accessToken":"ai-token-12345678"}}`)
	writeFixture(t, cliAuth, `{"accessToken":"cli-token-12345678"}`)
	writeFixture(t, exportFile, `{"accounts":[]}`)
	writeFixture(t, unrelated, `{"accounts":[]}`)
	writeFixture(t, keyblob, `not-a-candidate`)
	if err := os.WriteFile(bigInfo, make([]byte, 2<<20+1), 0o600); err != nil {
		t.Fatal(err)
	}
	old := time.Unix(1700000000, 0)
	for _, path := range []string{cnInfo, aiInfo, cliAuth, exportFile} {
		if err := os.Chtimes(path, old, old); err != nil {
			t.Fatal(err)
		}
	}

	t.Setenv("USERPROFILE", home)
	t.Setenv("LOCALAPPDATA", local)
	assertRetired(t, protocol.Request{Type: "scanAuto", MaxCandidates: 12})
	for _, path := range []string{cnInfo, aiInfo, cliAuth, exportFile, unrelated, bigInfo, keyblob} {
		assertRetired(t, protocol.Request{Type: "importRead", Path: path})
	}
}

func TestScanAutoRefusesEveryCandidateLimit(t *testing.T) {
	home := t.TempDir()
	authDir := filepath.Join(home, ".workbuddy", "auth")
	a := filepath.Join(authDir, "a.info")
	b := filepath.Join(authDir, "b.info")
	exp1 := filepath.Join(home, "Downloads", "workbuddy-accounts-20261227-100000.json")
	exp2 := filepath.Join(home, "Downloads", "workbuddy-accounts-20261228-100000.json")
	for _, path := range []string{a, b, exp1, exp2} {
		writeFixture(t, path, `{"accounts":[]}`)
	}
	base := time.Unix(1700000000, 0)
	_ = os.Chtimes(a, base, base)
	_ = os.Chtimes(b, base.Add(time.Hour), base.Add(time.Hour))
	_ = os.Chtimes(exp1, base.Add(2*time.Hour), base.Add(2*time.Hour))
	_ = os.Chtimes(exp2, base.Add(3*time.Hour), base.Add(3*time.Hour))

	t.Setenv("USERPROFILE", home)
	for _, limit := range []int{0, 2, 12, 100} {
		assertRetired(t, protocol.Request{Type: "scanAuto", MaxCandidates: limit})
	}
}

func TestScanAutoOtherPlatformLayouts(t *testing.T) {
	home := t.TempDir()
	linuxInfo := filepath.Join(home, ".local", "share", "CodeBuddyExtension", "Data", "Public", "auth", "workbuddy-desktop.info")
	linuxCli := filepath.Join(home, ".config", "workbuddy", "auth.json")
	darwinInfo := filepath.Join(home, "Library", "Application Support", "WorkBuddy", "auth", "workbuddy-desktop-ai.info")
	writeFixture(t, linuxInfo, `{"auth":{"accessToken":"linux-token-123"}}`)
	writeFixture(t, linuxCli, `{"accessToken":"cli-token-123"}`)
	writeFixture(t, darwinInfo, `{"auth":{"accessToken":"mac-token-123"}}`)

	t.Setenv("HOME", home)
	assertRetired(t, protocol.Request{Type: "scanAuto"})
	for _, path := range []string{linuxInfo, linuxCli, darwinInfo} {
		assertRetired(t, protocol.Request{Type: "importRead", Path: path})
	}
}

func TestExportWriteNeverChangesDownloads(t *testing.T) {
	home := t.TempDir()
	t.Setenv("USERPROFILE", home)
	name := "workbuddy-accounts-20200101-000000.json"
	path := filepath.Join(home, "Downloads", name)
	writeFixture(t, path, "unchanged")
	for _, n := range []string{name, name, ""} {
		assertRetired(t, protocol.Request{Type: "exportWrite", Name: n, Data: "{}"})
	}
	files, err := os.ReadDir(filepath.Dir(path))
	if err != nil || len(files) != 1 {
		t.Fatal("unexpected export")
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != "unchanged" {
		t.Fatal("export overwritten")
	}
}

func TestExportWriteRejectsBadNamesAndPayloadsWithoutEchoingData(t *testing.T) {
	home := t.TempDir()
	t.Setenv("USERPROFILE", home)
	valid := `{"accounts":[]}`
	for _, name := range []string{
		"../evil.json",
		"sub/workbuddy-accounts-20261228-101112.json",
		"workbuddy-accounts-evil.json",
		"workbuddy-accounts-20261228-101112.txt",
		"other.json",
	} {
		assertRetired(t, protocol.Request{Type: "exportWrite", Name: name, Data: valid})
	}
	t.Setenv("USERPROFILE", home)
	for _, data := range []string{"", "private-fixture", string([]byte{0xff, 0xfe}), valid} {
		assertRetired(t, protocol.Request{Type: "exportWrite", Name: "workbuddy-accounts-20261228-101112.json", Data: data, MaxBytes: 4})
	}
	if _, err := os.Stat(filepath.Join(home, "Downloads", "workbuddy-accounts-20261228-101112.json")); !os.IsNotExist(err) {
		t.Fatalf("failed exports must not leave a file behind: %v", err)
	}
}

func TestParseRequestExportWriteAndScanAuto(t *testing.T) {
	req, ok := protocol.ParseRequest([]byte(`{"type":"exportWrite","id":"e1","name":"workbuddy-accounts-20261228-101112.json","data":"{}","maxBytes":1024}`))
	if !ok || protocol.CanonicalType(req.Type) != "exportwrite" || req.ID != "e1" || req.Name != "workbuddy-accounts-20261228-101112.json" || req.Data != "{}" || req.MaxBytes != 1024 {
		t.Fatalf("exportWrite request should decode: %+v ok=%v", req, ok)
	}
	req, ok = protocol.ParseRequest([]byte(`{"type":"scanAuto","id":"s1","maxCandidates":7}`))
	if !ok || protocol.CanonicalType(req.Type) != "scanauto" || req.ID != "s1" || req.MaxCandidates != 7 {
		t.Fatalf("scanAuto request should decode: %+v ok=%v", req, ok)
	}
}
