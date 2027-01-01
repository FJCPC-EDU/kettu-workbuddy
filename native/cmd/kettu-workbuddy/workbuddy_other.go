//go:build !windows

package main

import (
	"os"
	"syscall"

	"kettu-workbuddy/native/protocol"
)

// The bundled desktop detector is Windows-only.
func workbuddyStatus() protocol.WorkBuddyStatus {
	return protocol.WorkBuddyStatus{Found: []protocol.WorkBuddyInstall{}}
}

func localVolume(string) bool      { return true }
func isLink(info os.FileInfo) bool { return info.Mode()&os.ModeSymlink != 0 }

func openPlainFile(path string) (*os.File, error) {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Sys().(*syscall.Stat_t).Nlink != 1 {
		return nil, os.ErrInvalid
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	opened, err := f.Stat()
	if err != nil || !os.SameFile(info, opened) {
		f.Close()
		return nil, os.ErrInvalid
	}
	return f, nil
}
