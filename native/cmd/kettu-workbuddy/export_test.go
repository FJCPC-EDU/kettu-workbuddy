package main

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"kettu-workbuddy/native/protocol"
)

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

func TestParseRequestExportWrite(t *testing.T) {
	req, ok := protocol.ParseRequest([]byte(`{"type":"exportWrite","id":"e1","name":"workbuddy-accounts-20261228-101112.json","data":"{}","maxBytes":1024}`))
	if !ok || protocol.CanonicalType(req.Type) != "exportwrite" || req.ID != "e1" || req.Name != "workbuddy-accounts-20261228-101112.json" || req.Data != "{}" || req.MaxBytes != 1024 {
		t.Fatalf("exportWrite request should decode: %+v ok=%v", req, ok)
	}
}

func TestSelectedBackupOnly(t *testing.T) {
	d := newDesktop(t)
	const name = "workbuddy-accounts-20261228-101112.json"
	const data = `{"format":"workbuddy-accounts","version":1,"accounts":[{"site":"workbuddy"},{"site":"workbuddy-ai"}]}`
	exported, err := exportWriteAt(d.base, name, data, 0)
	if err != nil {
		t.Fatal(err)
	}
	got, err := importRead(exported.Path, len(data))
	if err != nil || got.Text != data || got.Size != len(data) {
		t.Fatal("plugin backup round trip failed")
	}
	refuse := func(path string, limit int) {
		t.Helper()
		res, err := importRead(path, limit)
		if err == nil || res != (protocol.ImportResult{}) || strings.Contains(err.Error(), "private-fixture") || strings.Contains(err.Error(), d.base) {
			t.Fatal("unexpected file accepted or included in error")
		}
	}
	refuse(exported.Path, len(data)-1)
	refuse(name, 0)
	for _, other := range []string{"desktop.info", "auth.json", "storage.json", "other.sqlite", "workbuddy-accounts-backup.json"} {
		path := filepath.Join(d.base, other)
		writeFixture(t, path, data)
		refuse(path, 0)
	}
	bad := filepath.Join(d.base, name)
	for _, payload := range []string{"private-fixture", `{"accounts":[]}`, `{"format":"workbuddy-accounts","version":1,"accounts":[{"site":"other"}]}`, `{"format":"workbuddy-accounts","version":2,"accounts":[]}`, string([]byte{0xff})} {
		writeFixture(t, bad, payload)
		refuse(bad, 0)
	}
	if err := os.Link(exported.Path, filepath.Join(d.base, "linked")); err != nil {
		t.Fatal(err)
	}
	refuse(exported.Path, 0)
}
