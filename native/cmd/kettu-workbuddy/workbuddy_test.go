package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"kettu-workbuddy/native/protocol"
)

// The files are inert markers. Synthetic signature decisions are keyed by the
// exact opened path and are confined to these tests.
type desktopFixture struct {
	t          *testing.T
	base, root string
	signed     map[string]signedProduct
}

var v5132 = fileVersion{5, 13, 2}

func newDesktop(t *testing.T) *desktopFixture {
	t.Helper()
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return &desktopFixture{t, base, filepath.Join(base, "Programs", "WorkBuddy"), make(map[string]signedProduct)}
}

func writeFixture(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0600); err != nil {
		t.Fatal(err)
	}
}

func (d *desktopFixture) binary(path string, v fileVersion) {
	d.t.Helper()
	writeFixture(d.t, path, "inert")
	d.signed[path] = signedProduct{"WorkBuddy", workbuddyPublisher, v}
}

func (d *desktopFixture) launcher(v fileVersion) string {
	path := filepath.Join(d.root, "WorkBuddy.exe")
	d.binary(path, v)
	return path
}

func sdkDir(dir string) string {
	return filepath.Join(dir, "resources", "app.asar.unpacked", "native", "turing-sdk")
}

func (d *desktopFixture) components(dir string) {
	writeFixture(d.t, filepath.Join(sdkDir(dir), "index.cjs"), "fixture")
	writeFixture(d.t, filepath.Join(sdkDir(dir), "build", "Release", "turing_sdk.node"), "fixture")
}

func (d *desktopFixture) install(v fileVersion) string {
	dir := filepath.Join(d.root, "versions", v.String())
	d.binary(filepath.Join(dir, "WorkBuddy-app.exe"), v)
	d.components(dir)
	return dir
}

func (d *desktopFixture) inspect(file *os.File) (signedProduct, bool) {
	meta, ok := d.signed[file.Name()]
	return meta, ok
}

func (d *desktopFixture) expect(want ...protocol.WorkBuddyInstall) {
	d.t.Helper()
	got := workbuddyStatusAt([]string{"", ".", d.base, d.base}, d.inspect)
	if got.Count != len(want) || got.Found == nil || !slices.Equal(got.Found, want) || got.DeviceTokenSupported || got.NativeLoginSupported {
		d.t.Fatalf("status = %+v, want %v with no authentication capabilities", got, want)
	}
}

func TestWorkBuddyVersionedUpgrade(t *testing.T) {
	d := newDesktop(t)
	d.launcher(v5132)
	d.install(fileVersion{5, 9, 3})
	d.install(v5132)
	next := fileVersion{5, 13, 10}
	d.install(next)
	d.expect(protocol.WorkBuddyInstall{Client: "workbuddy", Version: "5.13.2", Layout: "versioned"})
	d.launcher(next)
	d.expect(protocol.WorkBuddyInstall{Client: "workbuddy", Version: "5.13.10", Layout: "versioned"})
	// An update interrupted after replacing the launcher cannot borrow the old SDK.
	d.launcher(fileVersion{5, 14, 1})
	d.expect()
	d.install(fileVersion{5, 14, 1})
	d.expect(protocol.WorkBuddyInstall{Client: "workbuddy", Version: "5.14.1", Layout: "versioned"})
}

func TestWorkBuddyNumericOrderAndInvalidBuilds(t *testing.T) {
	d := newDesktop(t)
	d.launcher(fileVersion{})
	for _, v := range []fileVersion{{5, 9, 9}, {5, 13, 2}, {5, 13, 10}, {5, 13, 10, 4}} {
		d.install(v)
	}
	bad := d.install(fileVersion{6, 0, 0})
	delete(d.signed, filepath.Join(bad, "WorkBuddy-app.exe"))
	d.binary(filepath.Join(d.root, "versions", "6.1.0", "WorkBuddy-app.exe"), fileVersion{6, 1, 0})
	d.install(fileVersion{6, 2, 0})
	d.binary(filepath.Join(d.root, "versions", "6.2.0", "WorkBuddy-app.exe"), v5132)
	d.expect(protocol.WorkBuddyInstall{Client: "workbuddy", Version: "5.13.10.4", Layout: "versioned"})
	for _, bad := range []string{"", ".", "..", "5", "5.13", "5..2", "0.0.0", "5.13.02", "v5.13.2", "5.13.2-beta", "5.13.+1", "5.13.2.1.5", "65536.1.0", "5.13.2/other"} {
		if _, ok := parseVersionDir(bad); ok {
			t.Errorf("accepted %q", bad)
		}
	}
	if v, ok := parseVersionDir("5.13.2.0"); !ok || v != v5132 {
		t.Error("four-part version mismatch")
	}
}

func TestWorkBuddyFlatLayouts(t *testing.T) {
	d := newDesktop(t)
	d.binary(filepath.Join(d.root, "WorkBuddy-app.exe"), v5132)
	d.components(d.root)
	legacy := filepath.Join(d.base, "WorkBuddy")
	d.binary(filepath.Join(legacy, "WorkBuddy.exe"), fileVersion{5, 9, 9})
	writeFixture(t, filepath.Join(sdkDir(legacy), "lib", "index.js"), "fixture")
	writeFixture(t, filepath.Join(sdkDir(legacy), "turing_sdk.node"), "fixture")
	d.expect(protocol.WorkBuddyInstall{Client: "workbuddy", Version: "5.13.2", Layout: "flat"},
		protocol.WorkBuddyInstall{Client: "workbuddy", Version: "5.9.9", Layout: "flat"})
	d.launcher(fileVersion{5, 13, 3})
	d.expect(protocol.WorkBuddyInstall{Client: "workbuddy", Version: "5.9.9", Layout: "flat"})
}

