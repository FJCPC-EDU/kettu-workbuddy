package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"kettu-workbuddy/native/protocol"
)

// The browser-only plugin must reject obsolete file messages before touching
// either the explicit path or Downloads, regardless of name or contents.
func TestFileRequestsCannotReadOverwriteOrCreateBackups(t *testing.T) {
	home := t.TempDir()
	t.Setenv("USERPROFILE", home)
	t.Setenv("HOME", home)
	dir := filepath.Join(home, "Downloads")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	const existing = "workbuddy-accounts-20261228-101112.json"
	const original = "private-fixture"
	path := filepath.Join(dir, existing)
	if err := os.WriteFile(path, []byte(original), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"importRead", "exportWrite"} {
		for _, name := range []string{existing, "workbuddy-accounts-20261231-101112.json", "../other.json", ""} {
			var buf bytes.Buffer
			a := app{out: &syncWriter{w: bufio.NewWriter(&buf)}}
			a.handle(protocol.Request{Type: kind, ID: "req", Name: name, Path: filepath.Join(dir, name), Data: "{\"fixture\":true}"})
			var got protocol.Reply
			if json.Unmarshal(buf.Bytes(), &got) != nil || got.ID != "req" || got.OK || got.Result != nil ||
				got.Error == "" || strings.Contains(buf.String(), "fixture") || strings.Contains(buf.String(), "json") {
				t.Fatal("file request was accepted or echoed private data")
			}
		}
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != original {
		t.Fatal("existing backup changed")
	}
	for _, folder := range []string{dir, home} {
		if files, err := os.ReadDir(folder); err != nil || len(files) != 1 {
			t.Fatal("unexpected new file")
		}
	}
}
