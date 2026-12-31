package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"kettu-workbuddy/native/protocol"
)

const (
	fixtureBackup = `{"format":"workbuddy-accounts","version":2,"exportedAt":"2026-12-31T03:04:05.000Z","count":1,"mode":"weight","accounts":[{"site":"workbuddy-ai","uid":"fixture-user-1001","name":"合成 🌱","enterpriseId":"team-7","enterpriseName":"合成企业","tags":["合成标签"],"routing":{"enabled":false,"order":4,"weight":7,"manual":true}}]}`
	fixtureV1     = `{"format":"workbuddy-accounts","version":1,"exportedAt":"2026-12-31T03:04:05.000Z","count":2,"accounts":[{"site":"workbuddy","uid":"synthetic-user-1","name":"旧账号","enterpriseId":"","enterpriseName":"","domain":"https://private-fixture.invalid","tokenType":"Bearer","access":"private-fixture-access","refresh":"private-fixture-refresh","expired":true,"identity":"cli","expires":"2026-12-01T10:00:00.000Z","refreshExpiresAt":"2027-01-01T00:00:00.000Z","createdAt":"2026-11-30T10:00:00.000Z","loginAt":"2026-11-30T10:00:00.000Z","accessLifeMs":86400000,"expiredReason":"private-fixture-error"},{"site":"workbuddy-ai","uid":"anonymous_fragment","name":"private-fixture-name","source":"key","kind":"key","key":"private-fixture-key"}]}`
	fixtureV1Name = "workbuddy-accounts-20261231-110405-2.json"
)

func TestBackupLegacySelectionReducesToProfiles(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, fixtureV1Name)
	if os.WriteFile(path, []byte(fixtureV1), 0600) != nil {
		t.Fatal("cannot stage v1 fixture")
	}
	b := &accountBackups{pick: func(context.Context) (string, error) { return path, nil }}
	result, err := b.choose(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := result.(backupSelection)
	if got.Count != 2 || got.Version != 1 || got.Mode != "" || got.FileName != fixtureV1Name || len(got.Accounts) != 1 ||
		got.Accounts[0].UID != "synthetic-user-1" || got.Accounts[0].Name != "旧账号" || got.Accounts[0].Routing != (backupRoute{Enabled: true, Weight: 1}) {
		t.Fatal("legacy identity or neutral routing mismatch")
	}
	reply, _ := json.Marshal(result)
	for _, banned := range []string{"private-fixture", "fragment", dir, "access", "refresh", "token", "domain", "identity", "cli", "expired", "Bearer"} {
		if bytes.Contains(reply, []byte(banned)) {
			t.Fatal("legacy data leaked to the script")
		}
	}
	if original, err := os.ReadFile(path); err != nil || string(original) != fixtureV1 {
		t.Fatal("a selected file must be read-only")
	}
}

