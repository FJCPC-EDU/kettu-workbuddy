package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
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

func TestStateAdoptAtReadsOnlyWorkbuddyAccounts(t *testing.T) {
	root := t.TempDir()
	writeAdoptFixture(t, root, "pother", map[string]any{"account-index": []string{"x"}, "account:x": map[string]any{"id": "x"}}, "some-other-plugin")
	writeAdoptFixture(t, root, "pold", map[string]any{
		"account-index": []string{"a1", "a2"},
		"account:a1":    map[string]any{"id": "a1", "name": "one"},
		"account:a2":    map[string]any{"id": "a2", "name": "two"},
		"prefs":         map[string]any{"notify": false},
	}, "kettu-workbuddy")
	res, err := stateAdoptAt(root, 0)
	if err != nil {
		t.Fatal(err)
	}
	if !res.Found || res.Count != 2 || len(res.Values) != 3 {
		t.Fatalf("unexpected result: %+v", res)
	}
	if _, ok := res.Values["prefs"]; ok {
		t.Fatal("settings must not be adopted")
	}
	if string(res.Values["account:a2"]) == "" {
		t.Fatal("second account missing")
	}
}

func TestStateAdoptAtIgnoresUnrelatedAndEmptyStorage(t *testing.T) {
	root := t.TempDir()
	writeAdoptFixture(t, root, "pother", map[string]any{"account-index": []string{"x"}, "account:x": map[string]any{"id": "x"}}, "other")
	writeAdoptFixture(t, root, "pempty", map[string]any{"account-index": []string{}}, "kettu-workbuddy")
	res, err := stateAdoptAt(root, 0)
	if err != nil {
		t.Fatal(err)
	}
	if res.Found {
		t.Fatalf("expected no adoption, got %+v", res)
	}
}