func TestWorkBuddyEditionAndVersionAreLocalToOneInstallation(t *testing.T) {
	d := newDesktop(t)
	d.launcher(v5132)
	dir := d.install(v5132)
	withRevision := dir + ".0"
	if err := os.Rename(dir, withRevision); err != nil {
		t.Fatal(err)
	}
	d.binary(filepath.Join(withRevision, "WorkBuddy-app.exe"), v5132)
	intl := filepath.Join(d.base, "WorkBuddyAI")
	program := filepath.Join(intl, "WorkBuddyAI.exe")
	d.components(intl)
	d.binary(program, fileVersion{5, 14, 1})
	cn := protocol.WorkBuddyInstall{Client: "workbuddy", Version: "5.13.2", Layout: "versioned"}
	d.expect(cn)
	d.signed[program] = signedProduct{"WorkBuddyAI", workbuddyPublisher, fileVersion{5, 14, 1}}
	d.expect(protocol.WorkBuddyInstall{Client: "workbuddy-ai", Version: "5.14.1", Layout: "flat"}, cn)
}

func TestWorkBuddyRejectsUntrustedOrIncompleteBuild(t *testing.T) {
	for _, tc := range []string{"no launcher", "untrusted launcher", "untrusted app", "other publisher", "other product", "other version", "missing app", "app directory", "empty index", "no binding", "other build SDK", "other root SDK", "linked app", "linked SDK"} {
		t.Run(tc, func(t *testing.T) {
			d := newDesktop(t)
			launcher := d.launcher(v5132)
			dir := d.install(v5132)
			app := filepath.Join(dir, "WorkBuddy-app.exe")
			index := filepath.Join(sdkDir(dir), "index.cjs")
			binding := filepath.Join(sdkDir(dir), "build", "Release", "turing_sdk.node")
			remove := func(path string) {
				t.Helper()
				if err := os.Remove(path); err != nil {
					t.Fatal(err)
				}
			}
			switch tc {
			case "no launcher":
				remove(launcher)
			case "untrusted launcher":
				delete(d.signed, launcher)
			case "untrusted app":
				delete(d.signed, app)
			case "other publisher":
				d.signed[app] = signedProduct{"WorkBuddy", workbuddyPublisher + " Other", v5132}
			case "other product":
				d.signed[launcher] = signedProduct{"Other", workbuddyPublisher, v5132}
			case "other version":
				d.binary(app, fileVersion{5, 13, 3})
			case "missing app":
				remove(app)
			case "app directory":
				remove(app)
				if err := os.Mkdir(app, 0700); err != nil {
					t.Fatal(err)
				}
			case "empty index":
				writeFixture(t, index, "")
			case "no binding":
				remove(binding)
			case "other build SDK":
				remove(index)
				d.components(filepath.Join(d.root, "versions", "6.0.0"))
			case "other root SDK":
				remove(index)
				d.components(d.root)
			case "linked app", "linked SDK":
				path := app
				if tc == "linked SDK" {
					path = binding
				}
				if err := os.Link(path, filepath.Join(d.base, "other")); err != nil {
					t.Fatal(err)
				}
			}
			d.expect()
		})
	}
}

func TestWorkBuddyRejectsRedirects(t *testing.T) {
	for _, tc := range []string{"root", "version", "resources", "index"} {
		t.Run(tc, func(t *testing.T) {
			d := newDesktop(t)
			d.launcher(v5132)
			dir := d.install(v5132)
			path := map[string]string{"root": d.root, "version": dir, "resources": filepath.Join(dir, "resources"), "index": filepath.Join(sdkDir(dir), "index.cjs")}[tc]
			target := filepath.Join(d.base, "elsewhere")
			if err := os.Rename(path, target); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(target, path); err != nil {
				t.Skip("file system does not allow test symlinks")
			}
			d.expect()
		})
	}
}

func TestInstallationStatusIsMetadataOnly(t *testing.T) {
	d := newDesktop(t)
	d.launcher(v5132)
	d.install(v5132)
	got, err := json.Marshal(workbuddyStatusAt([]string{d.base}, d.inspect))
	const want = `{"found":[{"client":"workbuddy","version":"5.13.2","layout":"versioned"}],"count":1,"nativeLoginSupported":false,"deviceTokenSupported":false}`
	if err != nil || string(got) != want {
		t.Fatal("status must return only the version, layout, client and capability flags")
	}
}

func TestRetiredAndPathOverrideRequestsAreRefused(t *testing.T) {
	base := t.TempDir()
	for _, key := range []string{"USERPROFILE", "HOME", "LOCALAPPDATA", "APPDATA"} {
		t.Setenv(key, base)
	}
	for _, kind := range []string{"stateAdopt", "scanAuto", "deviceToken", "deviceTokenStatus", "workbuddyStatus", "unknown-fixture"} {
		var buf bytes.Buffer
		a := app{out: &syncWriter{w: bufio.NewWriter(&buf)}}
		a.handle(protocol.Request{Type: kind, ID: "r1", Path: filepath.Join(base, "private-fixture"), Name: "private-fixture", Data: "private-fixture"})
		var got protocol.Reply
		if json.Unmarshal(buf.Bytes(), &got) != nil || got.ID != "r1" || got.OK || got.Result != nil || got.Error == "" || strings.Contains(buf.String(), "fixture") {
			t.Errorf("%s must fail without echoing input", kind)
		}
		if kind == "deviceToken" && got.Error != "workbuddy_device_proof_unavailable" {
			t.Error("missing explicit unsupported proof reply")
		}
	}
}