func TestBackupStrictSchemas(t *testing.T) {
	if _, err := decodeBackup([]byte(fixtureBackup), 2); err != nil {
		t.Fatal(err)
	}
	for _, pair := range [][2]string{
		{"workbuddy-accounts", "another-application"}, {`"version":2`, `"version":1`}, {`"version":2`, `"version":2,"version":2`},
		{`"count":1`, `"count":0`}, {`"count":1`, `"count":2`}, {`"count":1`, `"count":501`}, {`"count":1`, `"count":1.0`},
		{"2026-12-31", "2026-02-30"}, {"workbuddy-ai", "cn"}, {"workbuddy-ai", "__proto__"}, {"workbuddy-ai", "https://invalid.invalid"},
		{"fixture-user-1001", ""}, {"fixture-user-1001", "anonymous_part"}, {"fixture-user-1001", "a b"}, {"fixture-user-1001", strings.Repeat("a", 129)},
		{"team-7", ""}, {"team-7", `foo\r\nbar`}, {"team-7", "a/b"}, {"合成企业", `\ud800`}, {"合成 🌱", "Bearer private-fixture"},
		{`"tags"`, `"access":"private-fixture","tags"`}, {`"tags"`, `"__proto__":{},"tags"`}, {`"tags"`, `"Tags"`},
		{`"uid"`, `"uid":"x","\u0075id"`}, {`"合成标签"`, `null`}, {`"合成标签"`, `"a","a"`}, {"合成标签", strings.Repeat("a", 65)},
		{`"weight":7`, `"weight":1001`}, {`"order":4`, `"order":-1`}, {`"enabled":false`, `"enabled":null`},
		{`"manual":true`, `"manual":1`}, {`"manual":true`, `"manual":true,"token":"private-fixture"`}, {`"mode":"weight"`, `"mode":"invalid"`},
	} {
		raw := strings.Replace(fixtureBackup, pair[0], pair[1], 1)
		if _, err := decodeBackup([]byte(raw), 2); err == nil {
			t.Errorf("malformed backup accepted after changing %q", pair[0])
		}
	}
	for _, raw := range []string{fixtureBackup, "[]", fixtureV1 + "{}", fixtureV1[:len(fixtureV1)-1], strings.Repeat(" ", backupMaxBytes+1),
		strings.Replace(fixtureV1, "旧账号", "private-fixture-refresh", 1), strings.Replace(fixtureV1, "旧账号", "x private-fixture-key", 1),
		strings.Replace(fixtureV1, "旧账号", "\xff", 1), strings.Replace(fixtureV1, "workbuddy-ai", "other", 1),
		strings.Replace(fixtureV1, "domain", "deviceToken", 1), strings.Replace(fixtureV1, `"expired":true`, `"expired":[]`, 1),
		strings.Replace(fixtureV1, `"access":"private-fixture-access"`, `"access":{}`, 1)} {
		if _, err := decodeBackup([]byte(raw), 1); err == nil || strings.Contains(err.Error(), "private-fixture") {
			t.Fatal("invalid v1 file returned data or error details")
		}
	}
}

func TestBackupV1NumericUID(t *testing.T) {
	input := strings.NewReplacer(`"synthetic-user-1"`, "123456", `"旧账号"`, "123456").Replace(fixtureV1)
	doc, err := decodeBackup([]byte(input), 1)
	if err != nil || doc.Accounts[0].UID != "123456" || doc.Accounts[0].Name != "123456" {
		t.Fatal("lossless historical user ID was not preserved")
	}
	for _, invalid := range []string{"0", "-1", "1.0", "1e2", "9007199254740992", "true", "null"} {
		if _, err := decodeBackup([]byte(strings.ReplaceAll(input, "123456", invalid)), 1); err == nil {
			t.Fatal("accepted an invalid or lossy numeric user ID")
		}
	}
}

func TestBackupSelectionRequiresPlainLocalFiles(t *testing.T) {
	dir := t.TempDir()
	other := filepath.Join(dir, "other-application.json")
	if os.WriteFile(other, []byte(fixtureV1), 0600) != nil {
		t.Fatal("cannot stage other fixture")
	}
	bad := []string{other, "", fixtureV1Name, filepath.Join(dir, "other.json"), filepath.Join(dir, "workbuddy-accounts-20260230-000000.json"),
		filepath.Join(dir, fixtureV1Name+".lnk"), filepath.Join(dir, fixtureV1Name+".txt"), filepath.Join(dir, fixtureV1Name+":stream"),
		dir + string(filepath.Separator) + ".." + string(filepath.Separator) + fixtureV1Name}
	for i, contents := range []string{fixtureBackup, strings.Repeat("x", backupFileLimit+1), "", "plain-credential", fixtureV1[:20]} {
		path := filepath.Join(dir, strings.Replace(fixtureV1Name, "-2.", "-"+string(rune('3'+i))+".", 1))
		if os.WriteFile(path, []byte(contents), 0600) != nil {
			t.Fatal("cannot stage invalid fixture")
		}
		bad = append(bad, path)
	}
	linked := filepath.Join(dir, fixtureV1Name)
	if err := os.Link(other, linked); err != nil {
		t.Fatal("cannot create synthetic hardlink")
	}
	bad = append(bad, linked)
	for _, path := range bad {
		b := &accountBackups{pick: func(context.Context) (string, error) { return path, nil }}
		result, err := b.choose(context.Background())
		if path == "" {
			if err != nil || result.(map[string]bool)["cancelled"] != true {
				t.Fatal("cancelled selection was not distinguished")
			}
		} else if err == nil || result != nil || strings.Contains(err.Error(), dir) {
			t.Fatal("unapproved selection returned data or exposed a path")
		}
	}
}

