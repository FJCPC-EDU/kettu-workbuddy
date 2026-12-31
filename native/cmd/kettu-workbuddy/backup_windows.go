package main

import (
	"runtime"
	"sync"
	"syscall"
	"unsafe"
)

// Resolve only Windows system DLLs. If any required call is unavailable the
// companion continues serving the proxy, but has no backup capability.
type backupAPI struct {
	seal, open, folder, free, initialize, uninitialize *syscall.Proc
	dialog, dialogError, parent, post                  *syscall.Proc
}

var windowsBackup = sync.OnceValue(func() *backupAPI {
	load := kernel32.NewProc("LoadLibraryExW")
	missing := false
	library := func(name string) func(string) *syscall.Proc {
		path, _ := syscall.UTF16PtrFromString(name)
		const searchSystem32 = 0x800
		h, _, _ := load.Call(uintptr(unsafe.Pointer(path)), 0, searchSystem32)
		dll := syscall.DLL{Name: name, Handle: syscall.Handle(h)}
		return func(symbol string) *syscall.Proc {
			if h == 0 {
				missing = true
				return nil
			}
			proc, err := dll.FindProc(symbol)
			if err != nil {
				missing = true
			}
			return proc
		}
	}
	crypt, ole := library("crypt32.dll"), library("ole32.dll")
	dialog, user := library("comdlg32.dll"), library("user32.dll")
	api := &backupAPI{
		seal: crypt("CryptProtectData"), open: crypt("CryptUnprotectData"),
		folder: library("shell32.dll")("SHGetKnownFolderPath"), free: ole("CoTaskMemFree"),
		initialize: ole("CoInitializeEx"), uninitialize: ole("CoUninitialize"),
		dialog: dialog("GetOpenFileNameW"), dialogError: dialog("CommDlgExtendedError"),
		parent: user("GetParent"), post: user("PostMessageW"),
	}
	if missing {
		return nil
	}
	return api
})

func platformBackups() *accountBackups {
	api := windowsBackup()
	if api == nil {
		return nil
	}
	return &accountBackups{
		pick: api.pick, downloads: api.downloads,
		protect:   func(data []byte) ([]byte, error) { return backupDPAPI(api.seal, data) },
		unprotect: func(data []byte) ([]byte, error) { return backupDPAPI(api.open, data) },
		publish:   moveBackup,
	}
}

func (api *backupAPI) downloads() string {
	// FOLDERID_Downloads. Avoid probing a redirected folder until the caller
	// has established that the returned path belongs to a local fixed drive.
	id := syscall.GUID{Data1: 0x374de290, Data2: 0x123f, Data3: 0x4565,
		Data4: [8]byte{0x91, 0x64, 0x39, 0xc4, 0x92, 0x5e, 0x46, 0x7b}}
	var path *uint16
	const dontVerify = 0x4000
	hr, _, _ := api.folder.Call(uintptr(unsafe.Pointer(&id)), dontVerify, 0, uintptr(unsafe.Pointer(&path)))
	if path == nil {
		return ""
	}
	defer api.free.Call(uintptr(unsafe.Pointer(path)))
	if hr != 0 {
		return ""
	}
	n, _, _ := kernel32.NewProc("lstrlenW").Call(uintptr(unsafe.Pointer(path)))
	if n == 0 || n > 1024 {
		return ""
	}
	return syscall.UTF16ToString(unsafe.Slice(path, n))
}

func moveBackup(source, target string) error {
	from, err := syscall.UTF16PtrFromString(source)
	if err != nil {
		return err
	}
	to, err := syscall.UTF16PtrFromString(target)
	if err != nil {
		return err
	}
	return syscall.MoveFile(from, to)
}

// DATA_BLOB from dpapi.h. DPAPI supplies both confidentiality and integrity.
// UI_FORBIDDEN is the only flag: no LOCAL_MACHINE and no credential prompts.
// The fixed optional entropy binds both directions to this plugin and format.
type backupBlob struct {
	size uint32
	data *byte
}

func backupDPAPI(proc *syscall.Proc, input []byte) ([]byte, error) {
	if len(input) == 0 || len(input) > backupFileLimit {
		return nil, errBackupSize
	}
	purpose := []byte(backupPurpose)
	in := backupBlob{uint32(len(input)), &input[0]}
	entropy := backupBlob{uint32(len(purpose)), &purpose[0]}
	var out backupBlob
	const cryptProtectUIForbidden = 1
	ok, _, _ := proc.Call(uintptr(unsafe.Pointer(&in)), 0, uintptr(unsafe.Pointer(&entropy)), 0, 0,
		cryptProtectUIForbidden, uintptr(unsafe.Pointer(&out)))
	runtime.KeepAlive(input)
	runtime.KeepAlive(purpose)
	if ok == 0 || out.data == nil {
		return nil, errBackupProtect
	}
	defer syscall.LocalFree(syscall.Handle(unsafe.Pointer(out.data)))
	if out.size == 0 || out.size > backupFileLimit {
		return nil, errBackupSize
	}
	bytes := unsafe.Slice(out.data, out.size)
	defer clear(bytes)
	return append([]byte(nil), bytes...), nil
}
