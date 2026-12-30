package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"kettu-workbuddy/native/protocol"
)

func writeAdoptFixture(t *testing.T, root, id string, values map[string]any, name string) {
	t.Helper()
	dir := filepath.Join(root, id)
	if err := os.MkdirAll(filepath.Join(dir, "v-one"), 0o700); err != nil {
		t.Fatal(err)
	}
	manifest, _ := json.Marshal(map[string]any{"name": name})
	if err := os.WriteFile(filepath.Join(dir, "v-one", "plugin.json"), manifest, 0o600); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(values)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "storage.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestStateAdoptRefusesEvenSamePluginAccounts(t *testing.T) {
	base := t.TempDir()
	t.Setenv("APPDATA", base)
	root := filepath.Join(base, "Kettu", "marketplace", "kettu-plugins")
	writeAdoptFixture(t, root, "pother", map[string]any{"account-index": []string{"x"}, "account:x": map[string]any{"id": "x"}}, "some-other-plugin")
	writeAdoptFixture(t, root, "pold", map[string]any{
		"account-index": []string{"a1", "a2"},
		"account:a1":    map[string]any{"id": "a1", "name": "one"},
		"account:a2":    map[string]any{"id": "a2", "name": "two"},
		"prefs":         map[string]any{"notify": false},
	}, "kettu-workbuddy")
	assertRetired(t, protocol.Request{Type: "stateAdopt", Path: root})
}

func TestStateAdoptAtRejectsOtherKettuPluginsWithTheSameExtensionKey(t *testing.T) {
	base := t.TempDir()
	t.Setenv("APPDATA", base)
	root := filepath.Join(base, "Kettu", "marketplace", "kettu-plugins")
	dir := filepath.Join(root, "pother")
	if err := os.MkdirAll(filepath.Join(dir, "v-one"), 0o700); err != nil {
		t.Fatal(err)
	}
	manifest := []byte(`{"name":"some-other-plugin","extensions":{"sh.kettu":{"format":1}}}`)
	if err := os.WriteFile(filepath.Join(dir, "v-one", "plugin.json"), manifest, 0o600); err != nil {
		t.Fatal(err)
	}
	storage, _ := json.Marshal(map[string]any{"account-index": []string{"x"}, "account:x": map[string]any{"id": "x"}})
	if err := os.WriteFile(filepath.Join(dir, "storage.json"), storage, 0o600); err != nil {
		t.Fatal(err)
	}
	assertRetired(t, protocol.Request{Type: "stateAdopt", Path: root})
}

func TestStateAdoptAtIgnoresUnrelatedAndEmptyStorage(t *testing.T) {
	base := t.TempDir()
	t.Setenv("APPDATA", base)
	root := filepath.Join(base, "Kettu", "marketplace", "kettu-plugins")
	writeAdoptFixture(t, root, "pother", map[string]any{"account-index": []string{"x"}, "account:x": map[string]any{"id": "x"}}, "other")
	writeAdoptFixture(t, root, "pempty", map[string]any{"account-index": []string{}}, "kettu-workbuddy")
	assertRetired(t, protocol.Request{Type: "stateAdopt", Path: root})
}
