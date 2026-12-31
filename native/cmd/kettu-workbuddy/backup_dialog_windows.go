package main

import (
	"context"
	"runtime"
	"sync"
	"syscall"
	"unicode/utf16"
	"unsafe"
)

// OPENFILENAMEW. No multi-select, caller-provided initial path, shell launch,
// shortcut expansion, recent-file registration or process directory change.
type backupOpenFile struct {
	size                   uint32
	owner, instance        uintptr
	filter, custom         *uint16
	maxCustom, filterIndex uint32
	file                   *uint16
	maxFile                uint32
	fileTitle              *uint16
	maxTitle               uint32
	directory, title       *uint16
	flags                  uint32
	offset, extension      uint16
	defaultExt             *uint16
	customData, hook       uintptr
	template               *uint16
	reserved               uintptr
	reservedWord, flagsEx  uint32
}

// A common file dialog runs its own modal loop. Keep a single callback for
// the process and route it to the calling STA. Only close a still-live dialog
// belonging to this choice, never the foreground window or another request.
type backupDialog struct {
	mu     sync.Mutex
	window uintptr
	ctx    context.Context
}

var (
	backupDialogs    sync.Map
	backupThreadID   = kernel32.NewProc("GetCurrentThreadId")
	backupDialogHook = syscall.NewCallback(func(hwnd, message, w, l uintptr) uintptr {
		const wmInitDialog, wmDestroy = 0x110, 0x2
		if message != wmInitDialog && message != wmDestroy {
			return 0
		}
		tid, _, _ := backupThreadID.Call()
		value, found := backupDialogs.Load(tid)
		if !found {
			return 0
		}
		d := value.(*backupDialog)
		if message == wmInitDialog {
			parent, _, _ := windowsBackup().parent.Call(hwnd)
			d.setWindow(parent)
		} else {
			d.setWindow(0)
		}
		return 0
	})
)

func (d *backupDialog) setWindow(window uintptr) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.window = window
	if window != 0 && d.ctx.Err() != nil {
		windowsBackup().post.Call(window, 0x10, 0, 0) // WM_CLOSE
	}
}

func (api *backupAPI) pick(ctx context.Context) (string, error) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	const apartmentThreaded, disableOle1DDE = 2, 4
	hr, _, _ := api.initialize.Call(0, apartmentThreaded|disableOle1DDE)
	if hr != 0 && hr != 1 {
		return "", errBackupDialog
	}
	defer api.uninitialize.Call()
	tid, _, _ := backupThreadID.Call()
	d := &backupDialog{ctx: ctx}
	backupDialogs.Store(tid, d)
	defer backupDialogs.Delete(tid)
	stop := context.AfterFunc(ctx, func() {
		d.mu.Lock()
		defer d.mu.Unlock()
		if d.window != 0 {
			api.post.Call(d.window, 0x10, 0, 0) // WM_CLOSE
		}
	})
	defer stop()
	defer d.setWindow(0)
	filter := utf16.Encode([]rune("WorkBuddy 账号备份 (*.wbbackup; *.json)\x00workbuddy-accounts-*.wbbackup;workbuddy-accounts-*.json\x00\x00"))
	title, _ := syscall.UTF16PtrFromString("选择 WorkBuddy 账号备份（加密备份仅限本机同一 Windows 用户）")
	var name [1024]uint16
	const (
		hideReadOnly       = 0x4
		noChangeDir        = 0x8
		enableHook         = 0x20
		pathMustExist      = 0x800
		fileMustExist      = 0x1000
		noNetworkButton    = 0x20000
		explorer           = 0x80000
		noDereferenceLinks = 0x100000
		dontAddToRecent    = 0x2000000
	)
	var ofn backupOpenFile
	ofn.size = uint32(unsafe.Sizeof(ofn))
	ofn.filter, ofn.filterIndex = &filter[0], 1
	ofn.title, ofn.file, ofn.maxFile = title, &name[0], uint32(len(name))
	ofn.hook = backupDialogHook
	ofn.flags = hideReadOnly | noChangeDir | enableHook | pathMustExist | fileMustExist | noNetworkButton | explorer | noDereferenceLinks | dontAddToRecent
	if dir := api.downloads(); plainDirectory(dir) {
		ofn.directory, _ = syscall.UTF16PtrFromString(dir)
	}
	if ctx.Err() != nil {
		return "", errBackupDialog
	}
	ok, _, _ := api.dialog.Call(uintptr(unsafe.Pointer(&ofn)))
	runtime.KeepAlive(ofn)
	if ok == 0 {
		code, _, _ := api.dialogError.Call()
		if code == 0 {
			return "", nil // user cancelled
		}
		return "", errBackupDialog
	}
	return syscall.UTF16ToString(name[:]), nil
}
