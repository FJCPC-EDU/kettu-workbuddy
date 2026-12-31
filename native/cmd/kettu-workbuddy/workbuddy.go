package main

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"

	"kettu-workbuddy/native/protocol"
)

// Installation discovery is metadata only. The desktop application's private
// dependencies are layout markers, never libraries or programs for us to run.
type fileVersion [4]uint16

func allDigits(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func parseVersionDir(name string) (fileVersion, bool) {
	var v fileVersion
	parts := strings.Split(name, ".")
	if len(parts) != 3 && len(parts) != 4 {
		return v, false
	}
	for i, part := range parts {
		if part == "" || len(part) > 5 || len(part) > 1 && part[0] == '0' || !allDigits(part) {
			return fileVersion{}, false
		}
		n, err := strconv.ParseUint(part, 10, 16)
		if err != nil {
			return fileVersion{}, false
		}
		v[i] = uint16(n)
	}
	return v, v != fileVersion{}
}

func (v fileVersion) String() string {
	s := fmt.Sprintf("%d.%d.%d", v[0], v[1], v[2])
	if v[3] != 0 {
		s += fmt.Sprintf(".%d", v[3])
	}
	return s
}

type signedProduct struct {
	name, publisher string
	version         fileVersion
}

type productInspector func(*os.File) (signedProduct, bool)

const workbuddyPublisher = "Tencent Technology (Shenzhen) Company Limited"

// Inspect the same regular file whose location and link count we checked.
func workbuddyVersion(path, product string, inspect productInspector) (fileVersion, bool) {
	f, err := openPlainFile(path)
	if err != nil {
		return fileVersion{}, false
	}
	defer f.Close()
	meta, trusted := inspect(f)
	return meta.version, trusted && meta.publisher == workbuddyPublisher && meta.name == product
}

// Check components from the volume down so a junction is rejected before visiting
// anything underneath it. This also applies to a redirected installation root.
func plainDirectory(path string) bool {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path || !localVolume(path) {
		return false
	}
	root := filepath.VolumeName(path) + string(filepath.Separator)
	for _, name := range strings.Split(strings.TrimPrefix(path, root), string(filepath.Separator)) {
		root = filepath.Join(root, name)
		info, err := os.Lstat(root)
		if err != nil || !info.IsDir() || isLink(info) {
			return false
		}
	}
	return true
}

func hasLayoutFile(path string) bool {
	if !plainDirectory(filepath.Dir(path)) {
		return false
	}
	f, err := openPlainFile(path)
	if err != nil {
		return false
	}
	f.Close()
	return true
}

func hasDesktopFiles(dir string) bool {
	sdk := filepath.Join(dir, "resources", "app.asar.unpacked", "native", "turing-sdk")
	return (hasLayoutFile(filepath.Join(sdk, "index.cjs")) || hasLayoutFile(filepath.Join(sdk, "lib", "index.js"))) &&
		(hasLayoutFile(filepath.Join(sdk, "build", "Release", "turing_sdk.node")) || hasLayoutFile(filepath.Join(sdk, "turing_sdk.node")))
}

type desktopBuild struct {
	version fileVersion
	layout  string
	client  string
}

// An update can leave several complete builds and a partially staged one.
// A versioned launcher pins its own build. With an unversioned, signed launcher
// we need the newest complete build whose signed app matches the directory.
func versionedBuild(root, product string, launcher fileVersion, inspect productInspector) (fileVersion, bool) {
	if !plainDirectory(root) {
		return fileVersion{}, false
	}
	type candidate struct {
		name    string
		version fileVersion
	}
	var choices []candidate
	if launcher != (fileVersion{}) {
		choices = append(choices, candidate{launcher.String(), launcher})
		if launcher[3] == 0 {
			choices = append(choices, candidate{launcher.String() + ".0", launcher})
		}
	} else {
		entries, err := os.ReadDir(root)
		if err != nil {
			return fileVersion{}, false
		}
		for _, e := range entries {
			if v, ok := parseVersionDir(e.Name()); ok && e.IsDir() {
				choices = append(choices, candidate{e.Name(), v})
			}
		}
		sort.SliceStable(choices, func(i, j int) bool {
			return slices.Compare(choices[i].version[:], choices[j].version[:]) > 0
		})
	}
	for _, choice := range choices {
		dir := filepath.Join(root, choice.name)
		if !plainDirectory(dir) || !hasDesktopFiles(dir) {
			continue
		}
		v, ok := workbuddyVersion(filepath.Join(dir, "WorkBuddy-app.exe"), product, inspect)
		if ok && v == choice.version {
			return v, true
		}
	}
	return fileVersion{}, false
}

func detectDesktop(root, product string, inspect productInspector) (desktopBuild, bool) {
	if !plainDirectory(root) {
		return desktopBuild{}, false
	}
	client := "workbuddy"
	if product != "WorkBuddy" {
		client = "workbuddy-ai"
	}
	launcherPath := filepath.Join(root, product+".exe")
	_, launcherErr := os.Lstat(launcherPath)
	var launcher fileVersion
	if launcherErr == nil {
		var ok bool
		launcher, ok = workbuddyVersion(launcherPath, product, inspect)
		if !ok {
			return desktopBuild{}, false
		}
		if v, ok := versionedBuild(filepath.Join(root, "versions"), product, launcher, inspect); ok {
			return desktopBuild{v, "versioned", client}, true
		}
	} else if !os.IsNotExist(launcherErr) {
		return desktopBuild{}, false
	}

	if !hasDesktopFiles(root) {
		return desktopBuild{}, false
	}
	program := filepath.Join(root, "WorkBuddy-app.exe")
	if _, err := os.Lstat(program); err == nil {
		v, ok := workbuddyVersion(program, product, inspect)
		if ok && v != (fileVersion{}) && (launcher == (fileVersion{}) || launcher == v) {
			return desktopBuild{v, "flat", client}, true
		}
	} else if os.IsNotExist(err) && launcher != (fileVersion{}) {
		// Only legacy single-executable packages use the root launcher as the app.
		if _, err := os.Lstat(filepath.Join(root, "versions")); os.IsNotExist(err) {
			return desktopBuild{launcher, "flat", client}, true
		}
	}
	return desktopBuild{}, false
}

// Bases come only from Windows known folders. No request, PATH search or
// user-supplied SDK directory participates in installation discovery.
func workbuddyStatusAt(bases []string, inspect productInspector) protocol.WorkBuddyStatus {
	var builds []desktopBuild
	seen := map[string]bool{}
	for _, base := range bases {
		if !filepath.IsAbs(base) || filepath.Clean(base) != base {
			continue
		}
		for _, product := range []string{"WorkBuddy", "WorkBuddy AI", "WorkBuddyAI"} {
			for _, root := range []string{filepath.Join(base, "Programs", product), filepath.Join(base, product)} {
				key := strings.ToLower(root)
				if seen[key] {
					continue
				}
				seen[key] = true
				if b, ok := detectDesktop(root, product, inspect); ok {
					builds = append(builds, b)
				}
			}
		}
	}
	sort.SliceStable(builds, func(i, j int) bool { return slices.Compare(builds[i].version[:], builds[j].version[:]) > 0 })
	out := protocol.WorkBuddyStatus{Found: make([]protocol.WorkBuddyInstall, 0, len(builds)), Count: len(builds)}
	for _, b := range builds {
		out.Found = append(out.Found, protocol.WorkBuddyInstall{Client: b.client, Version: b.version.String(), Layout: b.layout})
	}
	return out
}
