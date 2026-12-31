package main

import (
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

var (
	kernel32     = syscall.NewLazyDLL("kernel32.dll")
	getDriveType = kernel32.NewProc("GetDriveTypeW")
	getFinalPath = kernel32.NewProc("GetFinalPathNameByHandleW")
)

func localVolume(path string) bool {
	vol := filepath.VolumeName(path)
	if len(vol) != 2 || vol[1] != ':' || strings.Contains(path[2:], ":") {
		return false // no UNC, device namespaces or alternate data streams
	}
	root, err := syscall.UTF16PtrFromString(vol + `\`)
	if err != nil {
		return false
	}
	kind, _, _ := getDriveType.Call(uintptr(unsafe.Pointer(root)))
	return kind == 3 // DRIVE_FIXED
}

func isLink(info os.FileInfo) bool {
	attr, ok := info.Sys().(*syscall.Win32FileAttributeData)
	return !ok || info.Mode()&os.ModeSymlink != 0 || attr.FileAttributes&syscall.FILE_ATTRIBUTE_REPARSE_POINT != 0
}

// The parent directory has already been checked component by component. Open
// without following a final reparse point and refuse redirects or multiple links
// on the actual handle. Keep write/delete sharing off while inspecting the file.
func openPlainFile(path string) (*os.File, error) {
	name, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return nil, os.ErrInvalid
	}
	h, err := syscall.CreateFile(name, syscall.GENERIC_READ, syscall.FILE_SHARE_READ, nil, syscall.OPEN_EXISTING, syscall.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return nil, err
	}
	var info syscall.ByHandleFileInformation
	if syscall.GetFileInformationByHandle(h, &info) != nil || info.NumberOfLinks != 1 ||
		info.FileAttributes&(syscall.FILE_ATTRIBUTE_DIRECTORY|syscall.FILE_ATTRIBUTE_REPARSE_POINT) != 0 ||
		info.FileSizeHigh == 0 && info.FileSizeLow == 0 {
		syscall.CloseHandle(h)
		return nil, os.ErrInvalid
	}
	// Some Windows temp folders use an 8.3 name. Expand that spelling only,
	// without following links, before comparing it to the final handle path.
	var expected, actual [1024]uint16
	length, err := syscall.GetLongPathName(name, &expected[0], uint32(len(expected)))
	n, _, _ := getFinalPath.Call(uintptr(h), uintptr(unsafe.Pointer(&actual[0])), uintptr(len(actual)), 0)
	if err != nil || length == 0 || length >= uint32(len(expected)) || n == 0 || n >= uintptr(len(actual)) ||
		!strings.EqualFold(syscall.UTF16ToString(actual[:n]), `\\?\`+syscall.UTF16ToString(expected[:length])) {
		syscall.CloseHandle(h)
		return nil, os.ErrInvalid
	}
	return os.NewFile(uintptr(h), path), nil
}
