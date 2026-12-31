package main

import (
	"path/filepath"
	"testing"
)

func TestWindowsWorkBuddyRequiresAuthenticode(t *testing.T) {
	api := windowsDesktop()
	if api == nil {
		t.Fatal("required Windows trust or version API unavailable")
	}
	d := newDesktop(t)
	d.launcher(v5132)
	d.install(v5132)
	if got := workbuddyStatusAt([]string{d.base}, api.inspect); got.Count != 0 {
		t.Fatal("accepted files without a trusted signature")
	}
	for _, path := range []string{`\\host\share\WorkBuddy`, `\\?\C:\WorkBuddy`, `\\.\C:\WorkBuddy`, `C:\WorkBuddy:redirect`, filepath.FromSlash("relative/WorkBuddy")} {
		if localVolume(path) {
			t.Fatal("accepted a path outside a local drive")
		}
	}
}
