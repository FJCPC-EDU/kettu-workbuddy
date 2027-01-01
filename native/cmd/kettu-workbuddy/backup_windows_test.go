package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
	"unsafe"
)

func fixtureWindowsBackups(t *testing.T, dir string, chosen *string) *accountBackups {
	t.Helper()
	b := platformBackups()
	if b == nil {
		t.Fatal("Windows backup APIs unavailable")
	}
	// Never ask Windows for the real Downloads folder or show an interactive dialog.
	b.downloads = func() string { return dir }
	b.pick = func(context.Context) (string, error) { return *chosen, nil }
	return b
}

func TestBackupWindowsDPAPIRoundTrip(t *testing.T) {
	if unsafe.Sizeof(uintptr(0)) == 8 && (unsafe.Sizeof(backupOpenFile{}) != 152 || unsafe.Sizeof(backupBlob{}) != 16) {
		t.Fatal("wrong Win64 structure layout")
	}
	stamp := time.Date(2026, 12, 31, 3, 4, 5, 0, time.UTC)
	dir := t.TempDir()
	path := ""
	b := fixtureWindowsBackups(t, dir, &path)
	ctx := context.Background()
	var first []byte
	for _, name := range []string{"workbuddy-accounts-20261231-110405.wbbackup", "workbuddy-accounts-20261231-110405-2.wbbackup"} {
		result, err := b.save(ctx, []byte(fixtureBackup), stamp)
		if err != nil {
			t.Fatal(err)
		}
		reply := result.(map[string]any)
		if len(reply) != 2 || reply["fileName"] != name || reply["count"] != 1 {
			t.Fatal("export returned something other than the generated basename and count")
		}
		if path != "" {
			original, _ := os.ReadFile(path)
			if !bytes.Equal(original, first) {
				t.Fatal("existing file was overwritten")
			}
		}
		path = filepath.Join(dir, name)
		cipher, err := os.ReadFile(path)
		if err != nil || !bytes.HasPrefix(cipher, []byte(backupPurpose)) || bytes.Equal(cipher, first) {
			t.Fatal("missing or repeated protected output")
		}
		for _, text := range []string{"fixture-user-1001", "team-7", "合成", "uid", "weight"} {
			if bytes.Contains(cipher, []byte(text)) {
				t.Fatal("plaintext profile visible in backup")
			}
		}
		first = cipher
		result, err = b.choose(ctx)
		if err != nil {
			t.Fatal(err)
		}
		got := result.(backupSelection)
		if got.Mode != "weight" || got.FileName != name || got.Count != 1 || got.Version != 2 || len(got.Accounts) != 1 ||
			got.Accounts[0].UID != "fixture-user-1001" || got.Accounts[0].EnterpriseID != "team-7" || got.Accounts[0].Name != "合成 🌱" ||
			got.Accounts[0].Tags[0] != "合成标签" || got.Accounts[0].Routing != (backupRoute{Order: 4, Weight: 7, Manual: true}) {
			t.Fatal("DPAPI round trip changed the profile")
		}
	}
	if files, err := os.ReadDir(dir); err != nil || len(files) != 2 {
		t.Fatal("temporary file left behind")
	}
	// A fresh process under the same Windows user must decrypt without any
	// in-memory key or application storage. Only synthetic ciphertext on stdin.
	child := exec.Command(os.Args[0], "-test.run=^TestBackupSameUserProcess$")
	child.Stdin = bytes.NewReader(first[len(backupPurpose)+4:])
	child.Env = append(os.Environ(), "WB_FIXTURE_DPAPI_CHILD=1")
	if err := child.Run(); err != nil {
		t.Fatal("same-user decryption failed across process restart")
	}
	header, body := bytes.Clone(first), bytes.Clone(first)
	header[1] ^= 1
	body[len(body)/2] ^= 1
	for _, bad := range [][]byte{first[:len(first)-1], append(bytes.Clone(first), 0), []byte(fixtureV1), []byte(fixtureBackup), header, body} {
		if os.WriteFile(path, bad, 0600) != nil {
			t.Fatal("cannot stage damaged backup")
		}
		if result, err := b.choose(ctx); err == nil || result != nil {
			t.Fatal("damaged backup returned a profile")
		}
	}
	path = filepath.Join(dir, fixtureV1Name)
	if os.WriteFile(path, first, 0600) != nil {
		t.Fatal("cannot stage wrong-extension backup")
	}
	if _, err := b.choose(ctx); err == nil {
		t.Fatal("encrypted file accepted as legacy JSON")
	}
}

func TestBackupSameUserProcess(t *testing.T) {
	if os.Getenv("WB_FIXTURE_DPAPI_CHILD") != "1" {
		return
	}
	data, err := io.ReadAll(io.LimitReader(os.Stdin, backupFileLimit+1))
	if err != nil || len(data) == 0 {
		t.Fatal("no ciphertext fixture")
	}
	plain, err := platformBackups().unprotect(data)
	if err != nil {
		t.Fatal("cannot decrypt")
	}
	defer clear(plain)
	got, err := decodeBackup(plain, 2)
	if err != nil || got.Accounts[0].UID != "fixture-user-1001" {
		t.Fatal("wrong profile")
	}
}

func TestBackupWindowsFailsClosed(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, fixtureV1Name)
	b := fixtureWindowsBackups(t, dir, &path)
	for _, raw := range []string{fixtureV1, "{}", strings.Repeat("x", backupMaxBytes+1), strings.Replace(fixtureBackup, `"uid"`, `"sessionId":"private-fixture","uid"`, 1)} {
		if _, err := b.save(context.Background(), []byte(raw), time.Now()); err == nil {
			t.Fatal("invalid export accepted")
		}
	}
	blocked, cancel := context.WithCancel(context.Background())
	cancel()
	if result, err := b.choose(blocked); result != nil || err == nil {
		t.Fatal("late selection was accepted")
	}
	if _, err := b.save(blocked, []byte(fixtureBackup), time.Now()); err == nil {
		t.Fatal("late export was accepted")
	}
	b.publish = func(string, string) error { return errors.New("private-fixture") }
	if _, err := b.save(context.Background(), []byte(fixtureBackup), time.Now()); err != errBackupWrite {
		t.Fatal("unsafe publish error")
	}
	b.protect = func([]byte) ([]byte, error) { return nil, errors.New("private-fixture") }
	if _, err := b.save(context.Background(), []byte(fixtureBackup), time.Now()); err != errBackupProtect {
		t.Fatal("unsafe DPAPI error")
	}
	if files, err := os.ReadDir(dir); err != nil || len(files) != 0 {
		t.Fatal("failed operation left a file")
	}
	b.pick = func(context.Context) (string, error) { return "", errors.New("private-fixture") }
	if result, err := b.choose(context.Background()); result != nil || err != errBackupDialog {
		t.Fatal("unsafe native dialog error")
	}
	b.pick = func(context.Context) (string, error) { return "", nil }
	result, err := b.choose(context.Background())
	encoded, _ := json.Marshal(result)
	if err != nil || string(encoded) != `{"cancelled":true}` {
		t.Fatal("cancelled file selection revealed data")
	}
}