func TestBackupEnvelopeHasNoFileOverrides(t *testing.T) {
	for _, input := range []string{`{"type":"backupImport","id":"n1"}`, `{"type":"backupExport","id":"n2","data":"{}"}`} {
		if _, ok := protocol.ParseRequest([]byte(input)); !ok {
			t.Fatal("valid closed request rejected")
		}
		for _, tail := range []string{`"name":""`, `"path":""`, `"path":"fixture.json"`, `"maxBytes":0`, `"body":"fixture"`,
			`"data":"{}"`, `"id":"n2"`, `"Id":"n2"`, `"token":"fixture"`, `"scan":true`} {
			if _, ok := protocol.ParseRequest([]byte(input[:len(input)-1] + "," + tail + "}")); ok {
				t.Fatal("accepted an extra or duplicate field")
			}
		}
	}
}

type backupLines chan []byte

func (l backupLines) Write(p []byte) (int, error) {
	l <- bytes.Clone(p)
	return len(p), nil
}

func (l backupLines) next(t *testing.T, id string, ok bool) protocol.Reply {
	t.Helper()
	var r protocol.Reply
	select {
	case line := <-l:
		if json.Unmarshal(line, &r) != nil || r.ID != id || r.OK != ok || bytes.Contains(line, []byte("private-fixture")) {
			t.Fatal("unexpected or unsafe reply")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("backup operation stalled the request loop")
	}
	return r
}

func TestBackupDialogIsExclusiveAndDoesNotHoldStdin(t *testing.T) {
	lines := make(backupLines, 8)
	a := app{out: &syncWriter{w: bufio.NewWriter(lines)}}
	a.handle(protocol.Request{Type: "backupImport", ID: "n0"})
	if lines.next(t, "n0", false).Error != "backup_unavailable" {
		t.Fatal("missing native capability should be explicit")
	}
	release := make(chan struct{})
	a.backup = &accountBackups{pick: func(ctx context.Context) (string, error) {
		select {
		case <-release:
			return "", nil
		case <-ctx.Done():
			return "", errors.New("private-fixture")
		}
	}}
	for _, req := range []protocol.Request{
		{Type: "backupImport", ID: "bad", Path: "private-fixture"}, {Type: "backupImport", ID: "bad", Data: "private-fixture"},
		{Type: "backupExport", ID: "bad", Name: "private-fixture", Data: fixtureBackup},
	} {
		a.handle(req)
		if r := lines.next(t, "bad", false); r.Result != nil || r.Error != "backup_invalid" {
			t.Fatal("direct file override not rejected")
		}
	}
	go func() {
		a.handle(protocol.Request{Type: "backupImport", ID: "first"})
		a.handle(protocol.Request{Type: "backupExport", ID: "second", Data: fixtureBackup})
		a.handle(protocol.Request{Type: "ping", ID: "ping"})
	}()
	if lines.next(t, "second", false).Error != "backup_busy" {
		t.Fatal("second operation not rejected")
	}
	lines.next(t, "ping", true)
	close(release)
	if lines.next(t, "first", true).Result.(map[string]any)["cancelled"] != true {
		t.Fatal("unexpected result for cancellation")
	}
}

func TestBackupTimeoutDropsLateSelection(t *testing.T) {
	lines := make(backupLines, 4)
	release := make(chan struct{})
	entered := make(chan struct{})
	a := app{out: &syncWriter{w: bufio.NewWriter(lines)}, backup: &accountBackups{
		pick: func(context.Context) (string, error) {
			close(entered)
			<-release
			return "private-fixture", nil
		},
	}}
	a.backup.busy.Store(true)
	go a.runBackup(protocol.Request{Type: "backupImport", ID: "held"}, 150*time.Millisecond)
	select {
	case <-entered:
	case <-time.After(2 * time.Second):
		t.Fatal("selection never started")
	}
	if lines.next(t, "held", false).Error != "backup_timeout" {
		t.Fatal("unresponsive picker did not receive a bounded reply")
	}
	a.handle(protocol.Request{Type: "backupImport", ID: "retry"})
	if lines.next(t, "retry", false).Error != "backup_busy" {
		t.Fatal("two dialogs could be active")
	}
	close(release)
	deadline := time.Now().Add(2 * time.Second)
	for a.backup.busy.Load() && time.Now().Before(deadline) {
		time.Sleep(time.Millisecond)
	}
	if a.backup.busy.Load() || len(lines) != 0 {
		t.Fatal("late dialog left a lock or delivered a second reply")
	}
}
