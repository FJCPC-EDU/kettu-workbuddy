package main

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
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
	if err := os.WriteFile(bigInfo, make([]byte, maxImportBytes+1), 0o600); err != nil {
		t.Fatal(err)
	}
	old := time.Unix(1700000000, 0)
	for _, path := range []string{cnInfo, aiInfo, cliAuth, exportFile} {
		if err := os.Chtimes(path, old, old); err != nil {
			t.Fatal(err)
		}
	}

	res := scanAutoAt("windows", home, local, 12)
	if res.Skipped != 1 {
		t.Fatalf("expected the oversized candidate to be skipped, got %+v", res)
	}
	byName := map[string]protocol.ScanCandidate{}
	for _, cand := range res.Candidates {
		if !filepath.IsAbs(cand.Path) {
			t.Fatalf("candidate path must be absolute: %+v", cand)
		}
		byName[cand.Name] = cand
	}
	for _, name := range []string{"workbuddy-desktop.info", "workbuddy-desktop-ai.info", "auth.json", "workbuddy-accounts-20261228-101112.json"} {
		if _, ok := byName[name]; !ok {
			t.Fatalf("missing expected candidate %s in %+v", name, res.Candidates)
		}
	}
	for _, name := range []string{"unrelated.json", "keyblob", "too-big.info"} {
		if _, ok := byName[name]; ok {
			t.Fatalf("unexpected candidate %s in %+v", name, res.Candidates)
		}
	}
	if byName["workbuddy-desktop.info"].Site != "workbuddy" {
		t.Fatalf("CN desktop .info should hint workbuddy: %+v", byName["workbuddy-desktop.info"])
	}
	if byName["workbuddy-desktop-ai.info"].Site != "workbuddy-ai" {
		t.Fatalf("intl desktop .info should hint workbuddy-ai: %+v", byName["workbuddy-desktop-ai.info"])
	}
	if byName["workbuddy-accounts-20261228-101112.json"].Kind != "export" {
		t.Fatalf("Downloads file should be an export candidate: %+v", byName["workbuddy-accounts-20261228-101112.json"])
	}
	lastKind := ""
	for _, cand := range res.Candidates {
		if lastKind == "export" && cand.Kind == "credential" {
			t.Fatalf("credential candidates must come before export candidates: %+v", res.Candidates)
		}
		lastKind = cand.Kind
	}
}

func TestScanAutoOrdersNewestAndRespectsLimit(t *testing.T) {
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

	limited := scanAutoAt("windows", home, "", 2)
	if len(limited.Candidates) != 2 {
		t.Fatalf("limit should cap candidates: %+v", limited.Candidates)
	}
	if limited.Candidates[0].Name != "b.info" || limited.Candidates[1].Name != "a.info" {
		t.Fatalf("credentials should be newest first: %+v", limited.Candidates)
	}
	all := scanAutoAt("windows", home, "", 12)
	names := make([]string, 0, len(all.Candidates))
	for _, cand := range all.Candidates {
		names = append(names, cand.Name)
	}
	want := []string{"b.info", "a.info", "workbuddy-accounts-20261228-100000.json", "workbuddy-accounts-20261227-100000.json"}
	if strings.Join(names, ",") != strings.Join(want, ",") {
		t.Fatalf("unexpected candidate order: got %v want %v", names, want)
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

	linux := scanAutoAt("linux", home, "", 12)
	linuxNames := map[string]bool{}
	for _, cand := range linux.Candidates {
		linuxNames[cand.Name] = true
	}
	if !linuxNames["workbuddy-desktop.info"] || !linuxNames["auth.json"] {
		t.Fatalf("linux layout candidates missing: %+v", linux.Candidates)
	}
	if linuxNames["workbuddy-desktop-ai.info"] {
		t.Fatalf("darwin path must not be scanned on linux: %+v", linux.Candidates)
	}
	darwin := scanAutoAt("darwin", home, "", 12)
	if len(darwin.Candidates) == 0 || darwin.Candidates[0].Name != "workbuddy-desktop-ai.info" {
		t.Fatalf("darwin layout candidate missing: %+v", darwin.Candidates)
	}
}

func TestExportWriteAtWritesOnlyUnderDownloads(t *testing.T) {
	home := t.TempDir()
	data := `{"format":"workbuddy-accounts","accounts":[]}`
	name := "workbuddy-accounts-20200101-000000.json"
	res, err := exportWriteAt(home, name, data, 0)
	if err != nil {
		t.Fatal(err)
	}
	wantPath := filepath.Join(home, "Downloads", name)
	if res.Path != wantPath || res.Name != name || res.Bytes != len(data) {
		t.Fatalf("unexpected export result: %+v", res)
	}
	got, err := os.ReadFile(wantPath)
	if err != nil || string(got) != data {
		t.Fatalf("export content mismatch: %q %v", got, err)
	}
	// A second export in the same second never overwrites the first one.
	res2, err := exportWriteAt(home, name, data, 0)
	if err != nil {
		t.Fatal(err)
	}
	if res2.Name != "workbuddy-accounts-20200101-000000-2.json" {
		t.Fatalf("collision should add a numeric suffix: %+v", res2)
	}
	first, _ := os.ReadFile(wantPath)
	if string(first) != data {
		t.Fatal("first export was changed by the second")
	}
	// An empty name falls back to the current Beijing timestamp pattern.
	auto, err := exportWriteAt(home, "", data, 0)
	if err != nil {
		t.Fatal(err)
	}
	if !regexp.MustCompile(`^workbuddy-accounts-\d{8}-\d{6}\.json$`).MatchString(auto.Name) {
		t.Fatalf("unexpected generated name: %s", auto.Name)
	}
	if filepath.Dir(auto.Path) != filepath.Join(home, "Downloads") {
		t.Fatalf("export escaped Downloads: %s", auto.Path)
	}
	entries, err := os.ReadDir(filepath.Join(home, "Downloads"))
	if err != nil || len(entries) != 3 {
		t.Fatalf("expected exactly three files in Downloads: %v %v", entries, err)
	}
	if _, err := os.Stat(filepath.Join(home, "evil.json")); !os.IsNotExist(err) {
		t.Fatalf("export escaped the Downloads directory: %v", err)
	}
}

func TestExportWriteRejectsBadNamesAndPayloadsWithoutEchoingData(t *testing.T) {
	home := t.TempDir()
	valid := `{"accounts":[]}`
	for _, name := range []string{
		"../evil.json",
		"sub/workbuddy-accounts-20261228-101112.json",
		"workbuddy-accounts-evil.json",
		"workbuddy-accounts-20261228-101112.txt",
		"other.json",
	} {
		if _, err := exportWriteAt(home, name, valid, 0); err == nil {
			t.Fatalf("export name should be rejected: %q", name)
		}
	}
	secret := "secret-token-do-not-echo"
	for _, data := range []string{"", `{"access":"` + secret, string([]byte{0xff, 0xfe})} {
		_, err := exportWriteAt(home, "workbuddy-accounts-20261228-101112.json", data, 0)
		if err == nil {
			t.Fatalf("invalid payload should be rejected: %q", data)
		}
		if strings.Contains(err.Error(), secret) {
			t.Fatalf("error echoed payload data: %v", err)
		}
	}
	if _, err := exportWriteAt(home, "workbuddy-accounts-20261228-101112.json", valid, 4); err == nil {
		t.Fatal("oversized payload should be rejected by maxBytes")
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
